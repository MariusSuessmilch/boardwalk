/**
 * API keys for machines (server/api-keys.ts, server/api-key-auth.ts, server/api-key-routes.ts): format, storage,
 * scopes, live account check, where a key is accepted, routes, logs, rate limit.
 * The app is composed like server/sync.ts: request id, key-in-URL guard, origin check, /auth, /api/v1.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express, { type Express } from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({ lines: [] as string[], equalCalls: { n: 0 } }))

// Capture every log line the server writes (the real logger prints through pino-pretty outside production)
vi.mock('../../server/logger.js', async () => {
	const pino = (await import('pino')).default
	return {
		logger: pino(
			{ level: 'debug' },
			{
				write: (line: string) => {
					hoisted.lines.push(line)
				},
			},
		),
	}
})

// Count calls of the constant-time comparison (the real function still runs)
vi.mock('node:crypto', async (original) => {
	const real = await original<typeof import('node:crypto')>()
	return {
		...real,
		timingSafeEqual: (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
			hoisted.equalCalls.n++
			return real.timingSafeEqual(a, b)
		},
	}
})

const SECRET = 't'.repeat(64)
const KEY_FORMAT = /^bw_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/

let TMP: string
let app: Express
let auth: typeof import('../../server/auth.js')
let keyAuth: typeof import('../../server/api-key-auth.js')

function cookie(email: string): string {
	const user = auth.getUser(email)!
	return `session=${encodeURIComponent(auth.createSessionToken(email, user.role, user.name))}`
}

function resetUsers() {
	writeFileSync(
		join(TMP, 'users.json'),
		JSON.stringify({ users: {}, serverSecret: '' }, null, 2),
		'utf-8',
	)
	rmSync(join(TMP, 'api-keys.json'), { force: true })
}

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'api-keys-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = SECRET
	auth = await import('../../server/auth.js')
	keyAuth = await import('../../server/api-key-auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	const { createApiRouter } = await import('../../server/api-key-routes.js')
	const { requestIdMiddleware } = await import('../../server/request-id.js')
	const { rejectForeignOriginWrites } = await import('../../server/origin.js')

	app = express()
	app.use(express.json())
	app.use(requestIdMiddleware)
	app.use(keyAuth.rejectKeyInUrl)
	app.use(rejectForeignOriginWrites)
	app.use('/auth', authRouter)
	app.use('/api/v1', createApiRouter())
})

afterAll(() => rmSync(TMP, { recursive: true, force: true }))

beforeEach(() => {
	resetUsers()
	hoisted.lines.length = 0
	keyAuth.resetKeyFailureLimit()
	auth.createUser('tina@example.com', 'Tina', 'trainer', '001')
	auth.createUser('fred@example.com', 'Fred', 'freelancer', '001')
	auth.createUser('paul@example.com', 'Paul', 'teilnehmer', '001')
})

afterEach(() => vi.useRealTimers())

/** Create a key through the route as trainer Tina; returns the response body. */
async function mint(
	body: Record<string, unknown> = {},
	who = 'tina@example.com',
): Promise<{ key: string; id: string; scopes: string[] }> {
	const res = await request(app)
		.post('/api/v1/keys')
		.set('Cookie', cookie(who))
		.send({ name: 'agent', scopes: ['read'], ...body })
	expect(res.status, JSON.stringify(res.body)).toBe(201)
	return res.body
}

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })
/** Flip the last character of the secret part */
const tampered = (key: string) => key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A')

