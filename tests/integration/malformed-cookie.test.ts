/**
 * Fix from the security review of the review merge (37398ac), against the auth router as sync.ts mounts it:
 *
 * 3. a malformed `session` cookie is "no session", never 500.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Express } from 'express'
import type { Logger } from 'pino'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupAuth, type AuthFixture } from '../../server/board/__tests__/helpers'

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

describe('fix 3: a malformed session cookie is no session, never 500', () => {
	const BAD = ['%E0%A4%A', '%', '%zz', '%C0%AF', 'a%']
	it.each(BAD)('session=%s', async (bad) => {
		const send = (method: 'get' | 'post', path: string) =>
			request(app)[method](path).set('Cookie', `other=1; session=${bad}`)
		expect((await send('get', '/auth/check')).status).toBe(401)
		expect((await send('get', '/auth/ws-token')).status).toBe(401)
		expect((await send('get', '/auth/me')).status).toBe(401)
		expect((await send('get', '/auth/users')).status).toBe(401)
		const st = await send('get', '/auth/status')
		expect(st.status).toBe(200)
		expect(st.body).toEqual({ authenticated: false })
		expect((await send('get', '/auth/gruppe/unbekannt')).status).toBe(404)
		const { inviteToken } = auth.createUser(`m${BAD.indexOf(bad)}@example.com`, 'M', 'teilnehmer')
		expect((await send('get', `/auth/invite?token=${inviteToken}`)).status).toBe(302)
	})
})
