/**
 * Herkunftsprüfung (M4): Zustandsändernde Anfragen und das Board-WebSocket von fremder Herkunft (z. B. dem
 * Nachbardienst auf Port 8000 derselben IP) lehnt der Server ab; Anfragen ohne Origin und von der eigenen Herkunft
 * gehen durch. Erst die reine Prüfung (server/origin.ts), dann die Verdrahtung am echten server/sync.ts (eigener
 * Prozess, eigener Port, AUTH_DATA_DIR im Temp-Ordner).
 */

import { spawn, type ChildProcess } from 'node:child_process'
import http, { type IncomingMessage } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { writeTestContentDir } from '../course-index-fixture'
import { WebSocket } from 'ws'
import { setupAuth, TEST_USERS, type AuthFixture } from '../../server/board/__tests__/helpers'

const ROOT = resolve(import.meta.dirname, '../..')

/** Test index and guides for the spawned server (the engine tree ships only the demo course). */
const content = writeTestContentDir([])
const PORT = 33_000 + Math.floor(Math.random() * 2000)
const BASE = `http://127.0.0.1:${PORT}`
const FREMD = `http://127.0.0.1:${PORT + 1}` // gleicher Host, anderer Port: wie die Übungsfirma auf :8000
const KONFIGURIERT = 'https://kurs.example'

describe('isForeignOrigin', () => {
	let isForeignOrigin: typeof import('../../server/origin.js').isForeignOrigin
	const savedBase = process.env.BASE_URL

	beforeAll(async () => {
		isForeignOrigin = (await import('../../server/origin.js')).isForeignOrigin
	})
	afterEach(() => {
		if (savedBase === undefined) delete process.env.BASE_URL
		else process.env.BASE_URL = savedBase
	})

	const req = (headers: Record<string, string>, encrypted = false) =>
		({ headers, socket: { encrypted } }) as unknown as IncomingMessage

	it('ohne Origin nie fremd (curl, Server-zu-Server, Node-Clients)', () => {
		expect(isForeignOrigin(req({ host: '203.0.113.7' }))).toBe(false)
		expect(isForeignOrigin(req({}))).toBe(false)
	})

	it('eigene Herkunft = Schema + Host-Header, Standardport egal', () => {
		expect(isForeignOrigin(req({ host: '203.0.113.7', origin: 'http://203.0.113.7' }))).toBe(false)
		expect(isForeignOrigin(req({ host: '203.0.113.7:80', origin: 'http://203.0.113.7' }))).toBe(
			false,
		)
		// Vite-Dev: Proxy ohne changeOrigin, Host und Origin tragen den Vite-Port
		expect(isForeignOrigin(req({ host: 'localhost:5180', origin: 'http://localhost:5180' }))).toBe(
			false,
		)
	})

	it('anderer Port, anderes Schema, anderer Host, opake Herkunft: fremd', () => {
		const host = { host: '203.0.113.7' }
		for (const origin of [
			'http://203.0.113.7:8000',
			'https://203.0.113.7',
			'http://evil.example',
			'null',
			'kaputt',
		]) {
			expect(isForeignOrigin(req({ ...host, origin })), origin).toBe(true)
		}
		// ohne Host-Header gibt es keine eigene Herkunft zum Vergleich
		expect(isForeignOrigin(req({ origin: 'http://203.0.113.7' }))).toBe(true)
	})

	it('HTTPS am Socket oder per X-Forwarded-Proto vom Proxy', () => {
		const origin = 'https://kurs.example'
		expect(isForeignOrigin(req({ host: 'kurs.example', origin }, true))).toBe(false)
		expect(
			isForeignOrigin(req({ host: 'kurs.example', origin, 'x-forwarded-proto': 'https' })),
		).toBe(false)
		expect(isForeignOrigin(req({ host: 'kurs.example', origin }))).toBe(true)
		expect(
			isForeignOrigin(
				req({ host: 'kurs.example', origin: 'http://kurs.example', 'x-forwarded-proto': 'https' }),
			),
		).toBe(true)
	})

	it('BASE_URL zählt als eigene Herkunft, wenn gesetzt', () => {
		delete process.env.BASE_URL
		expect(isForeignOrigin(req({ host: 'sync:3002', origin: KONFIGURIERT }))).toBe(true)
		process.env.BASE_URL = `${KONFIGURIERT}/`
		expect(isForeignOrigin(req({ host: 'sync:3002', origin: KONFIGURIERT }))).toBe(false)
		expect(isForeignOrigin(req({ host: 'sync:3002', origin: 'https://kurs.example:8443' }))).toBe(
			true,
		)
		process.env.BASE_URL = 'kein url'
		expect(isForeignOrigin(req({ host: 'sync:3002', origin: KONFIGURIERT }))).toBe(true)
	})
})

