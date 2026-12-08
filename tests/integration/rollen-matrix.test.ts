/**
 * Rollen-Matrix der Auth-Routen (server/auth-routes.ts): Rechte kommen aus dem gespeicherten Nutzer, nicht aus dem
 * Session-Token. Je Route drei Tokens, die bei Ausstellung Trainerrechte hatten:
 *   Nutzer gelöscht → 401, auf Teilnehmer herabgestuft → 403, Sitzungen beendet (sessionVersion hochgezählt) → 401.
 * Die Board-Routen hinter server/sync.ts prüft tests/integration/sync-rollen.test.ts am gestarteten Server, weil sich
 * sync.ts nicht importieren lässt, ohne den ganzen Server zu starten.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import request from 'supertest'
import express, { type Express } from 'express'

let TMP: string
let app: Express
let authMod: typeof import('../../server/auth.js')

const SECRET = 'm'.repeat(64)

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'rollen-matrix-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = SECRET

	// auth.ts liest AUTH_DATA_DIR beim Laden des Moduls, deshalb erst nach dem Setzen importieren.
	authMod = await import('../../server/auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	const { authMiddleware } = await import('../../server/auth-middleware.js')

	app = express()
	app.use(express.json())
	app.use('/auth', authRouter)
	// Zeigt, was authMiddleware in req.user legt.
	app.get('/probe', authMiddleware, (req, res) => {
		res.json(req.user)
	})
})

afterAll(() => {
	rmSync(TMP, { recursive: true, force: true })
})

const ACTIVE = 'tina@example.com'
const DELETED = 'ex@example.com'
const DEMOTED = 'herab@example.com'
const ENDED = 'beendet@example.com'
const TARGET = 'anna@example.com'

let tokens: Record<'active' | 'deleted' | 'demoted' | 'ended', string>

beforeEach(() => {
	writeFileSync(
		join(TMP, 'users.json'),
		JSON.stringify({ users: {}, serverSecret: '' }, null, 2),
		'utf-8',
	)
	for (const email of [ACTIVE, DELETED, DEMOTED, ENDED]) {
		authMod.createUser(email, email.split('@')[0], 'trainer', 'k1')
	}
	authMod.createUser(TARGET, 'Anna', 'teilnehmer', 'k1')
	tokens = {
		active: authMod.createSessionToken(ACTIVE, 'trainer', 'tina'),
		deleted: authMod.createSessionToken(DELETED, 'trainer', 'ex'),
		demoted: authMod.createSessionToken(DEMOTED, 'trainer', 'herab'),
		ended: authMod.createSessionToken(ENDED, 'trainer', 'beendet'),
	}
	// Erst nach dem Ausstellen der Tokens ändern: Das Token selbst sagt weiter „trainer“.
	authMod.removeUser(DELETED)
	authMod.setRole(DEMOTED, 'teilnehmer')
	authMod.endSessions(ENDED)
})

type Method = 'get' | 'post' | 'patch' | 'delete'

async function call(method: Method, path: string, token: string, body?: object): Promise<number> {
	const req = request(app)[method](path).set('Authorization', `Bearer ${token}`)
	return (await (body ? req.send(body) : req)).status
}

const TARGET_PATH = `/auth/users/${encodeURIComponent(TARGET)}`

/** Jede Route aus server/auth-routes.ts mit authMiddleware und Rollenprüfung. */
const ROUTES: [method: Method, path: string, body?: object][] = [
	['get', '/auth/users'],
	['post', '/auth/users', { email: 'neu@example.com', name: 'Neu', role: 'teilnehmer' }],
	['patch', TARGET_PATH, { courseId: 'k2' }],
	['delete', TARGET_PATH],
	['post', `${TARGET_PATH}/invite`],
]