describe('create and list', () => {
	it('creates a key in the documented format, shown once, stored only as a hash', async () => {
		const res = await request(app)
			.post('/api/v1/keys')
			.set('Cookie', cookie('tina@example.com'))
			.send({ name: 'My agent', scopes: ['read', 'content:write'] })
		expect(res.status).toBe(201)
		expect(res.headers['cache-control']).toMatch(/no-store/)
		expect(res.body.key).toMatch(KEY_FORMAT)
		expect(res.body.key.split('_')[1]).toBe(res.body.id)
		expect(res.body).toMatchObject({ name: 'My agent', scopes: ['read', 'content:write'] })

		const file = readFileSync(join(TMP, 'api-keys.json'), 'utf-8')
		expect(file).not.toContain(res.body.key)
		expect(file).not.toContain(res.body.key.slice(12))
		const stored = JSON.parse(file).keys[res.body.id]
		expect(stored.sha256).toBe(createHash('sha256').update(res.body.key).digest('hex'))
		expect(stored).toMatchObject({
			id: res.body.id,
			name: 'My agent',
			user: 'tina@example.com',
			scopes: ['read', 'content:write'],
			lastUsedAt: null,
		})
		// default lifetime: 90 days
		const days = (Date.parse(stored.expiresAt) - Date.parse(stored.createdAt)) / 86_400_000
		expect(days).toBeCloseTo(90, 1)
	})

	it('lists keys without secret or hash', async () => {
		const { key, id } = await mint({ name: 'lister' })
		const res = await request(app).get('/api/v1/keys').set('Cookie', cookie('tina@example.com'))
		expect(res.status).toBe(200)
		expect(res.headers['cache-control']).toMatch(/no-store/)
		expect(res.body.keys).toHaveLength(1)
		expect(Object.keys(res.body.keys[0]).sort()).toEqual(
			[
				'createdAt',
				'expiresAt',
				'id',
				'lastUsedAt',
				'mine',
				'name',
				'ownerName',
				'scopes',
				'status',
			].sort(),
		)
		expect(res.body.keys[0]).toMatchObject({ id, name: 'lister', status: 'active', mine: true })
		const text = JSON.stringify(res.body)
		expect(text).not.toContain(key)
		expect(text).not.toContain(key.slice(12))
		expect(text).not.toContain('sha256')
		expect(text).not.toContain('tina@example.com')
	})

	it('only trainers create, list and revoke; unauthenticated gets 401', async () => {
		const body = { name: 'x', scopes: ['read'] }
		expect((await request(app).post('/api/v1/keys').send(body)).status).toBe(401)
		for (const who of ['fred@example.com', 'paul@example.com']) {
			expect(
				(await request(app).post('/api/v1/keys').set('Cookie', cookie(who)).send(body)).status,
			).toBe(403)
			expect((await request(app).get('/api/v1/keys').set('Cookie', cookie(who))).status).toBe(403)
			expect(
				(await request(app).delete('/api/v1/keys/abcdef01').set('Cookie', cookie(who))).status,
			).toBe(403)
		}
		expect((await request(app).get('/api/v1/keys')).status).toBe(401)
	})

	it('validates name, scopes and days', async () => {
		const post = (body: Record<string, unknown>) =>
			request(app).post('/api/v1/keys').set('Cookie', cookie('tina@example.com')).send(body)
		const bad: Record<string, unknown>[] = [
			{ scopes: ['read'] },
			{ name: '', scopes: ['read'] },
			{ name: 'a'.repeat(41), scopes: ['read'] },
			{ name: 'line\nbreak', scopes: ['read'] },
			{ name: 'x' },
			{ name: 'x', scopes: [] },
			{ name: 'x', scopes: ['admin'] },
			{ name: 'x', scopes: ['users:write'] },
			{ name: 'x', scopes: 'read' },
			{ name: 'x', scopes: ['read'], days: null },
			{ name: 'x', scopes: ['read'], days: 0 },
			{ name: 'x', scopes: ['read'], days: 366 },
			{ name: 'x', scopes: ['read'], days: 1.5 },
			{ name: 'x', scopes: ['read'], days: '30' },
		]
		for (const body of bad) {
			const res = await post(body)
			expect(res.status, JSON.stringify(body)).toBe(400)
			expect(res.body.error).toEqual(expect.any(String))
		}
		expect(existsSync(join(TMP, 'api-keys.json'))).toBe(false)
		expect((await post({ name: 'x', scopes: ['read'], days: 365 })).status).toBe(201)
		expect((await post({ name: 'x', scopes: ['read', 'read'], days: 1 })).body.scopes).toEqual([
			'read',
		])
	})

	it('allows at most 20 live keys per account', async () => {
		for (let i = 0; i < 20; i++) await mint({ name: `k${i}` })
		const res = await request(app)
			.post('/api/v1/keys')
			.set('Cookie', cookie('tina@example.com'))
			.send({ name: 'one too many', scopes: ['read'] })
		expect(res.status).toBe(409)
		// another trainer has an own allowance
		auth.createUser('tom@example.com', 'Tom', 'trainer', '001')
		expect((await mint({ name: 'tom' }, 'tom@example.com')).id).toBeTruthy()
		// revoking frees a place
		const list = await request(app).get('/api/v1/keys').set('Cookie', cookie('tina@example.com'))
		const first = list.body.keys.find((k: { name: string }) => k.name === 'k0')
		await request(app).delete(`/api/v1/keys/${first.id}`).set('Cookie', cookie('tina@example.com'))
		expect((await mint({ name: 'again' })).id).toBeTruthy()
	})
})

