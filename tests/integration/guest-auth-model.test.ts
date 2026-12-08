/**
 * Course boards under the auth model of the security review (HttpOnly session cookie, WebSocket token, origin check),
 * against the real server/sync.ts (own process, own port, AUTH_DATA_DIR and working folder in temp folders).
 *
 * Neither side tested these combinations before the merge: a guest who joined through the group link connects to the
 * board with a WebSocket token (GET /auth/ws-token), answers a quiz over the read-only course connection, uploads a
 * file, and a foreign origin is rejected for all of it, on HTTP and on the WebSocket. Further blocks: deleting a course
 * board while its guest is connected, a staff try-out answer in the template, the public trainer guide of a demo course
 * board for a guest, and the deploy transition (tokens and cookies issued by the code before the merge, a users.json
 * without the new fields).
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { writeTestContentDir } from '../course-index-fixture'
import { WebSocket } from 'ws'
import {
	setupAuth,
	TEST_SECRET,
	TEST_USERS,
	waitFor,
	type AuthFixture,
} from '../../server/board/__tests__/helpers'
import { note } from '../../src/board/core/test-helpers'
import { connectBoard, type BoardConnection } from '../../src/board/sync'

const ROOT = resolve(import.meta.dirname, '../..')

/** Test index and guides for the spawned server (the engine tree ships only the demo course). */
const content = writeTestContentDir(['primary'], ['demo'])
const PORT = 35_000 + Math.floor(Math.random() * 2000)
const BASE = `http://127.0.0.1:${PORT}`
/** Same host, other port: like the neighbour service on port 8000 of the production IP */
const FOREIGN = `http://127.0.0.1:${PORT + 1}`
const MODUL = 'demo'
const QUIZ = 'frame:lokal-quiz-n8n#1'
const PNG = Buffer.concat([
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
	Buffer.from('rest-eines-bildes'),
])

let fx: AuthFixture
let cwd: string
let proc: ChildProcess
let output = ''
let board: { id: string; stand: string }
let groupToken: string
const connections: BoardConnection[] = []

/** `ws` with a fixed Origin header, as a browser on `origin` would send it. */
function socketFrom(origin: string) {
	return class extends WebSocket {
		constructor(url: string, protocols?: string | string[]) {
			super(url, protocols, { origin })
		}
	}
}

async function json<T = Record<string, unknown>>(
	path: string,
	init: RequestInit & { origin?: string; cookie?: string } = {},
) {
	const headers = new Headers(init.headers)
	if (init.origin) headers.set('Origin', init.origin)
	if (init.cookie) headers.set('Cookie', `session=${init.cookie}`)
	if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json')
	const res = await fetch(`${BASE}${path}`, { ...init, headers })
	const text = await res.text()
	let body: unknown = null
	try {
		body = JSON.parse(text)
	} catch {
		body = text
	}
	return { status: res.status, headers: res.headers, body: body as T }
}

/** Joins the course board like the join page: POST /auth/gruppe/:token from the own origin. */
async function joinAsGuest(name: string): Promise<{ cookie: string; setCookie: string }> {
	const res = await fetch(`${BASE}/auth/gruppe/${groupToken}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: BASE },
		body: JSON.stringify({ name }),
	})
	expect(res.status).toBe(200)
	const setCookie = res.headers.get('set-cookie') ?? ''
	const match = /^session=([^;]+)/.exec(setCookie)
	expect(match).not.toBeNull()
	return { cookie: decodeURIComponent(match![1]), setCookie }
}

/** WebSocket token fetcher like src/auth.ts fetchWsToken, but with the cookie of this session (Node has no jar). */
function wsTokenFor(cookie: string, origin = BASE) {
	return async () => {
		const res = await json<{ token: string }>('/auth/ws-token', { cookie, origin })
		if (res.status === 401) return ''
		if (res.status !== 200) throw new Error(`ws-token: HTTP ${res.status}`)
		return res.body.token as string
	}
}

function connectAs(cookie: string, origin = BASE): BoardConnection {
	const connection = connectBoard({
		url: `ws://127.0.0.1:${PORT}/board-ws`,
		token: wsTokenFor(cookie, origin),
		courseId: board.id,
		modul: MODUL,
		WebSocketPolyfill: socketFrom(origin),
	})
	connections.push(connection)
	return connection
}

