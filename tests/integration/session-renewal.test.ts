/**
 * Fix from the security review of the review merge (37398ac), against the auth router as sync.ts mounts it:
 *
 * 1. sliding sessions: GET /auth/status renews a valid cookie session with fewer than 15 days left (and every
 *    old-format cookie) into a fresh token with the full lifetime, for accounts and guests, never a session that is
 *    no longer valid.
 */

import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Express } from 'express'
import type { Logger } from 'pino'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	kursBoardAnlegen,
	setupAuth,
	TEST_SECRET,
	TEST_USERS,
	type AuthFixture,
} from '../../server/board/__tests__/helpers'

const DAY = 24 * 60 * 60 * 1000
const FULL_S = 30 * 24 * 60 * 60

let fx: AuthFixture
let app: Express
let auth: typeof import('../../server/auth.js')
let original: string
const logInfo = vi.fn()

beforeAll(async () => {
	fx = await setupAuth()
	auth = await import('../../server/auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	const { requestIdMiddleware } = await import('../../server/request-id.js')
	const { logger } = await import('../../server/logger.js')
	vi.spyOn(logger, 'child').mockReturnValue({
		info: logInfo,
		warn: logInfo,
		error: logInfo,
		debug: logInfo,
	} as unknown as Logger)
	app = express()
	app.use(express.json())
	app.use(express.urlencoded({ extended: false }))
	app.use(requestIdMiddleware)
	app.use('/auth', authRouter)
	original = readFileSync(join(fx.authDir, 'users.json'), 'utf-8')
})

afterAll(() => fx.cleanup())

beforeEach(() => {
	writeFileSync(join(fx.authDir, 'users.json'), original, 'utf-8')
	logInfo.mockClear()
})

afterEach(() => {
	vi.useRealTimers()
})

const cookieOf = (res: request.Response): string | undefined =>
	(res.headers['set-cookie'] as unknown as string[] | undefined)?.[0]
const tokenOf = (header: string) => decodeURIComponent(/^session=([^;]+)/.exec(header)![1])
const attributes = (header: string) =>
	header
		.split(';')
		.slice(1)
		.map((s) => s.trim().replace(/=.*$/, '=…'))
		.sort()

/** Session token as the code before the merge wrote it: `email:role:name:expiry`, without sessionVersion. */
function oldFormatToken(email: string, role: string, name: string, expiry: number): string {
	const raw = [email, role, name].map(encodeURIComponent).join(':') + `:${expiry}`
	const payload = Buffer.from(raw, 'utf-8').toString('base64url')
	return `${payload}.${createHmac('sha256', TEST_SECRET).update(payload).digest('base64url')}`
}

const status = (cookie: string, https = false) => {
	const req = request(app)
		.get('/auth/status')
		.set('Cookie', `session=${encodeURIComponent(cookie)}`)
	return https ? req.set('X-Forwarded-Proto', 'https') : req
}

/** Lets `days` days pass (only Date, timers stay real). */
function later(days: number) {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + days * DAY })
}

