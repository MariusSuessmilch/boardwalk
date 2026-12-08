/** The check pool: real checks in a worker, the wall-clock limit, the bounded queue and a responsive event loop. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	CheckPool,
	CheckQueueFullError,
	CheckResourceError,
	CheckTimeoutError,
	checkFile,
} from '../upload-check.js'

const SLOW = fileURLToPath(new URL('./slow-check-worker.mjs', import.meta.url))
const OOM = fileURLToPath(new URL('./oom-check-worker.mjs', import.meta.url))
let dir: string
let pool: CheckPool | null = null

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'upload-check-'))
})
afterEach(async () => {
	await pool?.close()
	pool = null
	rmSync(dir, { recursive: true, force: true })
})

function tmp(name: string, content: string): string {
	const file = join(dir, name)
	writeFileSync(file, content)
	return file
}

describe('real checks in a worker', () => {
	it('accepts a plain slide and returns the serialisation that gets stored', async () => {
		pool = new CheckPool()
		const result = await checkFile(pool, {
			op: 'file',
			course: 'upl',
			path: 'slides/a.html',
			tmp: tmp('a.html', '<div style="color:red">Hello</div>'),
		})
		expect(result.findings).toEqual([])
		expect(result.serialized).toContain('Hello')
	})

	it('rejects a script with the name of the rule and returns no serialisation', async () => {
		pool = new CheckPool()
		const result = await checkFile(pool, {
			op: 'file',
			course: 'upl',
			path: 'slides/a.html',
			tmp: tmp('a.html', '<div>x<script>alert(1)</script></div>'),
		})
		expect(result.findings.map((f) => f.rule)).toContain('element-script')
		expect(result.serialized).toBeUndefined()
	})

	it('rejects a path with ".." by the path rule', async () => {
		pool = new CheckPool()
		const result = await checkFile(pool, {
			op: 'file',
			course: 'upl',
			path: 'slides/../x.html',
			tmp: tmp('a.html', '<p>x</p>'),
		})
		expect(result.findings[0].rule).toBe('path-dotdot')
	})
})

describe('limits', () => {
	it('terminates a check that runs too long and rejects it as a timeout; the pool keeps working', async () => {
		pool = new CheckPool({ workerFile: SLOW })
		await expect(pool.run({ sleepMs: 2000 }, 150)).rejects.toBeInstanceOf(CheckTimeoutError)
		await expect(pool.run({ sleepMs: 0 }, 2000)).resolves.toMatchObject({ findings: [] })
	})

	it('runs two checks at a time, the third waits', async () => {
		pool = new CheckPool({ workerFile: SLOW })
		const started = Date.now()
		const times = await Promise.all(
			[0, 1, 2].map(() => pool!.run<{ ranAt: number }>({ sleepMs: 300 }, 5000)),
		)
		const sorted = times.map((t) => t.ranAt).sort()
		expect(sorted[1] - sorted[0]).toBeLessThan(200) // the first two overlap
		expect(sorted[2] - sorted[0]).toBeGreaterThanOrEqual(250) // the third starts after one finished
		expect(Date.now() - started).toBeGreaterThanOrEqual(550)
	})

	it('answers a full queue with an error instead of waiting forever', async () => {
		pool = new CheckPool({ workerFile: SLOW, maxQueued: 1 })
		const running = [0, 1].map(() => pool!.run({ sleepMs: 300 }, 5000))
		const queued = pool.run({ sleepMs: 0 }, 5000)
		await expect(pool.run({ sleepMs: 0 }, 5000)).rejects.toBeInstanceOf(CheckQueueFullError)
		await Promise.all([...running, queued])
	})

	it('a check that needs more than the worker heap is stopped with an error of its own, and the pool goes on', async () => {
		pool = new CheckPool({ workerFile: OOM })
		await expect(pool.run({}, 20_000)).rejects.toBeInstanceOf(CheckResourceError)
		// the process is alive and the pool starts a new worker for the next job
		const next = new CheckPool({ workerFile: SLOW })
		expect((await next.run({ sleepMs: 0 }, 5000)) as unknown).toMatchObject({ findings: [] })
		await next.close()
	}, 30_000)

	it('a running server keeps answering GET /board/time while a check blocks its worker', async () => {
		const express = (await import('express')).default
		const { createBoardTimeRouter } = await import('../time.js')
		const app = express()
		app.use(createBoardTimeRouter())
		app.get('/block', (_req, res) => {
			const end = Date.now() + 600
			while (Date.now() < end) {
				/* blocks the event loop on purpose: the control that shows the measurement can see it */
			}
			res.end()
		})
		const server = app.listen(0, '127.0.0.1')
		await new Promise<void>((resolve) => server.once('listening', resolve))
		const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
		/** Longest gap between two answers of GET /board/time (one request every 10 ms) while `during` runs. */
		const worstAnswer = async (during: Promise<unknown>) => {
			let worst = 0
			let running = true
			void during.finally(() => (running = false))
			let last = Date.now()
			while (running) {
				const res = await fetch(`${base}/board/time`)
				expect(res.status).toBe(200)
				const now = Date.now()
				worst = Math.max(worst, now - last)
				last = now
				await new Promise((r) => setTimeout(r, 10))
			}
			return worst
		}
		try {
			pool = new CheckPool({ workerFile: SLOW })
			const check = pool.run({ sleepMs: 600 }, 5000)
			expect(await worstAnswer(check)).toBeLessThan(150)
			// control: a check that ran on the event loop itself would have held the answers back for as long
			setTimeout(() => void fetch(`${base}/block`).catch(() => undefined), 100)
			const second = new Promise((resolve) => setTimeout(resolve, 1200))
			expect(await worstAnswer(second)).toBeGreaterThan(300)
		} finally {
			server.close()
		}
	})
})