beforeAll(async () => {
	fx = await setupAuth()
	cwd = mkdtempSync(join(tmpdir(), 'guest-auth-'))
	proc = spawn(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, 'server/sync.ts')], {
		cwd,
		env: {
			...process.env,
			// not 'production': the server reads BOARD_CONTENT_DIR only outside production (server/board/content-dir.ts)
			NODE_ENV: 'test',
			BOARD_CONTENT_DIR: content,
			SYNC_PORT: String(PORT),
			AUTH_DATA_DIR: fx.authDir,
			// slides are frozen from public/board-content/ of the repo (server/board/inhalte.ts)
			INHALT_BASE_URL: '',
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	proc.stdout?.on('data', (d) => (output += d))
	proc.stderr?.on('data', (d) => (output += d))
	for (let i = 0; i < 150; i++) {
		if (proc.exitCode !== null) throw new Error(`sync.ts exited:\n${output.slice(-2000)}`)
		try {
			if ((await fetch(`${BASE}/auth/status`)).ok) break
		} catch {
			// not up yet
		}
		await new Promise((r) => setTimeout(r, 100))
	}
	const created = await json<{ board: { id: string; stand: string }; link: { token: string } }>(
		'/board/kurs-boards',
		{
			method: 'POST',
			origin: BASE,
			cookie: fx.tokens.trainer,
			body: JSON.stringify({ modul: MODUL, datum: '2026-11-22', trainer: 'Tina', gruppe: '7' }),
		},
	)
	expect(created.status, JSON.stringify(created.body)).toBe(201)
	board = { id: created.body.board.id, stand: created.body.board.stand }
	groupToken = created.body.link.token
}, 60_000)

afterEach(() => {
	for (const c of connections.splice(0)) c.destroy()
})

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

describe('guest over the group link', () => {
	it('gets an HttpOnly session cookie and /auth/status without e-mail', async () => {
		const { cookie, setCookie } = await joinAsGuest('Gina')
		expect(setCookie).toMatch(/HttpOnly/)
		expect(setCookie).toMatch(/SameSite=Lax/)
		const status = await json<{ authenticated: boolean; user: Record<string, unknown> }>(
			'/auth/status',
			{ cookie },
		)
		expect(status.body.authenticated).toBe(true)
		expect(status.body.user).toMatchObject({ name: 'Gina', role: 'teilnehmer', gast: true })
		expect(status.body.user.email).toBeUndefined()
		expect(status.body.user.kursBoard).toMatchObject({ id: board.id, stand: board.stand })
		// frozen slide set only with a session
		expect((await json(`/board/inhalt/${board.stand}/manifest.json`)).status).toBe(401)
		expect((await json(`/board/inhalt/${board.stand}/manifest.json`, { cookie })).status).toBe(200)
	})

	it('connects to the board with a WebSocket token: course document read-only, work document writable', async () => {
		const guest = await joinAsGuest('Gina')
		const ws = await wsTokenFor(guest.cookie)()
		expect(ws.startsWith('ws.')).toBe(true)
		// the WebSocket token is no session token on HTTP routes
		expect((await json('/auth/me', { headers: { Authorization: `Bearer ${ws}` } })).status).toBe(
			401,
		)

		const gina = connectAs(guest.cookie)
		const tina = connectAs(fx.tokens.trainer)
		await waitFor(() => gina.status.get() === 'synced' && tina.status.get() === 'synced', {
			label: 'both synced',
			timeout: 15_000,
		})
		const me = await gina.me
		expect(me).toMatchObject({ name: 'Gina', role: 'teilnehmer' })
		expect(gina.kurs.readOnly).toBe(true)

		gina.store.create(note({ id: 'shape:gast-notiz', x: 10, y: 20 }))
		await waitFor(() => tina.store.get('shape:gast-notiz') !== undefined, {
			label: 'guest note at the trainer',
			timeout: 10_000,
		})
	})

	it('answers a quiz over the read-only course connection (stateless message), counted for staff', async () => {
		const guest = await joinAsGuest('Quinn')
		const tina = connectAs(fx.tokens.trainer)
		const quinn = connectAs(guest.cookie)
		await waitFor(() => tina.status.get() === 'synced' && quinn.status.get() === 'synced', {
			label: 'both synced',
			timeout: 15_000,
		})
		const steuerung = {
			lauf: 'Gq7kP0aQ9bR_',
			hash: '0a1b2c3d4e5f',
			anzahl: 3,
			phase: 'frage',
			frage: 0,
		}
		tina.kursDoc.getMap('quiz').set(QUIZ, steuerung)
		await waitFor(
			() =>
				(tina.kursDoc.getMap('quizStand').get(QUIZ) as { lauf?: string } | undefined)?.lauf ===
				steuerung.lauf,
			{ label: 'quizStand', timeout: 10_000 },
		)
		await waitFor(() => quinn.quiz.verbunden, { label: 'quiz channel', timeout: 10_000 })
		const id = quinn.quiz.antworten({
			quiz: QUIZ,
			lauf: steuerung.lauf,
			hash: steuerung.hash,
			frage: 0,
			antwort: 2,
		})
		expect(id).not.toBeNull()
		await waitFor(() => quinn.quiz.meine(QUIZ)?.antworten[0] === 2, {
			label: 'answer confirmed',
			timeout: 10_000,
		})
		await waitFor(
			() =>
				(tina.kursDoc.getMap('quizStand').get(QUIZ) as { antworten?: number } | undefined)
					?.antworten === 1,
			{ label: 'counted for staff', timeout: 10_000 },
		)
		expect(quinn.quiz.fehler(QUIZ)).toBeNull()
	})

	it('uploads a file into the course board from the own origin, not from a foreign one', async () => {
		const guest = await joinAsGuest('Uma')
		const upload = (origin?: string) =>
			fetch(`${BASE}/board/assets?endung=png&raum=${encodeURIComponent(board.id)}`, {
				method: 'POST',
				headers: {
					// with ?endung= the server takes the kind from the extension (server/board/assets.ts)
					'Content-Type': 'application/octet-stream',
					Cookie: `session=${guest.cookie}`,
					...(origin ? { Origin: origin } : {}),
				},
				body: PNG,
			})
		const foreign = await upload(FOREIGN)
		expect(foreign.status).toBe(403)
		expect(await foreign.json()).toEqual({ error: 'Anfrage von fremder Herkunft abgelehnt' })
		const own = await upload(BASE)
		expect(own.status).toBe(201)
		const { url } = (await own.json()) as { url: string }
		expect(url).toMatch(new RegExp(`^/board/assets/${board.id}/[0-9a-f]{64}\\.png$`))
		expect(
			(await fetch(`${BASE}${url}`, { headers: { Cookie: `session=${guest.cookie}` } })).status,
		).toBe(200)
		expect((await fetch(`${BASE}${url}`)).status).toBe(401)
	})
})

describe('foreign origin', () => {
	function upgrade(origin?: string): Promise<number> {
		return new Promise((resolveStatus, reject) => {
			const ws = new WebSocket(`ws://127.0.0.1:${PORT}/board-ws`, origin ? { origin } : {})
			ws.on('open', () => {
				ws.close()
				resolveStatus(101)
			})
			ws.on('unexpected-response', (_req, res) => {
				resolveStatus(res.statusCode ?? 0)
				ws.terminate()
			})
			ws.on('error', reject)
		})
	}

	it('HTTP: join, WebSocket token and writes of a guest are rejected with 403; no CORS headers', async () => {
		const join = await json(`/auth/gruppe/${groupToken}`, {
			method: 'POST',
			origin: FOREIGN,
			body: JSON.stringify({ name: 'Eve' }),
		})
		expect(join.status).toBe(403)
		expect(join.headers.get('set-cookie')).toBeNull()
		const guest = await joinAsGuest('Gina')
		const token = await json('/auth/ws-token', { cookie: guest.cookie, origin: FOREIGN })
		expect(token.status).toBe(403)
		expect(JSON.stringify(token.body)).not.toMatch(/"token"/)
		for (const res of [join, token, await json('/auth/status', { origin: FOREIGN })]) {
			expect(res.headers.get('access-control-allow-origin')).toBeNull()
			expect(res.headers.get('access-control-allow-credentials')).toBeNull()
		}
	})

	it('WebSocket: upgrade from a foreign origin is rejected before any login, a guest board never syncs', async () => {
		expect(await upgrade(FOREIGN)).toBe(403)
		expect(await upgrade('null')).toBe(403)
		expect(await upgrade(BASE)).toBe(101)
		const guest = await joinAsGuest('Gina')
		const evil = connectBoard({
			url: `ws://127.0.0.1:${PORT}/board-ws`,
			token: async () => await wsTokenFor(guest.cookie)() /* own-origin token, foreign socket */,
			courseId: board.id,
			modul: MODUL,
			WebSocketPolyfill: socketFrom(FOREIGN),
		})
		connections.push(evil)
		await new Promise((r) => setTimeout(r, 1500))
		expect(evil.status.get()).not.toBe('synced')
	})

	it('the rejection log line names the route without the group token', async () => {
		await json(`/auth/gruppe/${groupToken}`, {
			method: 'POST',
			origin: FOREIGN,
			body: JSON.stringify({ name: 'Eve' }),
		})
		await waitFor(() => output.includes('/auth/gruppe/:token'), { label: 'log line' })
		expect(output).not.toContain(groupToken)
	})
})

/** Session token in the format before the merge: `email:role:name:expiry`, without sessionVersion. */
function tokenBeforeMerge(email: string, role: string, name: string): string {
	const raw = [email, role, name].map(encodeURIComponent).join(':') + `:${Date.now() + 86_400_000}`
	const payload = Buffer.from(raw, 'utf-8').toString('base64url')
	return `${payload}.${createHmac('sha256', TEST_SECRET).update(payload).digest('base64url')}`
}

describe('deploy transition (sessions and links from before the merge)', () => {
	it('users.json without the new fields: every invite link gets 14 days from the first start, sessionVersion stays absent', () => {
		const users = JSON.parse(readFileSync(join(fx.authDir, 'users.json'), 'utf-8')).users as Record<
			string,
			{ inviteExpiresAt?: string; sessionVersion?: number }
		>
		const now = Date.now()
		for (const u of Object.values(TEST_USERS)) {
			const expires = Date.parse(users[u.email].inviteExpiresAt ?? '')
			expect(expires - now, u.email).toBeGreaterThan(13.9 * 86_400_000)
			expect(expires - now, u.email).toBeLessThanOrEqual(14 * 86_400_000)
			expect(users[u.email].sessionVersion, u.email).toBeUndefined()
		}
	})

	it('a staff cookie from before the merge (old token format, readable by scripts) keeps working and becomes HttpOnly', async () => {
		const old = tokenBeforeMerge(TEST_USERS.trainer.email, 'trainer', TEST_USERS.trainer.name)
		const res = await fetch(`${BASE}/auth/status`, { headers: { Cookie: `session=${old}` } })
		const body = (await res.json()) as { authenticated: boolean; user: { role: string } }
		expect(body.authenticated).toBe(true)
		expect(body.user.role).toBe('trainer')
		// renewed into the new format with the full lifetime (sliding session, review fix 1), HttpOnly
		const setCookie = res.headers.get('set-cookie') ?? ''
		const renewed = decodeURIComponent(/^session=([^;]+)/.exec(setCookie)![1])
		expect(renewed).not.toBe(old)
		expect(Buffer.from(renewed.split('.')[0], 'base64url').toString().split(':')).toHaveLength(5)
		expect(setCookie).toMatch(/HttpOnly/)
		expect((await json('/auth/status', { cookie: renewed })).body.authenticated).toBe(true)
		expect((await json('/auth/ws-token', { cookie: old, origin: BASE })).status).toBe(200)
		expect((await json(`/board/inhalt/${board.stand}/manifest.json`, { cookie: old })).status).toBe(
			200,
		)
		// an open tab of the old client connects with the session token itself
		const tab = connectBoard({
			url: `ws://127.0.0.1:${PORT}/board-ws`,
			token: old,
			courseId: board.id,
			modul: MODUL,
			WebSocketPolyfill: socketFrom(BASE),
		})
		connections.push(tab)
		await waitFor(() => tab.status.get() === 'synced', { label: 'old tab synced', timeout: 15_000 })
	})

	it('a guest cookie from before the merge keeps working and becomes HttpOnly', async () => {
		const email = `gast/${board.id}/1/${randomBytes(8).toString('hex')}`
		const old = tokenBeforeMerge(email, 'teilnehmer', 'Greta')
		const res = await fetch(`${BASE}/auth/status`, { headers: { Cookie: `session=${old}` } })
		const body = (await res.json()) as { authenticated: boolean; user: Record<string, unknown> }
		expect(body.authenticated).toBe(true)
		expect(body.user).toMatchObject({ name: 'Greta', gast: true })
		expect(res.headers.get('set-cookie') ?? '').toMatch(/HttpOnly/)
		const greta = connectAs(old)
		await waitFor(() => greta.status.get() === 'synced', { label: 'guest synced', timeout: 15_000 })
	})
})

/** Creates a course board as the trainer (from the own origin) and returns id, name, slide set and group token. */
async function createBoard(modul: string, gruppe: string) {
	const res = await json<{
		board: { id: string; name: string; stand: string }
		link: { token: string }
	}>('/board/kurs-boards', {
		method: 'POST',
		origin: BASE,
		cookie: fx.tokens.trainer,
		body: JSON.stringify({ modul, datum: '2026-11-22', trainer: 'Tina', gruppe }),
	})
	expect(res.status, JSON.stringify(res.body)).toBe(201)
	return { ...res.body.board, token: res.body.link.token }
}

async function joinBoard(token: string, name: string): Promise<string> {
	const res = await fetch(`${BASE}/auth/gruppe/${token}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: BASE },
		body: JSON.stringify({ name }),
	})
	expect(res.status).toBe(200)
	return decodeURIComponent(/^session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')![1])
}

function connectTo(cookie: string, courseId: string, modul: string): BoardConnection {
	const connection = connectBoard({
		url: `ws://127.0.0.1:${PORT}/board-ws`,
		token: wsTokenFor(cookie),
		courseId,
		modul,
		WebSocketPolyfill: socketFrom(BASE),
	})
	connections.push(connection)
	return connection
}