describe('Rollen-Matrix: Rechte aus dem gespeicherten Nutzer', () => {
	it.each(ROUTES)('%s %s', async (method, path, body) => {
		expect(await call(method, path, tokens.deleted, body), 'gelöscht').toBe(401)
		expect(await call(method, path, tokens.demoted, body), 'herabgestuft').toBe(403)
		expect(await call(method, path, tokens.ended, body), 'Sitzungen beendet').toBe(401)
		// Gegenprobe: Der aktive Trainer kommt an der Prüfung vorbei (Handler antwortet, kein 401/403).
		expect([401, 403]).not.toContain(await call(method, path, tokens.active, body))
	})

	it('GET /auth/me: gelöscht und beendet 401, herabgestuft mit gespeicherter Rolle', async () => {
		expect(await call('get', '/auth/me', tokens.deleted)).toBe(401)
		expect(await call('get', '/auth/me', tokens.ended)).toBe(401)
		const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${tokens.demoted}`)
		expect(res.status).toBe(200)
		expect(res.body.role).toBe('teilnehmer')
	})

	it('GET /auth/status: gelöscht und beendet nicht angemeldet, herabgestuft mit gespeicherter Rolle', async () => {
		const status = async (token: string) =>
			(await request(app).get('/auth/status').set('Cookie', `session=${token}`)).body
		expect(await status(tokens.deleted)).toEqual({ authenticated: false })
		expect(await status(tokens.ended)).toEqual({ authenticated: false })
		const demoted = await status(tokens.demoted)
		expect(demoted.authenticated).toBe(true)
		expect(demoted.user.role).toBe('teilnehmer')
	})

	it('req.user kommt aus dem gespeicherten Datensatz (Rolle, Name, courseId), nicht aus dem Token', async () => {
		authMod.setCourseId(DEMOTED, 'k3')
		const res = await request(app).get('/probe').set('Authorization', `Bearer ${tokens.demoted}`)
		expect(res.status).toBe(200)
		expect(res.body).toEqual({
			email: DEMOTED,
			name: 'herab',
			role: 'teilnehmer',
			courseId: 'k3',
			modul: 'primary',
		})

		const fremderName = authMod.createSessionToken(ACTIVE, 'trainer', 'Name im Token')
		const probe = await request(app).get('/probe').set('Authorization', `Bearer ${fremderName}`)
		expect(probe.body.name).toBe('tina')
	})

	it('nach dem Beenden gilt ein neu ausgestelltes Token wieder', async () => {
		const neu = authMod.createSessionToken(ENDED, 'trainer', 'beendet')
		expect(await call('get', '/auth/users', neu)).toBe(200)
		authMod.endSessions(ENDED)
		expect(await call('get', '/auth/users', neu)).toBe(401)
	})
})

describe('sessionVersion: Bestand ohne das Feld', () => {
	/** Token im Format vor der sessionVersion: base64url(email:role:name:expiry).sig */
	function legacyToken(email: string, role: string, name: string): string {
		const raw = `${encodeURIComponent(email)}:${encodeURIComponent(role)}:${encodeURIComponent(name)}:${Date.now() + 60_000}`
		const payload = Buffer.from(raw, 'utf-8').toString('base64url')
		const sig = createHmac('sha256', SECRET).update(payload).digest('base64url')
		return `${payload}.${sig}`
	}

	it('altes Token ohne Version gilt als Version 0 und bleibt gültig, bis die Sitzungen beendet werden', async () => {
		const token = legacyToken(ACTIVE, 'trainer', 'tina')
		expect(await call('get', '/auth/users', token)).toBe(200)
		authMod.endSessions(ACTIVE)
		expect(await call('get', '/auth/users', token)).toBe(401)
	})

	it('Datensatz ohne sessionVersion gilt als Version 0', async () => {
		writeFileSync(
			join(TMP, 'users.json'),
			JSON.stringify({
				users: {
					[ACTIVE]: {
						email: ACTIVE,
						name: 'tina',
						role: 'trainer',
						courseId: 'k1',
						inviteToken: 'a'.repeat(32),
						createdAt: '2026-10-01T00:00:00.000Z',
					},
				},
				serverSecret: '',
			}),
			'utf-8',
		)
		expect(await call('get', '/auth/users', legacyToken(ACTIVE, 'trainer', 'tina'))).toBe(200)
		expect(
			await call('get', '/auth/users', authMod.createSessionToken(ACTIVE, 'trainer', 'tina')),
		).toBe(200)
	})
})