describe('using a key', () => {
	it('whoami answers name, role and scopes, without the email', async () => {
		const { key } = await mint({ scopes: ['read', 'results:read'] })
		const res = await request(app).get('/api/v1/whoami').set(bearer(key))
		expect(res.status).toBe(200)
		expect(res.body).toEqual({ user: 'Tina', role: 'trainer', scopes: ['read', 'results:read'] })
	})

	it('whoami for a trainer session lists all scopes, freelancers and participants are refused', async () => {
		const ok = await request(app).get('/api/v1/whoami').set('Cookie', cookie('tina@example.com'))
		expect(ok.status).toBe(200)
		expect(ok.body).toEqual({
			user: 'Tina',
			role: 'trainer',
			scopes: ['read', 'content:write', 'boards:write', 'results:read'],
		})
		for (const who of ['fred@example.com', 'paul@example.com']) {
			expect((await request(app).get('/api/v1/whoami').set('Cookie', cookie(who))).status).toBe(403)
		}
		expect((await request(app).get('/api/v1/whoami')).status).toBe(401)
	})

	it('GET /api/v1/courses needs scope read and returns the course list without any content', async () => {
		const { key } = await mint({ scopes: ['read'] })
		const res = await request(app).get('/api/v1/courses').set(bearer(key))
		expect(res.status).toBe(200)
		expect(res.body.courses.length).toBeGreaterThan(0)
		for (const c of res.body.courses) {
			expect(Object.keys(c).sort()).toEqual([
				'archived',
				'current',
				'guide',
				'id',
				'manifestUrl',
				'name',
				'order',
				'source',
				'versions',
			])
		}
		const session = await request(app)
			.get('/api/v1/courses')
			.set('Cookie', cookie('tina@example.com'))
		expect(session.status).toBe(200)
		expect(
			(await request(app).get('/api/v1/courses').set('Cookie', cookie('fred@example.com'))).status,
		).toBe(403)
	})

	it('a wrong scope gives 403', async () => {
		const { key } = await mint({ scopes: ['results:read', 'content:write'] })
		const res = await request(app).get('/api/v1/courses').set(bearer(key))
		expect(res.status).toBe(403)
		expect(res.body.error).toEqual(expect.any(String))
	})

	it('unknown, malformed and tampered keys give 401 with the same answer', async () => {
		const { key, id } = await mint()
		const secret = key.slice(12)
		const candidates = [
			`bw_${'0'.repeat(8)}_${secret}`,
			tampered(key),
			`${key}x`,
			`bw_${id}_`,
			'bw_',
			'bw_zzzzzzzz_short',
		]
		const answers = new Set<string>()
		for (const k of candidates) {
			const res = await request(app).get('/api/v1/whoami').set(bearer(k))
			expect(res.status, k).toBe(401)
			answers.add(JSON.stringify(res.body))
		}
		expect(answers.size).toBe(1)
	})

	it('compares the hash with the constant-time function', async () => {
		const { key } = await mint()
		hoisted.equalCalls.n = 0
		await request(app)
			.get('/api/v1/whoami')
			.set(bearer(tampered(key)))
		expect(hoisted.equalCalls.n).toBeGreaterThan(0)
	})

	it('an expired key gives 401', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const { key } = await mint({ days: 2 })
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(200)
		vi.setSystemTime(Date.now() + 3 * 86_400_000)
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(401)
	})

	it('a revoked key gives 401 on the next request and disappears from the list', async () => {
		const { key, id } = await mint()
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(200)
		const del = await request(app)
			.delete(`/api/v1/keys/${id}`)
			.set('Cookie', cookie('tina@example.com'))
		expect(del.status).toBe(200)
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(401)
		const list = await request(app).get('/api/v1/keys').set('Cookie', cookie('tina@example.com'))
		expect(list.body.keys).toEqual([])
		expect(
			(await request(app).delete(`/api/v1/keys/${id}`).set('Cookie', cookie('tina@example.com')))
				.status,
		).toBe(404)
	})

	it('a deleted creating account voids its keys at once; they stay listed as void and can be removed', async () => {
		const { key, id } = await mint()
		auth.removeUser('tina@example.com')
		auth.createUser('tom@example.com', 'Tom', 'trainer', '001')
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(401)
		const list = await request(app).get('/api/v1/keys').set('Cookie', cookie('tom@example.com'))
		expect(list.body.keys).toHaveLength(1)
		expect(list.body.keys[0]).toMatchObject({ id, status: 'void', mine: false })
		const del = await request(app)
			.delete(`/api/v1/keys/${id}`)
			.set('Cookie', cookie('tom@example.com'))
		expect(del.status).toBe(200)
		const after = await request(app).get('/api/v1/keys').set('Cookie', cookie('tom@example.com'))
		expect(after.body.keys).toEqual([])
	})

	it('a demoted creating account voids its keys at once', async () => {
		const { key, id } = await mint()
		auth.createUser('tom@example.com', 'Tom', 'trainer', '001')
		auth.setRole('tina@example.com', 'freelancer')
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(401)
		const list = await request(app).get('/api/v1/keys').set('Cookie', cookie('tom@example.com'))
		expect(list.body.keys.find((k: { id: string }) => k.id === id).status).toBe('void')
		// promoted again: the key works again (the record was never touched)
		auth.setRole('tina@example.com', 'trainer')
		expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(200)
	})

	it('writes lastUsedAt at most once a minute per key', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const { key, id } = await mint()
		const used = () => JSON.parse(readFileSync(join(TMP, 'api-keys.json'), 'utf-8')).keys[id]
		expect(used().lastUsedAt).toBeNull()
		await request(app).get('/api/v1/whoami').set(bearer(key))
		const first = used().lastUsedAt
		expect(first).toEqual(expect.any(String))
		vi.setSystemTime(Date.now() + 30_000)
		await request(app).get('/api/v1/whoami').set(bearer(key))
		expect(used().lastUsedAt).toBe(first)
		vi.setSystemTime(Date.now() + 40_000)
		await request(app).get('/api/v1/whoami').set(bearer(key))
		expect(used().lastUsedAt).not.toBe(first)
	})
})

