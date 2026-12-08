/**
 * Session-Cookie nur noch HttpOnly (M4): Attribute beim Einladungslink, Aufwertung alter Cookies über /auth/status,
 * kurzlebiges WebSocket-Token über GET /auth/ws-token (eigener Tokentyp, nie an HTTP-Routen gültig).
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import express, { type Express } from 'express'

let TMP: string
let app: Express
let auth: typeof import('../../server/auth.js')

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'ws-anmeldung-it-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = 'w'.repeat(64)
	auth = await import('../../server/auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	app = express()
	app.use(express.json())
	app.use('/auth', authRouter)
})

afterAll(() => rmSync(TMP, { recursive: true, force: true }))

beforeEach(() => {
	writeFileSync(join(TMP, 'users.json'), JSON.stringify({ users: {}, serverSecret: '' }), 'utf-8')
})

afterEach(() => vi.restoreAllMocks())

const attributes = (header: string) =>
	header
		.split(';')
		.slice(1)
		.map((s) => s.trim().split('=')[0].toLowerCase())

function setCookie(res: request.Response): string | undefined {
	const header = res.headers['set-cookie'] as unknown as string[] | undefined
	return header?.[0]
}

function anna(): string {
	auth.createUser('anna@example.com', 'Anna', 'teilnehmer', 'k1')
	return auth.createSessionToken('anna@example.com', 'teilnehmer', 'Anna')
}

describe('Session-Cookie', () => {
	it('Einladungslink setzt HttpOnly, SameSite=Lax, Path=/; Secure nur über HTTPS', async () => {
		const { inviteToken } = auth.createUser('anna@example.com', 'Anna', 'teilnehmer')

		const http = setCookie(await request(app).get(`/auth/invite?token=${inviteToken}`))!
		expect(http).toMatch(/^session=/)
		expect(attributes(http)).toEqual(
			expect.arrayContaining(['httponly', 'samesite', 'path', 'max-age']),
		)
		expect(http).toMatch(/SameSite=Lax/)
		expect(http).toMatch(/Path=\//)
		expect(attributes(http)).not.toContain('secure')

		const https = setCookie(
			await request(app).get(`/auth/invite?token=${inviteToken}`).set('X-Forwarded-Proto', 'https'),
		)!
		expect(attributes(https)).toEqual(expect.arrayContaining(['httponly', 'secure']))
	})

	it('/auth/status setzt ein altes, lesbares Cookie mit demselben Token als HttpOnly neu (ohne Neuanmeldung)', async () => {
		const token = anna()
		const res = await request(app)
			.get('/auth/status')
			.set('Cookie', `session=${encodeURIComponent(token)}`)
		expect(res.body.authenticated).toBe(true)
		const header = setCookie(res)!
		expect(header.split(';')[0]).toBe(`session=${encodeURIComponent(token)}`)
		expect(attributes(header)).toEqual(expect.arrayContaining(['httponly', 'samesite', 'path']))
		// Ablauf wie das Token (30 Tage ab Ausstellung), nicht verlängert
		const maxAge = Number(/Max-Age=(\d+)/.exec(header)?.[1])
		expect(maxAge).toBeGreaterThan(30 * 24 * 60 * 60 - 60)
		expect(maxAge).toBeLessThanOrEqual(30 * 24 * 60 * 60)
	})

	it('Ablauf beim Aufwerten = Restlaufzeit des Tokens', async () => {
		const token = anna()
		const now = Date.now()
		vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 24 * 60 * 60 * 1000)
		const header = setCookie(
			await request(app)
				.get('/auth/status')
				.set('Cookie', `session=${encodeURIComponent(token)}`),
		)!
		const maxAge = Number(/Max-Age=(\d+)/.exec(header)?.[1])
		expect(maxAge).toBeGreaterThan(20 * 24 * 60 * 60 - 60)
		expect(maxAge).toBeLessThanOrEqual(20 * 24 * 60 * 60)
	})

	it('kein Set-Cookie ohne gültige Sitzung und bei Bearer-Anmeldung', async () => {
		expect(setCookie(await request(app).get('/auth/status'))).toBeUndefined()
		expect(
			setCookie(await request(app).get('/auth/status').set('Cookie', 'session=kaputt.token')),
		).toBeUndefined()
		const token = anna()
		const bearer = await request(app).get('/auth/status').set('Authorization', `Bearer ${token}`)
		expect(bearer.body.authenticated).toBe(true)
		expect(setCookie(bearer)).toBeUndefined()
	})
})

describe('GET /auth/ws-token', () => {
	it('nur mit gültiger Sitzung (Cookie oder Bearer), Antwort nicht cachebar', async () => {
		expect((await request(app).get('/auth/ws-token')).status).toBe(401)
		expect(
			(await request(app).get('/auth/ws-token').set('Cookie', 'session=kaputt.token')).status,
		).toBe(401)

		const token = anna()
		const viaCookie = await request(app)
			.get('/auth/ws-token')
			.set('Cookie', `session=${encodeURIComponent(token)}`)
		expect(viaCookie.status).toBe(200)
		expect(viaCookie.headers['cache-control']).toBe('no-store')
		expect(typeof viaCookie.body.token).toBe('string')
		expect(auth.validateWsToken(viaCookie.body.token)).toMatchObject({
			email: 'anna@example.com',
			role: 'teilnehmer',
			sessionVersion: 0,
		})

		const viaBearer = await request(app)
			.get('/auth/ws-token')
			.set('Authorization', `Bearer ${token}`)
		expect(viaBearer.status).toBe(200)
	})

	it('keins nach beendeten Sitzungen oder für gelöschte Nutzer', async () => {
		const token = anna()
		auth.endSessions('anna@example.com')
		expect(
			(await request(app).get('/auth/ws-token').set('Authorization', `Bearer ${token}`)).status,
		).toBe(401)
		auth.removeUser('anna@example.com')
		expect(
			(await request(app).get('/auth/ws-token').set('Authorization', `Bearer ${token}`)).status,
		).toBe(401)
	})

	it('WebSocket-Token gilt nicht an HTTP-Routen (weder als Bearer noch als Cookie)', async () => {
		const ws = (await request(app).get('/auth/ws-token').set('Authorization', `Bearer ${anna()}`))
			.body.token as string
		expect(auth.validateSessionToken(ws)).toBeNull()
		expect(auth.kontoAusToken(ws)).toBeNull()
		expect((await request(app).get('/auth/me').set('Authorization', `Bearer ${ws}`)).status).toBe(
			401,
		)
		expect(
			(
				await request(app)
					.get('/auth/status')
					.set('Cookie', `session=${encodeURIComponent(ws)}`)
			).body,
		).toEqual({ authenticated: false })
		// kein Token aus einem Token
		expect(
			(await request(app).get('/auth/ws-token').set('Authorization', `Bearer ${ws}`)).status,
		).toBe(401)
	})
})

describe('WebSocket-Token', () => {
	const ANNA = { email: 'anna@example.com', name: 'Anna', role: 'teilnehmer' as const }
	it('läuft nach höchstens zwei Minuten ab', () => {
		anna()
		const now = Date.now()
		const token = auth.createWsToken(ANNA)
		expect(auth.WS_TOKEN_TTL_MS).toBeLessThanOrEqual(2 * 60 * 1000)
		vi.spyOn(Date, 'now').mockReturnValue(now + auth.WS_TOKEN_TTL_MS - 1000)
		expect(auth.validateWsToken(token)).not.toBeNull()
		vi.spyOn(Date, 'now').mockReturnValue(now + auth.WS_TOKEN_TTL_MS + 1000)
		expect(auth.validateWsToken(token)).toBeNull()
	})

	it('trägt die sessionVersion des Nutzers', () => {
		anna()
		auth.endSessions('anna@example.com')
		auth.endSessions('anna@example.com')
		expect(auth.validateWsToken(auth.createWsToken(ANNA))?.sessionVersion).toBe(2)
	})

	it('Session-Token gilt nicht als WebSocket-Token; Fälschungen und Verstümmelungen nicht', () => {
		const session = anna()
		const ws = auth.createWsToken(ANNA)
		expect(auth.validateWsToken(session)).toBeNull()
		expect(auth.validateWsToken(`ws.${session}`)).toBeNull()
		expect(auth.validateWsToken(ws.slice(0, -2))).toBeNull()
		expect(auth.validateWsToken(ws.replace(/^ws\./, ''))).toBeNull()
		expect(auth.validateWsToken('')).toBeNull()
		expect(auth.validateWsToken('ws.')).toBeNull()
	})
})