describe('Vite-Dev-Proxy (vite.config.ts)', () => {
	it('reicht den Host-Header durch, sonst lehnt die Prüfung die eigene Seite ab', async () => {
		const { default: config } = await import('../../vite.config')
		const proxy = config.server?.proxy ?? {}
		expect(Object.keys(proxy).length).toBeGreaterThan(0)
		for (const [path, entry] of Object.entries(proxy)) {
			// Die Kurzform als String setzt in Vite changeOrigin: true (Host = Sync-Port, Origin = Vite-Port)
			expect(typeof entry, path).toBe('object')
			expect((entry as { changeOrigin?: boolean }).changeOrigin, path).not.toBe(true)
		}
	})
})

describe('sync.ts', () => {
	let fx: AuthFixture
	let cwd: string
	let proc: ChildProcess
	let output = ''

	beforeAll(async () => {
		fx = await setupAuth()
		cwd = mkdtempSync(join(tmpdir(), 'herkunft-'))
		proc = spawn(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, 'server/sync.ts')], {
			cwd,
			env: {
				...process.env,
				// not 'production': the server reads BOARD_CONTENT_DIR only outside production (server/board/content-dir.ts)
				NODE_ENV: 'test',
				BOARD_CONTENT_DIR: content,
				SYNC_PORT: String(PORT),
				BACKUP_ENABLED: 'false',
				AUTH_DATA_DIR: fx.authDir,
				BASE_URL: KONFIGURIERT,
			},
			stdio: ['ignore', 'pipe', 'pipe'],
		})
		proc.stdout?.on('data', (d) => (output += d))
		proc.stderr?.on('data', (d) => (output += d))
		for (let i = 0; i < 150; i++) {
			if (proc.exitCode !== null) throw new Error(`sync.ts beendet:\n${output.slice(-2000)}`)
			try {
				if ((await fetch(`${BASE}/auth/status`)).ok) return
			} catch {
				// noch nicht oben
			}
			await new Promise((r) => setTimeout(r, 100))
		}
		throw new Error(`sync.ts nicht erreichbar:\n${output.slice(-2000)}`)
	}, 30_000)

	afterAll(async () => {
		if (proc && proc.exitCode === null) {
			proc.kill('SIGTERM')
			for (let i = 0; i < 50 && proc.exitCode === null; i++)
				await new Promise((r) => setTimeout(r, 100))
			if (proc.exitCode === null) proc.kill('SIGKILL')
		}
		rmSync(cwd, { recursive: true, force: true })
		rmSync(content, { recursive: true, force: true })
		fx?.cleanup()
	})

	async function call(method: string, path: string, origin?: string, body?: unknown) {
		const headers: Record<string, string> = { Authorization: `Bearer ${fx.tokens.trainer}` }
		if (origin) headers.Origin = origin
		if (body) headers['Content-Type'] = 'application/json'
		return fetch(`${BASE}${path}`, {
			method,
			headers,
			body: body ? JSON.stringify(body) : undefined,
		})
	}

	const user = encodeURIComponent('niemand@example.com')
	const WRITES: [method: string, path: string, body?: unknown][] = [
		['POST', '/board/rooms/reset-all'],
		['POST', '/board/rooms/k1/reset'],
		['POST', '/auth/users', { email: 'neu@example.com', name: 'Neu', role: 'teilnehmer' }],
		['PATCH', `/auth/users/${user}`, { courseId: 'k9' }],
		['DELETE', `/auth/users/${user}`],
		['POST', `/auth/users/${user}/invite`],
	]

	it.each(WRITES)('%s %s: fremde Herkunft → 403, Route läuft nicht', async (method, path, body) => {
		for (const origin of [FREMD, 'null', `https://127.0.0.1:${PORT}`]) {
			const res = await call(method, path, origin, body)
			expect(res.status, origin).toBe(403)
			expect(await res.json()).toEqual({ error: 'Anfrage von fremder Herkunft abgelehnt' })
		}
	})

	it('eigene, konfigurierte und fehlende Herkunft gehen durch', async () => {
		for (const origin of [BASE, KONFIGURIERT, undefined]) {
			expect((await call('POST', '/board/rooms/reset-all', origin)).status, origin).toBe(200)
			expect((await call('DELETE', `/auth/users/${user}`, origin)).status, origin).toBe(404)
		}
		const neu = await call('POST', '/auth/users', BASE, {
			email: 'neu@example.com',
			name: 'Neu',
			role: 'teilnehmer',
		})
		expect(neu.status).toBe(201)
	})

	it('GET, HEAD und OPTIONS bleiben unberührt (auch der Einladungslink)', async () => {
		expect((await call('GET', '/auth/users', FREMD)).status).toBe(200)
		expect((await call('HEAD', '/auth/status', FREMD)).status).toBe(200)
		expect((await call('OPTIONS', '/board/rooms/reset-all', FREMD)).status).not.toBe(403)
		// node:http statt fetch: fetch setzt selbst Sec-Fetch-Mode (cors), das wäre keine Navigation mehr
		const invite = await new Promise<IncomingMessage>((resolve, reject) => {
			const token = encodeURIComponent(`invite-${TEST_USERS.teilnehmer.name}`)
			http
				.get(
					`${BASE}/auth/invite?token=${token}`,
					{
						headers: { Origin: FREMD, 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' },
					},
					(res) => {
						res.resume()
						resolve(res)
					},
				)
				.on('error', reject)
		})
		// Testnutzer ohne Ablaufdatum bekommen beim Start von sync.ts die volle Frist (M3)
		expect(invite.statusCode).toBe(302)
		expect(invite.headers['set-cookie']?.[0]).toMatch(/^session=.*HttpOnly/)
	})

	it('GET /auth/ws-token gibt fremder Herkunft kein Token; CORS erlaubt kein Lesen mit Cookie', async () => {
		const res = await call('GET', '/auth/ws-token', FREMD)
		expect(res.status).toBe(403)
		expect(await res.text()).not.toMatch(/"token"/)
		const own = await call('GET', '/auth/ws-token', BASE)
		expect(own.status).toBe(200)
		expect(own.headers.get('access-control-allow-credentials')).toBeNull()
		expect((await call('GET', '/auth/ws-token')).status).toBe(200)
	})

	function upgrade(origin?: string): Promise<number> {
		return new Promise((resolve, reject) => {
			const ws = new WebSocket(`ws://127.0.0.1:${PORT}/board-ws`, origin ? { origin } : {})
			ws.on('open', () => {
				ws.close()
				resolve(101)
			})
			ws.on('unexpected-response', (_req, res) => {
				resolve(res.statusCode ?? 0)
				ws.terminate()
			})
			ws.on('error', reject)
		})
	}

	it('WebSocket-Upgrade /board-ws: fremde Herkunft → 403, eigene und fehlende → verbunden', async () => {
		expect(await upgrade(FREMD)).toBe(403)
		expect(await upgrade('null')).toBe(403)
		expect(await upgrade(BASE)).toBe(101)
		expect(await upgrade(KONFIGURIERT)).toBe(101)
		expect(await upgrade()).toBe(101)
	})
})
