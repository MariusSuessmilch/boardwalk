/**
 * Einladungslinks mit Ablauf (Standard 14 Tage, INVITE_TTL_DAYS), Übergang für Bestandsnutzer ohne Ablauffeld und
 * Neu-Ausstellen (POST /auth/users/:email/invite, nur Trainer).
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import express, { type Express } from 'express'

let TMP: string
let FILE: string
let app: Express
let authMod: typeof import('../../server/auth.js')

const DAY = 24 * 60 * 60 * 1000

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'einladung-ablauf-'))
	FILE = join(TMP, 'users.json')
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = 'e'.repeat(64)

	authMod = await import('../../server/auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	app = express()
	app.use(express.json())
	app.use('/auth', authRouter)
})

afterAll(() => {
	rmSync(TMP, { recursive: true, force: true })
})

beforeEach(() => {
	writeFileSync(FILE, JSON.stringify({ users: {}, serverSecret: '' }, null, 2), 'utf-8')
})

afterEach(() => {
	delete process.env.INVITE_TTL_DAYS
})

function stored(email: string) {
	return JSON.parse(readFileSync(FILE, 'utf-8')).users[email]
}

/** Ändert Felder eines Nutzers direkt in users.json (wie eine Handkorrektur). */
function patchStored(email: string, fields: Record<string, unknown>) {
	const store = JSON.parse(readFileSync(FILE, 'utf-8'))
	Object.assign(store.users[email], fields)
	writeFileSync(FILE, JSON.stringify(store), 'utf-8')
}

function expectAbout(iso: string, expected: number) {
	expect(Math.abs(Date.parse(iso) - expected)).toBeLessThan(60_000)
}

const invite = (token: string) => request(app).get(`/auth/invite?token=${token}`)

describe('Ablauf', () => {
	it('neue Einladung gilt 14 Tage ab Ausstellung', () => {
		const { user } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		expectAbout(user.inviteExpiresAt!, Date.now() + 14 * DAY)
		expect(stored('anna@example.com').inviteExpiresAt).toBe(user.inviteExpiresAt)
	})

	it('Frist über INVITE_TTL_DAYS einstellbar', () => {
		process.env.INVITE_TTL_DAYS = '3'
		const { user } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		expectAbout(user.inviteExpiresAt!, Date.now() + 3 * DAY)
	})

	it('innerhalb der Frist mehrfach nutzbar (mehrere Geräte)', async () => {
		const { inviteToken } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		for (let i = 0; i < 3; i++) {
			const res = await invite(inviteToken)
			expect(res.status).toBe(302)
			expect(res.headers['set-cookie']?.[0]).toMatch(/^session=/)
		}
	})

	it('abgelaufen: 410 mit deutscher Meldung, keine Anmeldung', async () => {
		const { inviteToken } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		patchStored('anna@example.com', { inviteExpiresAt: new Date(Date.now() - 1000).toISOString() })
		const res = await invite(inviteToken)
		expect(res.status).toBe(410)
		expect(res.body.error).toMatch(/abgelaufen/)
		expect(res.headers['set-cookie']).toBeUndefined()
	})

	it('unlesbares Ablaufdatum gilt als abgelaufen', async () => {
		const { inviteToken } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		patchStored('anna@example.com', { inviteExpiresAt: 'irgendwann' })
		expect((await invite(inviteToken)).status).toBe(410)
	})
})

describe('Bestandsnutzer ohne Ablauffeld', () => {
	const legacyUser = (email: string, inviteToken: string) => ({
		email,
		name: 'Alt',
		role: 'teilnehmer',
		courseId: '001',
		inviteToken,
		createdAt: '2026-05-01T00:00:00.000Z',
	})

	it('nicht sofort ausgesperrt; beim ersten Lesen gilt die volle Frist ab jetzt und wird gespeichert', async () => {
		const token = 'a'.repeat(32)
		writeFileSync(
			FILE,
			JSON.stringify({
				users: { 'alt@example.com': legacyUser('alt@example.com', token) },
				serverSecret: '',
			}),
			'utf-8',
		)
		authMod.listUsers() // erstes Lesen, z. B. beim Serverstart
		const gesetzt = stored('alt@example.com').inviteExpiresAt
		expectAbout(gesetzt, Date.now() + 14 * DAY)

		expect((await invite(token)).status).toBe(302)
		// Späteres Lesen verschiebt die Frist nicht
		expect(stored('alt@example.com').inviteExpiresAt).toBe(gesetzt)
	})

	it('Lesefehler: users.json wird nicht überschrieben', () => {
		writeFileSync(FILE, '{ "users": { kaputt', 'utf-8')
		expect(authMod.listUsers()).toEqual([])
		expect(authMod.validateInviteToken('a'.repeat(32))).toEqual({ error: 'invalid' })
		expect(readFileSync(FILE, 'utf-8')).toBe('{ "users": { kaputt')
	})
})

describe('Neu ausstellen: POST /auth/users/:email/invite', () => {
	let trainer: string

	beforeEach(() => {
		authMod.createUser('tina@example.com', 'Tina', 'trainer')
		trainer = authMod.createSessionToken('tina@example.com', 'trainer', 'Tina')
	})

	const reissue = (email: string, token: string) =>
		request(app)
			.post(`/auth/users/${encodeURIComponent(email)}/invite`)
			.set('Authorization', `Bearer ${token}`)

	it('neues Token, altes sofort ungültig, Sitzungen beendet, Frist neu', async () => {
		const { inviteToken: alt } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		const annaSession = authMod.createSessionToken('anna@example.com', 'teilnehmer', 'Anna')
		patchStored('anna@example.com', { inviteExpiresAt: new Date(Date.now() - DAY).toISOString() })

		const res = await reissue('anna@example.com', trainer)
		expect(res.status).toBe(200)
		expect(res.body.inviteUrl).toMatch(/^\/auth\/invite\?token=[a-f0-9]{32}$/)
		expect(res.body.user.email).toBe('anna@example.com')
		expect(res.body.user.inviteToken).toBeUndefined()
		const neu = res.body.inviteUrl.split('token=')[1]
		expect(neu).not.toBe(alt)

		expect((await invite(alt)).status).toBe(400)
		expect((await invite(neu)).status).toBe(302)
		expectAbout(stored('anna@example.com').inviteExpiresAt, Date.now() + 14 * DAY)
		expect(stored('anna@example.com').sessionVersion).toBe(1)
		expect(authMod.kontoAusToken(annaSession)).toBeNull()
	})

	it('unbekannter Nutzer: 404', async () => {
		expect((await reissue('nie@example.com', trainer)).status).toBe(404)
	})

	it('nur Trainer: Freelancer und Teilnehmer 403', async () => {
		authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		authMod.createUser('fritz@example.com', 'Fritz', 'freelancer')
		const fritz = authMod.createSessionToken('fritz@example.com', 'freelancer', 'Fritz')
		const anna = authMod.createSessionToken('anna@example.com', 'teilnehmer', 'Anna')
		expect((await reissue('anna@example.com', fritz)).status).toBe(403)
		expect((await reissue('anna@example.com', anna)).status).toBe(403)
	})
})
