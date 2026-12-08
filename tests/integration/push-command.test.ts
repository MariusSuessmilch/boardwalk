/** The push command (scripts/push.ts) against the API: create, upload only what differs, publish, rollback. */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { push } from '../../scripts/push.js'
import { bearer, startHarness, type Harness } from './upload-harness.js'

let h: Harness
let key: string
let work: string
let n = 0
const BUILT = fileURLToPath(new URL('../content/built/', import.meta.url))

beforeAll(async () => {
	h = await startHarness()
	key = await h.key()
	work = mkdtempSync(join(tmpdir(), 'push-'))
})
afterAll(async () => {
	const { setCheckPool } = await import('../../server/board/upload-check.js')
	await setCheckPool(null)
	rmSync(work, { recursive: true, force: true })
	await h.close()
})

/** A working tree like a course repository: `public/board-content/sample` and the guide. */
function tree(): string {
	const cwd = mkdtempSync(join(work, 'tree-'))
	cpSync(
		join(BUILT, 'public', 'board-content', 'sample'),
		join(cwd, 'public', 'board-content', 'sample'),
		{ recursive: true },
	)
	mkdirSync(join(cwd, 'server', 'board-content', 'sample'), { recursive: true })
	cpSync(
		join(BUILT, 'server', 'board-content', 'sample', 'leitfaden.json'),
		join(cwd, 'server', 'board-content', 'sample', 'leitfaden.json'),
	)
	return cwd
}

const run = async (cwd: string, id: string, extra: Partial<Parameters<typeof push>[0]> = {}) => {
	const lines: string[] = []
	const code = await push(
		{
			course: id,
			server: h.url,
			dir: join('public', 'board-content', 'sample'),
			activate: false,
			rollback: false,
			key,
			cwd,
			...extra,
		},
		(l) => lines.push(l),
	)
	return { code, out: lines.join('\n') }
}
const course = async (id: string) =>
	(await request(h.url).get('/api/v1/courses').set(bearer(key))).body.courses.find(
		(c: { id: string }) => c.id === id,
	)