describe('where a key is accepted', () => {
	it('a key in the URL is rejected with 400 and appears in no log line', async () => {
		const { key } = await mint()
		const secret = key.slice(12)
		const urls = [
			`/api/v1/whoami?access_key=${key}`,
			`/api/v1/whoami?x=1&k=${encodeURIComponent(key)}`,
			`/api/v1/keys/${key}`,
			`/auth/me?t=${key}`,
		]
		hoisted.lines.length = 0
		for (const url of urls) {
			const res = await request(app).get(url).set(bearer(key))
			expect(res.status, url).toBe(400)
			expect(JSON.stringify(res.body)).not.toContain(secret)
		}
		const del = await request(app)
			.delete(`/api/v1/keys/${key}`)
			.set('Cookie', cookie('tina@example.com'))
		expect(del.status).toBe(400)
		expect(hoisted.lines.length).toBeGreaterThan(0)
		for (const line of hoisted.lines) {
			expect(line).not.toContain(secret)
			expect(line).not.toContain(key)
		}
	})

	it('a cookie carrying a key is no credential', async () => {
		const { key } = await mint()
		for (const c of [`session=${key}`, `bw=${key}`, `apikey=${encodeURIComponent(key)}`]) {
			expect((await request(app).get('/api/v1/whoami').set('Cookie', c)).status, c).toBe(401)
		}
	})

	it('a key gives 401 on every route without requireScope, user management and key routes included', async () => {
		const { key } = await mint({
			scopes: ['read', 'content:write', 'boards:write', 'results:read'],
		})
		const h = bearer(key)
		const results = await Promise.all([
			request(app).get('/auth/me').set(h),
			request(app).get('/auth/check').set(h),
			request(app).get('/auth/ws-token').set(h),
			request(app).get('/auth/users').set(h),
			request(app)
				.post('/auth/users')
				.set(h)
				.send({ email: 'x@example.com', name: 'X', role: 'trainer' }),
			request(app).patch('/auth/users/paul@example.com').set(h).send({ role: 'trainer' }),
			request(app).delete('/auth/users/paul@example.com').set(h),
			request(app).post('/auth/users/paul@example.com/invite').set(h),
			request(app).get('/api/v1/keys').set(h),
			request(app)
				.post('/api/v1/keys')
				.set(h)
				.send({ name: 'x', scopes: ['read'] }),
			request(app).delete('/api/v1/keys/abcdef01').set(h),
		])
		for (const res of results) expect(res.status).toBe(401)
		expect(auth.getUser('paul@example.com')!.role).toBe('teilnehmer')
		const status = await request(app).get('/auth/status').set(h)
		expect(status.body).toEqual({ authenticated: false })
	})

	it('the board WebSocket refuses a key', async () => {
		const { key } = await mint()
		const { authorizeBoardAccess, BoardAccessDenied } = await import('../../server/board/auth.js')
		expect(() => authorizeBoardAccess(key, 'sample/kurs')).toThrow()
		try {
			authorizeBoardAccess(key, 'sample/kurs')
			expect.unreachable()
		} catch (err) {
			expect(err).toBeInstanceOf(BoardAccessDenied)
			expect((err as { reason: string }).reason).toBe('invalid-token')
		}
	})
})

