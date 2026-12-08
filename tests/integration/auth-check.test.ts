/**
 * GET /auth/check: Prüfroute für nginx (auth_request vor /board-content/). 204 mit gültiger Sitzung, sonst 401;
 * die Antwort enthält keine Nutzerdaten.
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

const SECRET = 'b'.repeat(64)

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'auth-check-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = SECRET
	// auth.ts liest AUTH_DATA_DIR beim Laden, deshalb erst danach importieren
	authMod = await import('../../server/auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	app = express()
	app.use('/auth', authRouter)
})

afterAll(() => {
	rmSync(TMP, { recursive: true, force: true })
})

beforeEach(() => {
	writeFileSync(join(TMP, 'users.json'), JSON.stringify({ users: {}, serverSecret: '' }), 'utf-8')
})

/** Session-Cookie wie nach dem Einladungslink (URL-kodiert, siehe GET /auth/invite). */
const cookie = (token: string) => `session=${encodeURIComponent(token)}`

function tokenMitAblauf(email: string, ablauf: number): string {
	const raw = `${encodeURIComponent(email)}:teilnehmer:${encodeURIComponent('Teilnehmer')}:${ablauf}`
	const payload = Buffer.from(raw, 'utf-8').toString('base64url')
	const sig = createHmac('sha256', SECRET).update(payload).digest('base64url')
	return `${payload}.${sig}`
}

describe('GET /auth/check', () => {
	it('ohne Cookie und ohne Bearer: 401', async () => {
		const res = await request(app).get('/auth/check')
		expect(res.status).toBe(401)
	})

	it('mit gültigem Session-Cookie: 204 ohne Inhalt und ohne Nutzerdaten', async () => {
		authMod.createUser('teilnehmer@example.com', 'Teilnehmer', 'teilnehmer')
		const token = authMod.createSessionToken('teilnehmer@example.com', 'teilnehmer', 'Teilnehmer')

		const res = await request(app).get('/auth/check').set('Cookie', cookie(token))
		expect(res.status).toBe(204)
		expect(res.text).toBe('')
		expect(JSON.stringify(res.headers)).not.toContain('teilnehmer@example.com')
		expect(res.headers['cache-control']).toBe('no-store')
	})

	it('gilt für jede Rolle, auch den Exporter des Backups (freelancer)', async () => {
		for (const [email, role] of [
			['trainer@example.com', 'trainer'],
			['freelancer@example.com', 'freelancer'],
			['exporter@internal', 'freelancer'],
		] as const) {
			authMod.createUser(email, 'Name', role)
			const token = authMod.createSessionToken(email, role, 'Name')
			const res = await request(app).get('/auth/check').set('Cookie', cookie(token))
			expect(res.status, email).toBe(204)
		}
	})

	it('nimmt wie die anderen geschützten Routen auch Authorization: Bearer', async () => {
		authMod.createUser('trainer@example.com', 'Trainer', 'trainer')
		const token = authMod.createSessionToken('trainer@example.com', 'trainer', 'Trainer')
		const res = await request(app).get('/auth/check').set('Authorization', `Bearer ${token}`)
		expect(res.status).toBe(204)
	})

	it('abgelaufenes Token: 401', async () => {
		authMod.createUser('teilnehmer@example.com', 'Teilnehmer', 'teilnehmer')
		const token = tokenMitAblauf('teilnehmer@example.com', Date.now() - 1000)
		const res = await request(app).get('/auth/check').set('Cookie', cookie(token))
		expect(res.status).toBe(401)
	})

	it('gefälschte Signatur oder Unsinn im Cookie: 401', async () => {
		authMod.createUser('teilnehmer@example.com', 'Teilnehmer', 'teilnehmer')
		const echt = authMod.createSessionToken('teilnehmer@example.com', 'teilnehmer', 'Teilnehmer')
		const fremdeSignatur = `${echt.slice(0, echt.lastIndexOf('.'))}.${'A'.repeat(43)}`
		for (const token of [fremdeSignatur, 'kein-token', '']) {
			const res = await request(app).get('/auth/check').set('Cookie', cookie(token))
			expect(res.status, token).toBe(401)
		}
	})

	it('beendete Sitzung (Nutzer gelöscht, Token noch nicht abgelaufen): 401 wie bei Board-Sync und Board-Routen', async () => {
		authMod.createUser('teilnehmer@example.com', 'Teilnehmer', 'teilnehmer')
		const token = authMod.createSessionToken('teilnehmer@example.com', 'teilnehmer', 'Teilnehmer')
		expect((await request(app).get('/auth/check').set('Cookie', cookie(token))).status).toBe(204)

		authMod.removeUser('teilnehmer@example.com')
		const res = await request(app).get('/auth/check').set('Cookie', cookie(token))
		expect(res.status).toBe(401)
		expect(JSON.stringify(res.body)).not.toContain('teilnehmer@example.com')
	})

	it('„Sitzungen beenden“ (sessionVersion +1): das alte Token bekommt 401, ein neues wieder 204', async () => {
		authMod.createUser('teilnehmer@example.com', 'Teilnehmer', 'teilnehmer')
		const token = authMod.createSessionToken('teilnehmer@example.com', 'teilnehmer', 'Teilnehmer')
		expect((await request(app).get('/auth/check').set('Cookie', cookie(token))).status).toBe(204)

		authMod.endSessions('teilnehmer@example.com')
		expect((await request(app).get('/auth/check').set('Cookie', cookie(token))).status).toBe(401)
		const neu = authMod.createSessionToken('teilnehmer@example.com', 'teilnehmer', 'Teilnehmer')
		expect((await request(app).get('/auth/check').set('Cookie', cookie(neu))).status).toBe(204)
	})
})
