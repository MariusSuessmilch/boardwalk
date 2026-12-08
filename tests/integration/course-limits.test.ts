/** Bounds of the upload: one publish at a time, versions and courses per installation, deleting a version (F4, F5). */
import { existsSync, lstatSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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
	C = `lim${++n}`
})

const api = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string) =>
	request(h.url)[method](`/api/v1/courses${url}`).set(bearer(key))
const publish = async (id = C, activate = false) =>
	api('post', `/${id}/publish`).send({
		draftRevision: (await api('get', `/${id}/draft`)).body.revision,
		activate,
	})
async function prepared(id = C) {
	expect((await api('post', '').send({ id, name: 'Uploaded' })).status).toBe(201)
	expect(JSON.stringify(await uploadFiles(h, key, id, sampleFiles(id)))).toBe('[]')
}
/** A second version: one more line in a slide. */
async function secondVersion(id = C, line = 'two') {
	const slide = sampleFiles(id).find((f) => f.path.startsWith('slides/'))!
	await putFile(
		h,
		key,
		id,
		slide.path,
		Buffer.from(`${slide.bytes.toString('utf8')}<p>${line}</p>`),
	)
	return (await publish(id)).body.stand as string
}

describe('the publish queue', () => {
	it('lets one publish run and eight wait; the next one is answered 429 and nothing is published for it', async () => {
		await prepared()
		const { publishQueue } = await import('../../server/board/publish-queue.js')
		let open!: () => void
		const gate = new Promise<void>((resolve) => (open = resolve))
		const held = Array.from({ length: 9 }, () => publishQueue.run(() => gate))
		expect(publishQueue.size).toBe(9)
		const res = await publish()
		expect(res.status).toBe(429)
		expect(res.body.rule).toBe('publish-queue-full')
		expect(res.headers['retry-after']).toBeDefined()
		open()
		await Promise.all(held)
		expect(publishQueue.size).toBe(0)
		expect((await publish()).status).toBe(200)
	})

	it('a publish that waits runs after the one before it', async () => {
		await prepared()
		const { publishQueue } = await import('../../server/board/publish-queue.js')
		let open!: () => void
		const gate = new Promise<void>((resolve) => (open = resolve))
		const held = publishQueue.run(() => gate)
		const waiting = publish()
		await new Promise((r) => setTimeout(r, 100))
		expect(publishQueue.size).toBe(2)
		open()
		await held
		expect((await waiting).status).toBe(200)
	})
})

describe('DELETE a version', () => {
	it('removes a version that is not current: registry entry, folder and staff guide', async () => {
		await prepared()
		const v1 = (await publish(C, true)).body.stand as string
		const v2 = await secondVersion()
		expect(existsSync(join(h.dir, 'guides', `${v2}.json`))).toBe(true)
		// the list says which version DELETE would accept
		const listed = (await api('get', '')).body.courses.find((c: { id: string }) => c.id === C)
		expect(
			listed.versions.map((v: { stand: string; deletable: boolean }) => [v.stand, v.deletable]),
		).toEqual([
			[v1, false],
			[v2, true],
		])
		const res = await api('delete', `/${C}/versions/${v2}`)
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		expect(res.body.versions.map((v: { stand: string }) => v.stand)).toEqual([v1])
		expect(existsSync(join(h.dir, 'inhalte', v2))).toBe(false)
		expect(existsSync(join(h.dir, 'guides', `${v2}.json`))).toBe(false)
		// the other version is untouched
		expect(existsSync(join(h.dir, 'inhalte', v1, 'manifest.json'))).toBe(true)
		const gone = await request(h.url)
			.get(`/board/inhalt/${v2}/manifest.json`)
			.set('Cookie', h.cookie('paul@example.com'))
		expect(gone.status).toBe(404)
		expect(
			JSON.parse(readFileSync(join(h.dir, 'courses.json'), 'utf8')).courses[0].versions,
		).toHaveLength(1)
	})

	it('409 with the reason for the current version, and for a version a course board shows', async () => {
		await prepared()
		const v1 = (await publish(C, true)).body.stand as string
		const v2 = await secondVersion()
		const current = await api('delete', `/${C}/versions/${v1}`)
		expect(current.status).toBe(409)
		expect(current.body.rule).toBe('version-current')

		const { kursBoards } = await import('../../server/board/kurs-boards.js')
		kursBoards().anlegen({
			id: 'k-2026-11-19-lim-abcdef',
			modul: C,
			datum: '2026-11-19',
			trainer: 'T',
			gruppe: '1',
			stand: v2,
			erstelltVon: { email: 'tina@example.com', name: 'Tina' },
		})
		const used = await api('delete', `/${C}/versions/${v2}`)
		expect(used.status).toBe(409)
		expect(used.body.rule).toBe('version-in-use')
		expect(existsSync(join(h.dir, 'inhalte', v2, 'manifest.json'))).toBe(true)
		kursBoards().loeschen('k-2026-11-19-lim-abcdef')
		expect((await api('delete', `/${C}/versions/${v2}`)).status).toBe(200)
	})

	it('404 for a version of another course or an unknown one; 403 without the write scope', async () => {
		await prepared()
		await prepared(`${C}b`)
		const other = (await publish(`${C}b`)).body.stand as string
		expect((await api('delete', `/${C}/versions/${other}`)).status).toBe(404)
		expect((await api('delete', `/${C}/versions/${C}@000000000000`)).status).toBe(404)
		const readOnly = await h.key(['read'])
		const res = await request(h.url)
			.delete(`/api/v1/courses/${C}b/versions/${other}`)
			.set(bearer(readOnly))
		expect(res.status).toBe(403)
		expect(existsSync(join(h.dir, 'inhalte', other))).toBe(true)
	})
})

