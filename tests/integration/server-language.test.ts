/**
 * server/language.ts: the language of server texts. The cookie of the browser wins over `BOARD_LANGUAGE`, requests in
 * different languages do not mix, and a real route answers in both.
 */

import express, { type Express } from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setupAuth, type AuthFixture } from '../../server/board/__tests__/helpers'
import { currentLanguage, languageFromCookie, languageMiddleware, t } from '../../server/language'

afterEach(() => {
	vi.unstubAllEnvs()
})

describe('language of a request', () => {
	it('takes the default from BOARD_LANGUAGE, then English', () => {
		for (const [value, expected] of [
			['de', 'de'],
			['en', 'en'],
			['', 'en'],
			['fr', 'en'],
		]) {
			vi.stubEnv('BOARD_LANGUAGE', value)
			expect(languageFromCookie(undefined)).toBe(expected)
			expect(currentLanguage()).toBe(expected)
		}
	})

	it('lets the cookie win over the default', () => {
		vi.stubEnv('BOARD_LANGUAGE', 'de')
		expect(languageFromCookie('session=x; board-language=en')).toBe('en')
		vi.stubEnv('BOARD_LANGUAGE', 'en')
		expect(languageFromCookie('board-language=de')).toBe('de')
		expect(languageFromCookie('board-language=xx')).toBe('en')
	})

	it('keeps two requests at the same time apart', async () => {
		const app = express()
		app.use(languageMiddleware)
		let arrived = 0
		let release!: () => void
		const both = new Promise<void>((resolve) => {
			release = resolve
		})
		app.get('/', async (_req, res) => {
			if (++arrived === 2) release()
			await both
			res.send(t('Hello', 'Hallo'))
		})
		const [en, de] = await Promise.all(
			['en', 'de'].map((l) => request(app).get('/').set('Cookie', `board-language=${l}`)),
		)
		expect(en.text).toBe('Hello')
		expect(de.text).toBe('Hallo')
	})
})

describe('unknown invite link', () => {
	let fx: AuthFixture
	let app: Express

	beforeAll(async () => {
		fx = await setupAuth()
		const { authRouter } = await import('../../server/auth-routes.js')
		const language = await import('../../server/language.js')
		app = express()
		app.use(language.languageMiddleware)
		app.use('/auth', authRouter)
	})
	afterAll(() => fx.cleanup())

	it.each([
		['en', 'This invite link is not valid'],
		['de', 'Ungültiger Einladungslink'],
	])('answers in %s', async (language, error) => {
		const res = await request(app)
			.get('/auth/invite?token=unknown')
			.set('Cookie', `board-language=${language}`)
		expect(res.status).toBe(400)
		expect(res.body.error).toBe(error)
	})
})
