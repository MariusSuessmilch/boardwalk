/** `npm start`: the sync server serves the built app and the slides itself (server/web.ts), by the rules of nginx.conf. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import express from 'express'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'web-router-'))
const put = (path: string, text: string) => {
	mkdirSync(dirname(join(dir, path)), { recursive: true })
	writeFileSync(join(dir, path), text)
}
let app: express.Express
let cookie = ''
let seenIp = ''

beforeAll(async () => {
	process.env.AUTH_DATA_DIR = join(dir, 'server', 'data')
	// a folder with a dot in its path, as in node_modules/.cache
	put('.cache/web/index.html', '<!doctype html><title>App</title>')
	put('.cache/web/assets/index-abc.js', 'export {}')
	put('public/fonts-ofl/font.woff2', 'font')
	put('public/board-content/demo/manifest.json', '{}')
	put('public/board-content/demo/interaktiv/x.html', '<script>1</script>')
	put('public/board-content/demo/videos/film.mp4', '0123456789')
	const { createWebRouter, ownClientIp } = await import('../../server/web.js')
	const auth = await import('../../server/auth.js')
	const { user } = auth.createUser('anna@example.com', 'Anna', 'trainer')
	cookie = `session=${encodeURIComponent(auth.createSessionToken(user.email, user.role, user.name))}`
	app = express()
	app.use(ownClientIp)
	app.get('/auth/ip', (req, res) => {
		seenIp = String(req.headers['x-real-ip'])
		res.end()
	})
	app.use(createWebRouter({ webDir: join(dir, '.cache/web'), publicDir: join(dir, 'public') }))
})
afterAll(() => {
	delete process.env.AUTH_DATA_DIR
	rmSync(dir, { recursive: true, force: true })
})

describe('web router', () => {
	it.each(['/', '/g/abcdef', '/leitfaden', '/neu/druck/k-1/day1'])(
		'%s is the app',
		async (path) => {
			const res = await request(app).get(path)
			expect(res.status).toBe(200)
			expect(res.text).toContain('<title>App</title>')
			expect(res.headers['cache-control']).toContain('no-store')
		},
	)
	it.each(['/guide', '/guide/'])('%s leads to the picture guide', async (path) => {
		const res = await request(app).get(path)
		expect(res.status).toBe(302)
		expect(res.headers['location']).toBe('/guide/index.html')
	})
	it('keeps the token of a group link out of follow-up requests', async () => {
		expect((await request(app).get('/g/abcdef')).headers['referrer-policy']).toBe('no-referrer')
	})
	it('serves the slides only with a session', async () => {
		const path = '/board-content/demo/manifest.json'
		expect((await request(app).get(path)).status).toBe(401)
		const res = await request(app).get(path).set('Cookie', cookie)
		expect(res.status).toBe(200)
		expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
	})
	it('sends a page of a course as plain text and a video in parts', async () => {
		const page = await request(app)
			.get('/board-content/demo/interaktiv/x.html')
			.set('Cookie', cookie)
		expect(page.headers['content-type']).toBe('text/plain; charset=utf-8')
		const part = await request(app)
			.get('/board-content/demo/videos/film.mp4')
			.set('Cookie', cookie)
			.set('Range', 'bytes=2-4')
		expect(part.status).toBe(206)
		expect(part.headers['content-type']).toBe('video/mp4')
	})
	it('answers 404 for a missing slide file, a missing script and unknown server routes', async () => {
		const missing = await request(app).get('/board-content/demo/nope.png').set('Cookie', cookie)
		expect(missing.status).toBe(404)
		expect((await request(app).get('/assets/nope.js')).status).toBe(404)
		expect((await request(app).get('/api/v1/nope')).status).toBe(404)
	})
	it('never hands out the accounts', async () => {
		for (const path of ['/server/data/users.json', '/%2e%2e/server/data/users.json']) {
			expect((await request(app).get(path)).text).not.toContain('anna@example.com')
		}
	})
	it('ignores an address the browser claims for itself', async () => {
		await request(app).get('/auth/ip').set('X-Real-IP', '203.0.113.9')
		expect(seenIp).toMatch(/127\.0\.0\.1|::1/)
		await request(app).get('/auth/ip').set('CF-Connecting-IP', '203.0.113.7')
		expect(seenIp).toBe('203.0.113.7')
	})
})