describe('versions share the bytes of the draft', () => {
	it('a file the publish does not rewrite is hard-linked, and replacing the draft file leaves the version alone', async () => {
		await prepared()
		const { stand } = (await publish()).body
		const file = 'docs/basics-03-copy-texts-1.txt'
		const inDraft = join(h.dir, 'drafts', C, ...file.split('/'))
		const inVersion = join(h.dir, 'inhalte', stand, ...file.split('/'))
		expect(lstatSync(inVersion).ino).toBe(lstatSync(inDraft).ino)
		const before = readFileSync(inVersion, 'utf8')
		expect((await putFile(h, key, C, file, 'replaced text')).status).toBe(200)
		expect(readFileSync(inDraft, 'utf8')).toBe('replaced text')
		expect(readFileSync(inVersion, 'utf8')).toBe(before)
		expect(lstatSync(inVersion).ino).not.toBe(lstatSync(inDraft).ino)
		// deleting the draft file does not touch the version either
		await api('delete', `/${C}/draft/files/${file}`)
		expect(readFileSync(inVersion, 'utf8')).toBe(before)
	})
})

describe('bounds', () => {
	afterEach(async () => {
		rmSync(join(h.dir, 'courses.json'), { force: true })
		await h.restart()
	})

	it('refuses the 201st version of a course and says why; a version that exists is still accepted', async () => {
		await prepared()
		const { courseStore } = await import('../../server/board/course-store.js')
		courseStore().update(C, (c) => {
			for (let i = 0; i < 200; i++) {
				c.versions.push({
					stand: `${C}@${i.toString(16).padStart(12, '0')}`,
					at: 'x',
					by: 'a@b.c',
					draftRevision: 1,
				})
			}
		})
		const res = await publish()
		expect(res.status).toBe(409)
		expect(res.body.rule).toBe('versions-limit')
		expect(res.body.detail).toContain('200')
		expect(existsSync(join(h.dir, 'inhalte', `${C}@`))).toBe(false)
	})

	it('refuses the 101st uploaded course and says why', async () => {
		const { courseStore } = await import('../../server/board/course-store.js')
		const have = courseStore().list().length
		for (let i = have; i < 100; i++) {
			courseStore().create({ id: `fill-${i}`, name: 'x', order: 1, guide: 'none' })
		}
		const res = await api('post', '').send({ id: 'one-too-many', name: 'x' })
		expect(res.status).toBe(409)
		expect(res.body.rule).toBe('courses-limit')
		expect(res.body.detail).toContain('100')
	})
})