describe('origin check on the key routes', () => {
	it('a foreign origin cannot create or revoke', async () => {
		const own = await mint()
		const evil = { Origin: 'https://evil.example' }
		const create = await request(app)
			.post('/api/v1/keys')
			.set('Cookie', cookie('tina@example.com'))
			.set(evil)
			.send({ name: 'x', scopes: ['read'] })
		expect(create.status).toBe(403)
		const del = await request(app)
			.delete(`/api/v1/keys/${own.id}`)
			.set('Cookie', cookie('tina@example.com'))
			.set(evil)
		expect(del.status).toBe(403)
		const list = await request(app).get('/api/v1/keys').set('Cookie', cookie('tina@example.com'))
		expect(list.body.keys).toHaveLength(1)
	})

	it('the router enforces the origin check on its own, without the global middleware', async () => {
		const { createApiRouter } = await import('../../server/api-key-routes.js')
		const solo = express()
		solo.use(express.json())
		solo.use('/api/v1', createApiRouter())
		const res = await request(solo)
			.post('/api/v1/keys')
			.set('Cookie', cookie('tina@example.com'))
			.set('Origin', 'https://evil.example')
			.send({ name: 'x', scopes: ['read'] })
		expect(res.status).toBe(403)
	})
})

describe('failed attempts', () => {
	it('are logged with a reason and without the key', async () => {
		const { key, id } = await mint()
		const secret = key.slice(12)
		const wrong = tampered(key)
		const unknown = `bw_${'1'.repeat(8)}_${secret}`
		await request(app).get('/api/v1/whoami').set(bearer(wrong))
		await request(app).get('/api/v1/whoami').set(bearer(unknown))
		await request(app).delete(`/api/v1/keys/${id}`).set('Cookie', cookie('tina@example.com'))
		await request(app).get('/api/v1/whoami').set(bearer(key))
		const text = hoisted.lines.join('')
		for (const reason of ['wrong-secret', 'unknown-id', 'revoked']) expect(text).toContain(reason)
		expect(text).not.toContain(secret)
		expect(text).not.toContain(wrong)
		expect(text).not.toContain(unknown)
		expect(text).not.toMatch(/authorization/i)
	})

	it('logs expired and account failures by reason', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const a = await mint({ days: 1 })
		const b = await mint({ name: 'b' })
		vi.setSystemTime(Date.now() + 2 * 86_400_000)
		await request(app).get('/api/v1/whoami').set(bearer(a.key))
		auth.setRole('tina@example.com', 'freelancer')
		await request(app).get('/api/v1/whoami').set(bearer(b.key))
		auth.removeUser('tina@example.com')
		await request(app).get('/api/v1/whoami').set(bearer(b.key))
		const text = hoisted.lines.join('')
		for (const reason of ['expired', 'account-not-trainer', 'account-gone']) {
			expect(text).toContain(reason)
		}
	})

	it('are rate limited per IP, other addresses are not affected', async () => {
		const { key } = await mint()
		const from = (ip: string, k: string) =>
			request(app).get('/api/v1/whoami').set('X-Real-IP', ip).set(bearer(k))
		const garbage = `bw_${'2'.repeat(8)}_${'A'.repeat(43)}`
		for (let i = 0; i < keyAuth.KEY_FAILURE_MAX; i++) {
			expect((await from('10.0.0.1', garbage)).status).toBe(401)
		}
		const blocked = await from('10.0.0.1', garbage)
		expect(blocked.status).toBe(429)
		expect(blocked.headers['retry-after']).toBeDefined()
		// even a valid key from the blocked address waits
		expect((await from('10.0.0.1', key)).status).toBe(429)
		expect((await from('10.0.0.2', key)).status).toBe(200)
	})

	it('successful requests do not count', async () => {
		const { key } = await mint()
		for (let i = 0; i < keyAuth.KEY_FAILURE_MAX + 5; i++) {
			expect((await request(app).get('/api/v1/whoami').set(bearer(key))).status).toBe(200)
		}
	})
})

describe('log redaction helper', () => {
	it('loggablePath hides a key anywhere in the path', async () => {
		const { loggablePath } = await import('../../server/request-id.js')
		const k = 'bw_0123abcd_' + 'Q'.repeat(43)
		expect(loggablePath(`/api/v1/keys/${k}`)).not.toContain('Q'.repeat(10))
		expect(loggablePath(`/api/v1/whoami?access_key=${k}`)).toBe('/api/v1/whoami')
		expect(loggablePath(`/x/${encodeURIComponent(k)}/y`)).not.toContain('Q'.repeat(10))
	})
})