describe('deleting a course board under the auth model of the review', () => {
	it('the guest is out at once: connection closed, no token, no slides, no status', async () => {
		const k = await createBoard(MODUL, 'del')
		const cookie = await joinBoard(k.token, 'Dora')
		const dora = connectTo(cookie, k.id, MODUL)
		await waitFor(() => dora.status.get() === 'synced', { label: 'guest synced', timeout: 15_000 })
		expect((await json(`/board/inhalt/${k.stand}/manifest.json`, { cookie })).status).toBe(200)

		const del = (origin: string) =>
			json(`/board/kurs-boards/${encodeURIComponent(k.id)}`, {
				method: 'DELETE',
				origin,
				cookie: fx.tokens.trainer,
				body: JSON.stringify({ name: k.name }),
			})
		expect((await del(FOREIGN)).status).toBe(403)
		expect((await del(BASE)).status).toBe(200)

		await waitFor(() => dora.status.get() !== 'synced', { label: 'guest dropped', timeout: 10_000 })
		expect((await json('/auth/status', { cookie })).body).toEqual({ authenticated: false })
		expect((await json('/auth/ws-token', { cookie, origin: BASE })).status).toBe(401)
		expect((await json('/auth/check', { cookie })).status).toBe(401)
		expect((await json(`/board/inhalt/${k.stand}/manifest.json`, { cookie })).status).toBe(401)
		// a session token kept in an old tab does not bring the board back either
		const again = connectBoard({
			url: `ws://127.0.0.1:${PORT}/board-ws`,
			token: cookie,
			courseId: k.id,
			modul: MODUL,
			WebSocketPolyfill: socketFrom(BASE),
		})
		connections.push(again)
		await waitFor(() => again.status.get() === 'denied', { label: 'denied', timeout: 10_000 })
		expect(again.status.get()).toBe('denied')
	})
})

