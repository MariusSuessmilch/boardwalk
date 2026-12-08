/** A registry that does not load is never overwritten, and a version folder is never lost or adopted (F6). */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
	bearer,
	putFile,
	sampleFiles,
	startHarness,
	uploadFiles,
	type Harness,
} from './upload-harness.js'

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
	C = `reg${++n}`
	rmSync(join(h.dir, 'courses.json'), { force: true })
	await h.restart()
})

const api = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string) =>
	request(h.url)[method](`/api/v1/courses${url}`).set(bearer(key))
const publish = async () =>
	api('post', `/${C}/publish`).send({
		draftRevision: (await api('get', `/${C}/draft`)).body.revision,
	})

describe('a courses.json that does not load', () => {
	it('refuses every writing route with 503 naming the file, writes nothing, and the next start still has the file', async () => {
		expect((await api('post', '').send({ id: C, name: 'First' })).status).toBe(201)
		const file = join(h.dir, 'courses.json')
		const damaged = readFileSync(file, 'utf8').slice(0, 40) // cut off in the middle
		writeFileSync(file, damaged)
		await h.restart()

		const attempts = [
			await api('post', '').send({ id: 'other', name: 'Other' }),
			await api('patch', `/${C}`).send({ name: 'x' }),
			await putFile(h, key, C, 'docs/a.txt', 'x'),
			await api('delete', `/${C}/draft/files/docs/a.txt`),
			await api('post', `/${C}/publish`).send({ draftRevision: 0 }),
			await api('put', `/${C}/current`).send({ stand: null }),
		]
		for (const res of attempts) {
			expect(res.status, JSON.stringify(res.body)).toBe(503)
			expect(res.body.rule).toBe('registry-broken')
			expect(res.body.detail).toContain('courses.json')
		}
		expect(readFileSync(file, 'utf8')).toBe(damaged)
		expect(readdirSync(h.dir).filter((f) => f.includes('courses.json'))).toEqual(['courses.json'])
		// reads still answer: the uploaded course is simply not listed
		const list = await api('get', '')
		expect(list.status).toBe(200)
		expect(list.body.courses.map((c: { id: string }) => c.id)).not.toContain(C)
		// restoring the file brings the course back and writes work again
		writeFileSync(file, JSON.stringify({ version: 1, courses: [] }))
		await h.restart()
		expect((await api('post', '').send({ id: 'other', name: 'Other' })).status).toBe(201)
	})
})

describe('the marker of a version', () => {
	async function published() {
		expect((await api('post', '').send({ id: C, name: 'Uploaded' })).status).toBe(201)
		expect(JSON.stringify(await uploadFiles(h, key, C, sampleFiles(C)))).toBe('[]')
		const res = await publish()
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		return res.body.stand as string
	}

	it('lists the course, the stand and the hash of every file', async () => {
		const stand = await published()
		const marker = JSON.parse(readFileSync(join(h.dir, 'inhalte', stand, '.version.json'), 'utf8'))
		expect(marker).toMatchObject({ course: C, stand })
		expect(Object.keys(marker.files)).toContain('manifest.json')
		expect(Object.values(marker.files).every((v) => /^[0-9a-f]{64}$/.test(v as string))).toBe(true)
		// and it is not a file the board can fetch
		const got = await request(h.url)
			.get(`/board/inhalt/${stand}/.version.json`)
			.set('Cookie', h.cookie('paul@example.com'))
		expect(got.status).toBe(404)
	})

	it('a folder with the marker is never deleted, whatever the registry says', async () => {
		const stand = await published()
		rmSync(join(h.dir, 'courses.json'))
		await h.restart()
		const { entferneStandWennUnbenutzt } = await import('../../server/board/inhalte.js')
		expect(await entferneStandWennUnbenutzt(stand, () => false)).toBe(false)
		expect(existsSync(join(h.dir, 'inhalte', stand, 'manifest.json'))).toBe(true)
		// a folder without the marker, unknown to the registry, still goes (the existing rule for frozen sets)
		const plain = 'plain@0123456789ab'
		mkdirSync(join(h.dir, 'inhalte', plain), { recursive: true })
		expect(await entferneStandWennUnbenutzt(plain, () => false)).toBe(true)
	})

	it('a publish never adopts a folder it did not write', async () => {
		expect((await api('post', '').send({ id: C, name: 'Uploaded' })).status).toBe(201)
		const files = sampleFiles(C)
		expect(JSON.stringify(await uploadFiles(h, key, C, files))).toBe('[]')
		const first = await publish()
		expect(first.status).toBe(200)
		const stand = first.body.stand as string
		// another draft revision with the same files gives the same id: the folder is the one this course wrote
		expect((await publish()).status).toBe(200)
		// now the marker disappears (or the folder was put there by hand): the same publish must fail
		rmSync(join(h.dir, 'inhalte', stand, '.version.json'))
		const again = await publish()
		expect(again.status).toBe(422)
		expect(again.body.rule).toBe('version-build-failed')
		// a marker of another course does not match either
		writeFileSync(
			join(h.dir, 'inhalte', stand, '.version.json'),
			JSON.stringify({ course: 'someone-else', stand, publishedAt: 'x', files: {} }),
		)
		expect((await publish()).status).toBe(422)
	})
})
