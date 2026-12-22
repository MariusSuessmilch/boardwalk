/**
 * server/api-key-auth.ts: where an API key is accepted, and how.
 *
 * - Only in the header `Authorization: Bearer bw_…`, and only on a route that has `requireScope(scope)` (or
 *   `requireTrainerOrKey`) in front. Every other route keeps answering 401, because `authMiddleware` cannot read a key.
 * - Never in a URL (`rejectKeyInUrl`, 400, before anything is logged), never in a cookie, never on the WebSocket.
 * - The creating account is checked live on every request: it must exist and still be a trainer.
 * - Failed attempts are logged without the key and counted per IP like the group link (rate-limit.ts).
 */

import { t } from './language.js'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { getUser, userModul, type Konto } from './auth.js'
import { authMiddleware } from './auth-middleware.js'
import { API_SCOPES, type ApiScope } from './api-scopes.js'
import { apiKeys, verifyApiKey } from './api-keys.js'
import { logger } from './logger.js'
import { clientIp, createWindowCounter } from './rate-limit.js'
import { loggablePath } from './request-id.js'

declare module 'express-serve-static-core' {
	interface Request {
		/** Set when the request was authenticated by an API key (not by a session) */
		apiKey?: { id: string; scopes: ApiScope[] }
	}
}

/** Failed attempts per IP and minute before the address waits (like the group link, 429 with `Retry-After`). */
export const KEY_FAILURE_MAX = 10

const failures = createWindowCounter({ max: KEY_FAILURE_MAX })

/** For tests: forget all counted failures. */
export function resetKeyFailureLimit(): void {
	failures.reset()
}

/** A key as it can appear in a URL, also percent-encoded. */
const KEY_IN_URL = /bw(?:_|%5f)[0-9a-f]{8}(?:_|%5f)/i

/**
 * First middleware of the server: a request whose URL carries a key is rejected with 400 before it reaches a handler
 * or a log (the request log writes `loggablePath`, which hides a key as well).
 */
export function rejectKeyInUrl(req: Request, res: Response, next: NextFunction): void {
	if (KEY_IN_URL.test(req.originalUrl || req.url)) {
		;(req.log ?? logger).warn(
			{ method: req.method, path: loggablePath(req.originalUrl || req.url) },
			'API key in the URL rejected',
		)
		res.status(400).json({
			error: t(
				'Access keys belong in the Authorization header, never in the address',
				'Zugangsschlüssel gehören in den Authorization-Header, nie in die Adresse',
			),
		})
		return
	}
	next()
}

function bearerKey(req: Request): string | null {
	const header = req.headers['authorization']
	if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null
	const value = header.slice(7).trim()
	return value.startsWith('bw_') ? value : null
}

function deny(req: Request, res: Response, reason: string, keyId?: string): void {
	failures.hit(clientIp(req))
	;(req.log ?? logger).warn({ reason, keyId, ip: clientIp(req) }, 'API key refused')
	res.status(401).json({ error: t('Not signed in', 'Nicht authentifiziert') })
}

function machineAuth(scope: ApiScope | null): RequestHandler {
	return (req, res, next) => {
		const key = bearerKey(req)
		if (key === null) {
			// no key: a trainer session (cookie or session bearer) has all scopes
			authMiddleware(req, res, () => {
				if (req.user!.role !== 'trainer') {
					res.status(403).json({ error: t('You do not have permission', 'Keine Berechtigung') })
					return
				}
				next()
			})
			return
		}

		const waiting = failures.blocked(clientIp(req))
		if (waiting !== null) {
			res.setHeader('Retry-After', String(waiting))
			res.status(429).json({
				error: t('Too many requests, please wait a moment', 'Zu viele Anfragen, bitte kurz warten'),
			})
			return
		}

		const store = apiKeys()
		try {
			const result = verifyApiKey(store, key)
			if (!result.ok) return deny(req, res, result.reason)
			const { record } = result

			// The account behind the key, live: gone or no longer a trainer voids the key at once
			const user = getUser(record.user)
			if (!user) return deny(req, res, 'account-gone', record.id)
			if (user.role !== 'trainer') return deny(req, res, 'account-not-trainer', record.id)

			if (scope !== null && !record.scopes.includes(scope)) {
				res.status(403).json({ error: t('You do not have permission', 'Keine Berechtigung') })
				return
			}

			store.touch(record.id)
			const konto: Konto = {
				email: user.email,
				name: user.name,
				role: user.role,
				courseId: user.courseId || '000',
				modul: userModul(user),
			}
			req.user = konto
			req.apiKey = { id: record.id, scopes: record.scopes }
			next()
		} catch (err) {
			;(req.log ?? logger).error({ err }, 'API keys not available')
			res
				.status(500)
				.json({ error: t('Access keys are not available', 'Zugangsschlüssel nicht verfügbar') })
		}
	}
}

/** A valid API key with this scope, or a trainer session. Put it in front of a route to open it to machines. */
export function requireScope(scope: ApiScope): RequestHandler {
	return machineAuth(scope)
}

/** Any valid API key (whatever its scopes), or a trainer session. */
export const requireTrainerOrKey: RequestHandler = machineAuth(null)

/** Scopes of the request: those of the key, all of them for a trainer session. */
export function scopesOf(req: Request): ApiScope[] {
	return req.apiKey ? [...req.apiKey.scopes] : [...API_SCOPES]
}