describe('quiz try-out in the template with the WebSocket token', () => {
	it('a trainer answers in the template; the server counts it as a try-out', async () => {
		const tina = connectBoard({
			url: `ws://127.0.0.1:${PORT}/board-ws`,
			token: wsTokenFor(fx.tokens.trainer),
			courseId: 'vorlage',
			modul: MODUL,
			WebSocketPolyfill: socketFrom(BASE),
		})
		connections.push(tina)
		await waitFor(() => tina.status.get() === 'synced', {
			label: 'template synced',
			timeout: 15_000,
		})
		const steuerung = {
			lauf: 'Vt7kP0aQ9bR_',
			hash: '0a1b2c3d4e5f',
			anzahl: 3,
			phase: 'frage',
			frage: 0,
		}
		tina.kursDoc.getMap('quiz').set(QUIZ, steuerung)
		await waitFor(() => tina.quiz.verbunden, { label: 'quiz channel', timeout: 10_000 })
		await waitFor(
			() =>
				(tina.kursDoc.getMap('quizStand').get(QUIZ) as { lauf?: string } | undefined)?.lauf ===
				steuerung.lauf,
			{ label: 'quizStand', timeout: 10_000 },
		)
		expect(
			tina.quiz.antworten({
				quiz: QUIZ,
				lauf: steuerung.lauf,
				hash: steuerung.hash,
				frage: 0,
				antwort: 1,
			}),
		).not.toBeNull()
		await waitFor(
			() =>
				(tina.kursDoc.getMap('quizStand').get(QUIZ) as { antworten?: number } | undefined)
					?.antworten === 1,
			{ label: 'try-out answer counted', timeout: 10_000 },
		)
		expect(tina.quiz.fehler(QUIZ)).toBeNull()
	})
})

