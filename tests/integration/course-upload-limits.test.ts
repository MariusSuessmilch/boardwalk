/** Limits of one key's uploads: bytes counted while the file streams in, and at most four uploads at a time (F14). */
import { existsSync, readdirSync } from 'node:fs'
import { request as httpRequest, type ClientRequest } from 'node:http'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer, putFile, startHarness, type Harness } from './upload-harness.js'

let h: Harness
let key: string
let n = 0
let C = ''

beforeAll(async () => {
	h = await startHarness()
	key = await h.key()
})
afterAll(async () => {
	const { setCheckPool } = await import('../../server/board/upload-check.js')
	await setCheckPool(null)
	await h.close()
})
beforeEach(async () => {
	const { resetUploadLimits } = await import('../../server/board/course-upload-routes.js')
	resetUploadLimits()
	C = `ul${++n}`
	expect(
		(await request(h.url).post('/api/v1/courses').set(bearer(key)).send({ id: C, name: 'Limits' }))
			.status,
	).toBe(201)
})

describe('bytes per key', () => {
	it('are counted while the file streams in: the upload that crosses the window is stopped, nothing is stored', async () => {
		const { uploadLimits } = await import('../../server/board/course-upload-routes.js')
		uploadLimits.bytesPerWindow = 100_000
		expect((await putFile(h, key, C, 'docs/small.txt', 'x'.repeat(60_000))).status).toBe(200)
		const res = await putFile(h, key, C, 'docs/over.txt', 'x'.repeat(300_000))
		expect(res.status).toBe(429)
		expect(res.body.rule).toBe('rate-limit-bytes')
		expect(res.headers['retry-after']).toBe('600')
		expect(existsSync(join(h.dir, 'drafts', C, 'docs', 'over.txt'))).toBe(false)
		const tmp = join(h.dir, 'drafts', C, '.state', 'tmp')
		expect(existsSync(tmp) ? readdirSync(tmp) : []).toEqual([])
		// the window stays used up, a small file is refused too
		expect((await putFile(h, key, C, 'docs/after.txt', 'x'.repeat(50_000))).status).toBe(429)
	})
})

describe('parallel uploads per key', () => {
	it('four may run at once; the fifth is answered 429 and a later one passes when one has ended', async () => {
		const server = h.app.listen(0, '127.0.0.1')
		await new Promise<void>((resolve) => server.once('listening', resolve))
		const port = (server.address() as import('node:net').AddressInfo).port
		const open: ClientRequest[] = []
		const hold = (name: string) =>
			new Promise<void>((resolve) => {
				const req = httpRequest({
					port,
					host: '127.0.0.1',
					method: 'PUT',
					path: `/api/v1/courses/${C}/draft/files/docs/${name}.txt`,
					headers: {
						Authorization: `Bearer ${key}`,
						'Content-Length': '100000',
						'Content-Type': 'application/octet-stream',
					},
				})
				req.on('error', () => undefined)
				req.write('x'.repeat(1000))
				open.push(req)
				setTimeout(resolve, 150)
			})
		try {
			for (let i = 0; i < 4; i++) await hold(`slow${i}`)
			const fifth = await putFile(h, key, C, 'docs/fifth.txt', 'x')
			expect(fifth.status).toBe(429)
			expect(fifth.body.rule).toBe('too-many-uploads')
			expect(fifth.headers['retry-after']).toBeDefined()
			// another key is not held back by this one
			const other = await h.key()
			expect((await putFile(h, other, C, 'docs/other-key.txt', 'x')).status).toBe(200)
			open.pop()!.destroy()
			await new Promise((r) => setTimeout(r, 300))
			expect((await putFile(h, key, C, 'docs/sixth.txt', 'x')).status).toBe(200)
		} finally {
			for (const req of open) req.destroy()
			server.close()
			await new Promise((r) => setTimeout(r, 200))
		}
	})
})
