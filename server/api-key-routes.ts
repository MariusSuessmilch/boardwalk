/**
 * server/api-key-routes.ts: the machine API under `/api/v1`.
 *
 *   GET    /api/v1/keys        list of API keys (no secrets), trainers, cookie session
 *   POST   /api/v1/keys        create a key `{ name, scopes, days? }`, returned once, trainers, cookie session
 *   DELETE /api/v1/keys/:id    revoke, trainers, cookie session
 *   GET    /api/v1/whoami      who the key (or trainer session) is: `{ user, role, scopes }`
 *   /api/v1/courses/*   the course registry and the upload of courses (board/course-upload-routes.ts)
 *
 * The key routes never accept an API key (a key cannot create or revoke keys): they use `authMiddleware`, which only
 * reads sessions. The other two are the only routes that have `requireScope` in front so far.
 */

import { t } from './language.js'
import { Router } from 'express'
import { getUser } from './auth.js'
import { authMiddleware, requireRole } from './auth-middleware.js'
import { requireTrainerOrKey, scopesOf } from './api-key-auth.js'
import {
	ApiKeyInputError,
	ApiKeyLimitError,
	apiKeys,
	createApiKey,
	type ApiKeyRecord,
} from './api-keys.js'
import { createCourseUploadRouter } from './board/course-upload-routes.js'
import { rejectForeignOriginWrites } from './origin.js'

type KeyStatus = 'active' | 'expired' | 'void'

function keyStatus(record: ApiKeyRecord, now: number): KeyStatus {
	const user = getUser(record.user)
	if (!user || user.role !== 'trainer') return 'void'
	return Date.parse(record.expiresAt) <= now ? 'expired' : 'active'
}

export function createApiRouter(): Router {
	const router = Router()

	// Creating and revoking a key is as sensitive as any write: the origin check also runs here, not only globally
	router.use(rejectForeignOriginWrites)

	router.get('/keys', authMiddleware, requireRole('trainer'), (req, res) => {
		const now = Date.now()
		const keys = apiKeys()
			.list()
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
			.map((k) => ({
				id: k.id,
				name: k.name,
				scopes: k.scopes,
				createdAt: k.createdAt,
				lastUsedAt: k.lastUsedAt,
				expiresAt: k.expiresAt,
				status: keyStatus(k, now),
				mine: k.user === req.user!.email,
				ownerName: getUser(k.user)?.name ?? null,
			}))
		res.setHeader('Cache-Control', 'no-store')
		res.json({ keys })
	})

	router.post('/keys', authMiddleware, requireRole('trainer'), (req, res) => {
		const body = (req.body ?? {}) as { name?: unknown; scopes?: unknown; days?: unknown }
		try {
			const { key, record } = createApiKey(apiKeys(), {
				user: req.user!.email,
				name: body.name,
				scopes: body.scopes,
				days: body.days,
			})
			req.log?.info({ keyId: record.id, scopes: record.scopes }, 'API key created')
			// the one and only time the key is sent
			res.setHeader('Cache-Control', 'no-store')
			res.status(201).json({
				key,
				id: record.id,
				name: record.name,
				scopes: record.scopes,
				createdAt: record.createdAt,
				expiresAt: record.expiresAt,
			})
		} catch (err) {
			if (err instanceof ApiKeyInputError) {
				res.status(400).json({ error: err.message })
			} else if (err instanceof ApiKeyLimitError) {
				res.status(409).json({ error: err.message })
			} else {
				req.log?.error({ err }, 'API key could not be created')
				res
					.status(500)
					.json({ error: t('Access keys are not available', 'Zugangsschlüssel nicht verfügbar') })
			}
		}
	})

	router.delete('/keys/:id', authMiddleware, requireRole('trainer'), (req, res) => {
		const id = String(req.params.id)
		if (!/^[0-9a-f]{8}$/.test(id) || !apiKeys().revoke(id)) {
			res.status(404).json({ error: t('Key not found', 'Schlüssel nicht gefunden') })
			return
		}
		req.log?.info({ keyId: id }, 'API key revoked')
		res.json({ success: true })
	})

	router.get('/whoami', requireTrainerOrKey, (req, res) => {
		res.setHeader('Cache-Control', 'no-store')
		res.json({ user: req.user!.name, role: req.user!.role, scopes: scopesOf(req) })
	})

	router.use('/courses', createCourseUploadRouter())

	return router
}