describe('fix 1: sliding sessions at GET /auth/status', () => {
	const tina = TEST_USERS.trainer
	const fresh = () => auth.createSessionToken(tina.email, tina.role, tina.name)

	it('above 15 days left: same token, remaining lifetime (no renewal)', async () => {
		const token = fresh()
		later(10)
		const res = await status(token)
		expect(res.body.authenticated).toBe(true)
		const header = cookieOf(res)!
		expect(tokenOf(header)).toBe(token)
		const maxAge = Number(/Max-Age=(\d+)/.exec(header)![1])
		expect(maxAge).toBeLessThanOrEqual(20 * 24 * 60 * 60)
		expect(maxAge).toBeGreaterThan(20 * 24 * 60 * 60 - 120)
	})

	it('below 15 days left: a fresh token with the full lifetime and the login cookie attributes', async () => {
		const token = fresh()
		later(16)
		for (const https of [false, true]) {
			const res = await status(token, https)
			expect(res.body.authenticated).toBe(true)
			const header = cookieOf(res)!
			const renewed = tokenOf(header)
			expect(renewed).not.toBe(token)
			expect(Number(/Max-Age=(\d+)/.exec(header)![1])).toBe(FULL_S)
			const payload = auth.validateSessionToken(renewed)!
			expect(payload).toMatchObject({ email: tina.email, role: tina.role })
			expect(payload.expiresAt - Date.now()).toBeGreaterThan(30 * DAY - 60_000)
			// same attributes as the cookie of a login
			const { inviteToken } = auth.createUser(`login-${https}@example.com`, 'L', 'teilnehmer', 'k1')
			const loginReq = request(app).get(`/auth/invite?token=${inviteToken}`)
			const login = cookieOf(await (https ? loginReq.set('X-Forwarded-Proto', 'https') : loginReq))!
			expect(attributes(header)).toEqual(attributes(login))
		}
	})

	it('at most one renewal per request, and only at /auth/status', async () => {
		const token = fresh()
		later(16)
		expect((cookieOf(await status(token)) ?? '').split('session=').length).toBe(2)
		for (const path of ['/auth/me', '/auth/check', '/auth/ws-token']) {
			const res = await request(app)
				.get(path)
				.set('Cookie', `session=${encodeURIComponent(token)}`)
			expect(cookieOf(res), path).toBeUndefined()
		}
		const bearer = await request(app).get('/auth/status').set('Authorization', `Bearer ${token}`)
		expect(bearer.body.authenticated).toBe(true)
		expect(cookieOf(bearer)).toBeUndefined()
	})

	it('the renewed token carries the current sessionVersion', async () => {
		auth.endSessions(tina.email)
		auth.endSessions(tina.email)
		const token = fresh()
		later(20)
		const renewed = tokenOf(cookieOf(await status(token))!)
		expect(auth.validateSessionToken(renewed)?.sessionVersion).toBe(2)
		expect(auth.kontoAusToken(renewed)?.email).toBe(tina.email)
	})

	it('not renewed: deleted user, ended session, changed role', async () => {
		const ended = fresh()
		auth.endSessions(tina.email)
		const anna = TEST_USERS.teilnehmer
		const removed = auth.createSessionToken(anna.email, anna.role, anna.name)
		auth.removeUser(anna.email)
		const fritz = TEST_USERS.freelancer
		const demoted = auth.createSessionToken(fritz.email, fritz.role, fritz.name)
		auth.setRole(fritz.email, 'teilnehmer')
		later(20)
		for (const token of [ended, removed]) {
			const res = await status(token)
			expect(res.body).toEqual({ authenticated: false })
			expect(cookieOf(res)).toBeUndefined()
		}
		// the role change takes effect at once (stored role), the session is not extended
		const res = await status(demoted)
		expect(res.body.user.role).toBe('teilnehmer')
		expect(tokenOf(cookieOf(res)!)).toBe(demoted)
	})

	it('guests: renewed bound to board and link version; not after a renewed link or a deleted board', async () => {
		const { kursBoards } = await import('../../server/board/kurs-boards.js')
		const K = 'k-2026-11-22-trail-a7a7a7'
		await kursBoardAnlegen(K, 'trail')
		const guest = (version = 1) =>
			auth.createSessionToken(
				`gast/${K}/${version}/${randomBytes(8).toString('hex')}`,
				'teilnehmer',
				'Gina',
			)
		const token = guest()
		later(16)
		const res = await status(token)
		expect(res.body.user).toMatchObject({ gast: true, name: 'Gina', courseId: K })
		const renewed = tokenOf(cookieOf(res)!)
		expect(renewed).not.toBe(token)
		const payload = auth.validateSessionToken(renewed)!
		expect(payload.email).toBe(auth.validateSessionToken(token)!.email)
		expect(payload).toMatchObject({ role: 'teilnehmer', name: 'Gina' })

		kursBoards().linkErneuern(K)
		for (const t of [token, renewed]) {
			const after = await status(t)
			expect(after.body).toEqual({ authenticated: false })
			expect(cookieOf(after)).toBeUndefined()
		}
		const K2 = 'k-2026-11-22-trail-b8b8b8'
		await kursBoardAnlegen(K2, 'trail')
		const deleted = auth.createSessionToken(
			`gast/${K2}/1/${randomBytes(8).toString('hex')}`,
			'teilnehmer',
			'Gert',
		)
		kursBoards().loeschen(K2)
		const gone = await status(deleted)
		expect(gone.body).toEqual({ authenticated: false })
		expect(cookieOf(gone)).toBeUndefined()
	})

	it('old-format cookies (no sessionVersion) are renewed into the new format', async () => {
		const old = oldFormatToken(tina.email, tina.role, tina.name, Date.now() + 25 * DAY)
		const res = await status(old)
		expect(res.body.authenticated).toBe(true)
		const renewed = tokenOf(cookieOf(res)!)
		expect(renewed).not.toBe(old)
		const raw = Buffer.from(renewed.split('.')[0], 'base64url').toString('utf-8')
		expect(raw.split(':')).toHaveLength(5)
		expect(Number(/Max-Age=(\d+)/.exec(cookieOf(res)!)![1])).toBe(FULL_S)
	})
})