describe('public trainer guide of a demo course board', () => {
	it('loads for a guest from the frozen slide set, not without a session', async () => {
		const k = await createBoard('demo', 'guide')
		const cookie = await joinBoard(k.token, 'Gabi')
		const manifest = await json<{ leitfaden?: { oeffentlich: boolean; url: string } }>(
			`/board/inhalt/${k.stand}/manifest.json`,
			{ cookie },
		)
		expect(manifest.status).toBe(200)
		expect(manifest.body.leitfaden).toEqual({
			oeffentlich: true,
			url: `/board/inhalt/${k.stand}/leitfaden-oeffentlich.json`,
		})
		const guide = await json<{ folien?: unknown }>(manifest.body.leitfaden!.url, { cookie })
		expect(guide.status).toBe(200)
		expect(Object.keys(guide.body).length).toBeGreaterThan(0)
		expect((await json(manifest.body.leitfaden!.url)).status).toBe(401)
		// the staff route of the guide stays closed for the guest, and the demo has no staff-only guide
		expect((await json('/board/leitfaden/demo', { cookie })).status).toBe(403)
	})
})

describe('malformed session cookie on the real server (review fix 3)', () => {
	const BAD = ['%E0%A4%A', '%', '%zz']
	it.each(BAD)(
		'session=%s: no session on every route, never 500; the WebSocket still connects',
		async (bad) => {
			const headers = { Cookie: `x=1; session=${bad}`, Origin: BASE }
			const call = async (method: string, path: string) =>
				(await fetch(`${BASE}${path}`, { method, headers })).status
			expect(await call('GET', '/auth/status')).toBe(200)
			for (const [method, path] of [
				['GET', '/auth/check'],
				['GET', '/auth/ws-token'],
				['GET', `/board/inhalt/${board.stand}/manifest.json`],
				['GET', '/board/kurs-boards'],
				['GET', '/board/leitfaden/primary'],
				['POST', '/board/rooms/k1/reset'],
				['POST', '/board/assets?endung=png'],
			] as const) {
				expect(await call(method, path), `${method} ${path}`).toBe(401)
			}
			const upgraded = await new Promise<number>((done, fail) => {
				const ws = new WebSocket(`ws://127.0.0.1:${PORT}/board-ws`, {
					origin: BASE,
					headers: { Cookie: `session=${bad}` },
				})
				ws.on('open', () => {
					ws.close()
					done(101)
				})
				ws.on('unexpected-response', (_req, res) => {
					done(res.statusCode ?? 0)
					ws.terminate()
				})
				ws.on('error', fail)
			})
			expect(upgraded).toBe(101)
			expect(output).not.toMatch(/URIError/)
		},
	)
})