describe('push', () => {
	it('creates the course under a new id, uploads everything, publishes and prints version and preview', async () => {
		const cwd = tree()
		const id = `pushed${++n}`
		const { code, out } = await run(cwd, id, { name: 'Pushed course' })
		expect(code, out).toBe(0)
		expect(out).toContain('Created the course')
		expect(out).toMatch(new RegExp(`Version: ${id}@[0-9a-f]{12}`))
		expect(out).toContain(`Preview: ${h.url}/board/inhalt/${id}@`)
		expect(out).toContain('Not current yet')
		expect(out).not.toContain(key)
		const c = await course(id)
		expect(c).toMatchObject({ name: 'Pushed course', current: null })
		expect(c.versions).toHaveLength(1)
	})

	it('a second push uploads nothing and gives the same version; --activate makes it current', async () => {
		const cwd = tree()
		const id = `pushed${++n}`
		await run(cwd, id)
		const again = await run(cwd, id, { activate: true })
		expect(again.code, again.out).toBe(0)
		expect(again.out).toContain('0 file(s) uploaded')
		expect(again.out).toContain('now current')
		const c = await course(id)
		expect(c.versions).toHaveLength(1)
		expect(c.current).toBe(c.versions[0].stand)
	})

	it('uploads only the changed file, deletes what is gone from the folder, and rolls back', async () => {
		const cwd = tree()
		const id = `pushed${++n}`
		const dir = join(cwd, 'public', 'board-content', 'sample')
		expect((await run(cwd, id, { activate: true })).code).toBe(0)
		const first = (await course(id)).current as string

		const slideFile = join(dir, 'slides', 'basics-01-welcome.html')
		writeFileSync(slideFile, readFileSync(slideFile, 'utf8') + '<p>changed</p>')
		const changed = await run(cwd, id, { activate: true })
		expect(changed.code, changed.out).toBe(0)
		expect(changed.out).toContain('1 file(s) uploaded')
		const second = (await course(id)).current as string
		expect(second).not.toBe(first)

		rmSync(join(dir, 'import-bericht.json'))
		expect((await run(cwd, id)).out).toContain('1 deleted')

		const rolled = await run(cwd, id, { rollback: true })
		expect(rolled.code, rolled.out).toBe(0)
		expect((await course(id)).current).toBe(first)
		expect((await run(cwd, id, { rollback: true })).out).toContain('no version before')
	})

	it('a finding prints file, line, rule and detail, exits with 1 and publishes nothing', async () => {
		const cwd = tree()
		const id = `pushed${++n}`
		const dir = join(cwd, 'public', 'board-content', 'sample')
		const slideFile = join(dir, 'slides', 'basics-01-welcome.html')
		writeFileSync(slideFile, readFileSync(slideFile, 'utf8') + '\n<script>alert(1)</script>')
		const { code, out } = await run(cwd, id)
		expect(code).toBe(1)
		expect(out).toContain('slides/basics-01-welcome.html')
		expect(out).toContain('element-script')
		expect((await course(id)).versions).toEqual([])
	})

	it('refuses an unknown folder and a server that has uploads off', async () => {
		expect((await run(tree(), `pushed${++n}`, { dir: 'nowhere' })).out).toContain(
			'build the course first',
		)
		process.env.BOARD_UPLOADS = 'off'
		try {
			expect((await run(tree(), `pushed${++n}`)).out).toContain('BOARD_UPLOADS=off')
		} finally {
			delete process.env.BOARD_UPLOADS
		}
	})

	it('refuses plain http to a server that is not on this machine, before any request is sent', async () => {
		for (const server of [
			'http://board.example.org',
			'http://192.0.2.7:3002',
			'http://localhost.evil.example',
		]) {
			const res = await run(tree(), `pushed${++n}`, { server })
			expect(res.code, server).not.toBe(0)
			expect(res.out, server).toContain('https')
		}
		// this machine over http is fine (the test server is on 127.0.0.1); https anywhere is not refused for its scheme
		expect((await run(tree(), `pushed${++n}`)).code).toBe(0)
		for (const server of ['http://localhost:9', 'http://[::1]:9']) {
			// allowed: it fails later, on the connection, not on the scheme
			expect((await run(tree(), `pushed${++n}`, { server })).out).not.toContain('https')
		}
	})

	it('refuses a course id or a manifest "modul" that is not a plain id (it ends up in paths and addresses)', async () => {
		const bad = await run(tree(), 'Bad/Id')
		expect(bad.code).not.toBe(0)
		expect(bad.out).toContain('course id')
		const cwd = tree()
		const manifest = join(cwd, 'public', 'board-content', 'sample', 'manifest.json')
		const json = JSON.parse(readFileSync(manifest, 'utf8'))
		json.modul = '../../etc'
		writeFileSync(manifest, JSON.stringify(json))
		const res = await run(cwd, `pushed${++n}`)
		expect(res.code).not.toBe(0)
		expect(res.out).toContain('"modul"')
		expect(res.out).not.toContain('Created the course')
	})

	it('as a command: without BOARDWALK_API_KEY it stops with 2 and a hint, and never accepts the key as an argument', () => {
		const tsx = fileURLToPath(new URL('../../node_modules/.bin/tsx', import.meta.url))
		const script = fileURLToPath(new URL('../../scripts/push.ts', import.meta.url))
		const env = { ...process.env }
		delete env.BOARDWALK_API_KEY
		const noKey = spawnSync(tsx, [script, '--course', 'x', '--server', h.url], {
			env,
			encoding: 'utf8',
		})
		expect(noKey.status).toBe(2)
		expect(noKey.stderr).toContain('BOARDWALK_API_KEY')
		const asArgument = spawnSync(
			tsx,
			[script, '--course', 'x', '--server', h.url, '--key', 'bw_secret'],
			{ env, encoding: 'utf8' },
		)
		expect(asArgument.status).toBe(2)
		expect(asArgument.stderr).toContain('Unknown argument')
		expect(asArgument.stdout + asArgument.stderr).not.toContain('bw_secret')
	})
})
