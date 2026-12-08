/**
 * Fix from the security review of the review merge (37398ac), against the auth router as sync.ts mounts it:
 *
 * 2. the invite link does not silently replace the session of another account: a page offers to keep it or to
 *    switch (POST with the origin check).
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Express } from 'express'
import type { Logger } from 'pino'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	kursBoardAnlegen,
	setupAuth,
	TEST_USERS,
	type AuthFixture,
} from '../../server/board/__tests__/helpers'

const DAY = 24 * 60 * 60 * 1000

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

/** Lets `days` days pass (only Date, timers stay real). */
function later(days: number) {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + days * DAY })
}

describe('fix 2: the invite link does not replace another account silently', () => {
	const tina = TEST_USERS.trainer
	const invite = (path: string, cookie?: string) => {
		const req = request(app).get(path)
		return cookie ? req.set('Cookie', `session=${encodeURIComponent(cookie)}`) : req
	}
	const linkOf = (email: string) =>
		(
			JSON.parse(readFileSync(join(fx.authDir, 'users.json'), 'utf-8')).users[email] as {
				inviteToken: string
			}
		).inviteToken

	it('without a session: login as before', async () => {
		const res = await invite(`/auth/invite?token=${linkOf(TEST_USERS.teilnehmer.email)}`)
		expect(res.status).toBe(302)
		expect(auth.kontoAusToken(tokenOf(cookieOf(res)!))?.email).toBe(TEST_USERS.teilnehmer.email)
	})

	it('own link while signed in: login as before (renews the session)', async () => {
		const own = auth.createSessionToken(tina.email, tina.role, tina.name)
		const res = await invite(`/auth/invite?token=${linkOf(tina.email)}`, own)
		expect(res.status).toBe(302)
		expect(auth.kontoAusToken(tokenOf(cookieOf(res)!))?.email).toBe(tina.email)
	})

	it('link of another account while signed in: a page, no cookie, no token in page or log', async () => {
		const own = auth.createSessionToken(tina.email, tina.role, tina.name)
		const link = linkOf(TEST_USERS.teilnehmer.email)
		const res = await invite(`/auth/invite?token=${link}&next=/`, own)
		expect(res.status).toBe(200)
		expect(res.headers['content-type']).toMatch(/^text\/html/)
		expect(cookieOf(res)).toBeUndefined()
		expect(res.headers['referrer-policy']).toBe('no-referrer')
		expect(res.headers['cache-control']).toBe('no-store')
		expect(res.text).toContain(tina.name)
		expect(res.text).toContain('anderen Konto')
		expect(res.text).toMatch(/<form method="post">/)
		expect(res.text).toMatch(/<a [^>]*href="\/"/)
		expect(res.text).not.toContain(link)
		expect(JSON.stringify(logInfo.mock.calls)).not.toContain(link)
		// a guest session is another account too
		const K = 'k-2026-11-22-trail-c9c9c9'
		await kursBoardAnlegen(K, 'trail')
		const guest = auth.createSessionToken(`gast/${K}/1/0123456789abcdef`, 'teilnehmer', 'Gina')
		expect((await invite(`/auth/invite?token=${link}`, guest)).status).toBe(200)
	})

	it('the page escapes the signed-in name', async () => {
		auth.createUser('x@example.com', '<b>Eve</b>', 'trainer', '000')
		const eve = auth.createSessionToken('x@example.com', 'trainer', '<b>Eve</b>')
		const res = await invite(`/auth/invite?token=${linkOf(TEST_USERS.teilnehmer.email)}`, eve)
		expect(res.text).not.toContain('<b>Eve</b>')
		expect(res.text).toContain('&lt;b&gt;Eve&lt;/b&gt;')
	})

	it('switching: POST from the own page logs in to the other account; from a foreign site 403', async () => {
		const own = auth.createSessionToken(tina.email, tina.role, tina.name)
		const link = linkOf(TEST_USERS.teilnehmer.email)
		const post = (headers: Record<string, string>) =>
			request(app)
				.post(`/auth/invite?token=${link}&next=/`)
				.set('Cookie', `session=${encodeURIComponent(own)}`)
				.set(headers)
		const foreign = await post({ 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' })
		expect(foreign.status).toBe(403)
		expect(cookieOf(foreign)).toBeUndefined()
		const embedded = await post({ 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'iframe' })
		expect(embedded.status).toBe(403)
		const ok = await post({
			'Sec-Fetch-Site': 'same-origin',
			'Sec-Fetch-Mode': 'navigate',
			'Sec-Fetch-Dest': 'document',
		})
		expect(ok.status).toBe(303)
		expect(ok.headers.location).toBe('/')
		expect(ok.headers['referrer-policy']).toBe('no-referrer')
		expect(auth.kontoAusToken(tokenOf(cookieOf(ok)!))?.email).toBe(TEST_USERS.teilnehmer.email)
		expect(JSON.stringify(logInfo.mock.calls)).not.toContain(link)
	})

	it('switching with an expired or unknown link: 410 or 400, no cookie', async () => {
		const own = auth.createSessionToken(tina.email, tina.role, tina.name)
		const post = (token: string) =>
			request(app)
				.post(`/auth/invite?token=${token}`)
				.set('Cookie', `session=${encodeURIComponent(own)}`)
				.set('Sec-Fetch-Site', 'same-origin')
		expect((await post('unbekannt')).status).toBe(400)
		const link = linkOf(TEST_USERS.teilnehmer.email)
		later(15)
		const expired = await post(link)
		expect(expired.status).toBe(410)
		expect(cookieOf(expired)).toBeUndefined()
	})
})
