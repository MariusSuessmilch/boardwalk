/**
 * What a publish costs a real server process (F4, F5): disk blocks per publish and resident memory during it.
 *
 * Three publishes of a course with a 50 MB large file and a 20 byte change in one slide each. The server runs as a child
 * process (port 3573), so its memory is its own; the disk is measured in blocks of distinct inodes, not in apparent
 * size (a hard link costs nothing).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diskBytes } from './upload-measure.js'
import { sampleFiles } from './upload-harness.js'

const ROOT = resolve(import.meta.dirname, '../..')
const PORT = 3573
const BASE = `http://127.0.0.1:${PORT}`
const MB = 1024 * 1024
const BIG = 50 * 1000 * 1000
const COURSE = 'cost'

let dir = ''
let server: ChildProcess
let key = ''

const env = () => ({ ...process.env, AUTH_DATA_DIR: dir, AUTH_SECRET: 'c'.repeat(64) })
const cli = (script: string, args: string[]) => {
	const run = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], {
		cwd: ROOT,
		env: env(),
		encoding: 'utf8',
	})
	if (run.status !== 0) throw new Error(`${script} ${args[0]} failed: ${run.stderr}`)
	return run.stdout
}

/** Resident set size of the server process in bytes. */
const rss = () => {
	const out = spawnSync('ps', ['-o', 'rss=', '-p', String(server.pid)], { encoding: 'utf8' })
	return Number(out.stdout.trim()) * 1024
}

const call = (method: string, path: string, body?: BodyInit, type = 'application/json') =>
	fetch(`${BASE}/api/v1/courses${path}`, {
		method,
		headers: { Authorization: `Bearer ${key}`, 'Content-Type': type },
		body,
		// @ts-expect-error Node's fetch needs this to send a stream body
		duplex: 'half',
	})

beforeAll(async () => {
	dir = mkdtempSync(join(tmpdir(), 'cost-'))
	cli('server/cli.ts', ['seed', '--email', 'tina@example.com', '--name', 'Tina'])
	const out = cli('server/cli.ts', [
		'key',
		'create',
		'--email',
		'tina@example.com',
		'--name',
		'cost',
		'--scopes',
		'read,content:write',
	])
	key = /bw_[0-9a-f]{8}_[A-Za-z0-9_-]{43}/.exec(out)![0]
	server = spawn(process.execPath, ['--import', 'tsx', 'server/sync.ts'], {
		cwd: ROOT,
		env: { ...env(), SYNC_PORT: String(PORT) },
		stdio: 'ignore',
	})
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch(`${BASE}/board/time`)).ok) return
		} catch {
			/* not up yet */
		}
		await new Promise((r) => setTimeout(r, 200))
	}
	throw new Error('the server did not start')
}, 60_000)

afterAll(() => {
	server?.kill('SIGKILL')
	if (dir) rmSync(dir, { recursive: true, force: true })
})

describe('publishing a course with a 50 MB file', () => {
	it('costs far less than a copy of the file on disk and under 150 MB of resident memory', async () => {
		expect((await call('POST', '', JSON.stringify({ id: COURSE, name: 'Cost' }))).status).toBe(201)
		const files = sampleFiles(COURSE)
		const bigPath = 'interaktiv/features-10-large-file-1/dummy.wasm'
		const big = Buffer.alloc(BIG)
		big.set([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
		const manifest = files.find((f) => f.path === 'manifest.json')!
		manifest.bytes = Buffer.from(
			manifest.bytes.toString('utf8').replace('"bytes":8', `"bytes":${BIG}`),
		)
		for (const f of files) {
			const body = f.path === bigPath ? big : f.bytes
			const res = await call(
				'PUT',
				`/${COURSE}/draft/files/${f.path}`,
				body,
				'application/octet-stream',
			)
			expect(res.status, `${f.path}: ${await res.clone().text()}`).toBe(200)
		}
		const slide = files.find((f) => f.path.startsWith('slides/'))!

		const data = () => diskBytes(dir)
		const publishOnce = async (i: number) => {
			if (i > 0) {
				// 20 bytes more in one slide
				const more = Buffer.from(
					`${slide.bytes.toString('utf8')}<p>change ${String(i).padStart(6, '0')}</p>`,
				)
				expect(more.length - slide.bytes.length).toBe(20)
				const put = await call(
					'PUT',
					`/${COURSE}/draft/files/${slide.path}`,
					more,
					'application/octet-stream',
				)
				expect(put.status).toBe(200)
			}
			const draft = await (await call('GET', `/${COURSE}/draft`)).json()
			let peak = 0
			const timer = setInterval(() => (peak = Math.max(peak, rss())), 25)
			const res = await call(
				'POST',
				`/${COURSE}/publish`,
				JSON.stringify({ draftRevision: draft.revision }),
			)
			clearInterval(timer)
			peak = Math.max(peak, rss())
			expect(res.status, await res.clone().text()).toBe(200)
			return peak
		}

		const rows: string[] = []
		let worstGrowth = 0
		let worstMemory = 0
		const idle = rss()
		for (let i = 0; i < 3; i++) {
			const before = data()
			const peak = await publishOnce(i)
			const growth = data() - before
			worstGrowth = Math.max(worstGrowth, growth)
			worstMemory = Math.max(worstMemory, peak - idle)
			rows.push(
				`publish ${i + 1}: disk +${(growth / 1024).toFixed(0)} KiB, resident peak ${(peak / MB).toFixed(0)} MB (idle ${(idle / MB).toFixed(0)} MB)`,
			)
		}
		console.log(`MEASURED\n${rows.join('\n')}`)
		expect(worstGrowth).toBeLessThan(5 * MB) // a copy of the 50 MB file would be ten times that
		expect(worstMemory).toBeLessThan(150 * MB)
	}, 180_000)
})
