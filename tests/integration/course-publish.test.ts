/** Publishing a draft, versions, `current`, the staff guide path, removed frames, restarts and races. */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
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
	C = `pub${++n}`
})

const api = (method: 'get' | 'post' | 'put' | 'patch', url: string) =>
	request(h.url)[method](`/api/v1/courses${url}`).set(bearer(key))
const create = (id = C) => api('post', '').send({ id, name: 'Uploaded' })
const revision = async (id = C) => (await api('get', `/${id}/draft`)).body.revision as number
const publish = async (activate = false, id = C) =>
	api('post', `/${id}/publish`).send({ draftRevision: await revision(id), activate })

/** Version folders of the current course in the data directory. */
const versionDirs = () =>
	(existsSync(join(h.dir, 'inhalte')) ? readdirSync(join(h.dir, 'inhalte')) : []).filter((d) =>
		d.startsWith(`${C}@`),
	)

async function prepared(id = C) {
	expect((await create(id)).status).toBe(201)
	expect(JSON.stringify(await uploadFiles(h, key, id, sampleFiles(id)))).toBe('[]')
}

describe('publish', () => {
	it('turns the draft into an immutable version and does not make it current', async () => {
		await prepared()
		const res = await publish()
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		expect(res.body.stand).toMatch(new RegExp(`^${C}@[0-9a-f]{12}$`))
		expect(res.body).toMatchObject({ findings: [], removedFrames: [], current: false })
		expect(res.body.previewUrl).toBe(`/board/inhalt/${res.body.stand}/manifest.json`)
		expect(existsSync(join(h.dir, 'inhalte', res.body.stand, 'manifest.json'))).toBe(true)
		const course = (await api('get', '')).body.courses.find((c: { id: string }) => c.id === C)
		expect(course.current).toBeNull()
		expect(course.versions.map((v: { stand: string }) => v.stand)).toEqual([res.body.stand])
		expect(course.manifestUrl).toBe(`/board-content/${C}/manifest.json`)
	})

	it('rewrites the addresses to /board/inhalt/<stand>/ and serves the version to a signed-in person only', async () => {
		await prepared()
		const { stand, previewUrl } = (await publish()).body
		expect((await request(h.url).get(previewUrl)).status).toBe(401)
		const manifest = await request(h.url)
			.get(previewUrl)
			.set('Cookie', h.cookie('paul@example.com'))
		expect(manifest.status).toBe(200)
		expect(JSON.stringify(manifest.body)).toContain(`/board/inhalt/${stand}/`)
		expect(JSON.stringify(manifest.body)).not.toContain(`/board-content/${C}/`)
		const slide = manifest.body.frames[0].slide.html as string
		const html = await request(h.url).get(slide).set('Cookie', h.cookie('paul@example.com'))
		expect(html.status).toBe(200)
		expect(html.text).not.toContain(`/board-content/${C}/`)
	})

	it('copies the large files of interactive areas into the version', async () => {
		await prepared()
		const { stand } = (await publish()).body
		const inVersion = (dir: string) => readdirSync(join(h.dir, 'inhalte', stand, dir))
		expect(inVersion('interaktiv').length).toBeGreaterThan(0)
		const manifest = JSON.parse(
			readFileSync(join(h.dir, 'inhalte', stand, 'manifest.json'), 'utf8'),
		)
		const urls: string[] = manifest.frames.flatMap(
			(f: { interaktiv?: { dateien?: { url: string }[] }[] }) =>
				(f.interaktiv ?? []).flatMap((i) => (i.dateien ?? []).map((d) => d.url)),
		)
		expect(urls.length).toBeGreaterThan(0)
		for (const url of urls) {
			expect(url.startsWith(`/board/inhalt/${stand}/`)).toBe(true)
			expect(
				existsSync(join(h.dir, 'inhalte', stand, url.slice(`/board/inhalt/${stand}/`.length))),
			).toBe(true)
		}
	})

	it('409 when the revision is not the draft revision; nothing is published', async () => {
		await prepared()
		const res = await api('post', `/${C}/publish`).send({ draftRevision: 1 })
		expect(res.status).toBe(409)
		expect(res.body.rule).toBe('draft-changed')
		expect(versionDirs()).toEqual([])
		expect((await api('post', `/${C}/publish`).send({})).status).toBe(400)
	})

	it('a draft with findings publishes nothing and returns every finding with file and rule', async () => {
		await prepared()
		const slide = Object.keys(
			JSON.parse(readFileSync(join(h.dir, 'drafts', C, '.state', 'draft.json'), 'utf8')).files,
		).find((p) => p.startsWith('slides/'))!
		await request(h.url).delete(`/api/v1/courses/${C}/draft/files/${slide}`).set(bearer(key))
		const res = await publish()
		expect(res.status).toBe(422)
		expect(res.body.findings.length).toBeGreaterThan(0)
		expect(res.body.findings[0]).toHaveProperty('rule')
		expect(res.body.findings[0]).toHaveProperty('file')
		expect(res.body.rule).toBe(res.body.findings[0].rule)
		const course = (await api('get', '')).body.courses.find((c: { id: string }) => c.id === C)
		expect(course.versions).toEqual([])
		expect(versionDirs()).toEqual([])
	})

	it('a draft without a manifest is refused', async () => {
		await create()
		await putFile(h, key, C, 'docs/a.txt', 'x')
		const res = await publish()
		expect(res.status).toBe(422)
		expect(res.body.rule).toBe('manifest-missing')
	})
})

describe('version ids', () => {
	it('the same draft gives the same version and one list entry; one changed slide gives another id', async () => {
		await prepared()
		const first = (await publish()).body.stand
		const again = (await publish()).body.stand
		expect(again).toBe(first)
		expect(
			(await api('get', '')).body.courses.find((c: { id: string }) => c.id === C).versions,
		).toHaveLength(1)

		const files = sampleFiles(C)
		const slide = files.find((f) => f.path.startsWith('slides/'))!
		const changed = Buffer.from(slide.bytes.toString('utf8') + '<p>one more line</p>')
		expect((await putFile(h, key, C, slide.path, changed)).status).toBe(200)
		const second = (await publish()).body.stand
		expect(second).not.toBe(first)
		// the manifest is the same file, only the slide differs
		expect(
			readFileSync(join(h.dir, 'inhalte', first, 'manifest.json'), 'utf8').replaceAll(first, 'X'),
		).toBe(
			readFileSync(join(h.dir, 'inhalte', second, 'manifest.json'), 'utf8').replaceAll(second, 'X'),
		)
		// the first version is untouched
		expect(
			readFileSync(join(h.dir, 'inhalte', first, ...slide.path.split('/')), 'utf8'),
		).not.toContain('one more line')
	})
})

describe('current', () => {
	it('activate at publish, switch, clear; only versions of this course are accepted', async () => {
		await prepared()
		const v1 = (await publish(true)).body.stand
		let course = (await api('get', '')).body.courses.find((c: { id: string }) => c.id === C)
		expect(course.current).toBe(v1)
		expect(course.manifestUrl).toBe(`/board/inhalt/${v1}/manifest.json`)

		const slide = sampleFiles(C).find((f) => f.path.startsWith('slides/'))!
		await putFile(h, key, C, slide.path, Buffer.from(slide.bytes.toString('utf8') + '<p>v2</p>'))
		const v2 = (await publish()).body.stand
		expect(
			(await api('get', '')).body.courses.find((c: { id: string }) => c.id === C).current,
		).toBe(v1)

		expect((await api('put', `/${C}/current`).send({ stand: v2 })).body.current).toBe(v2)
		expect((await api('put', `/${C}/current`).send({ stand: v1 })).body.current).toBe(v1)
		expect((await api('put', `/${C}/current`).send({ stand: `${C}@000000000000` })).status).toBe(
			404,
		)
		expect((await api('put', `/${C}/current`).send({})).status).toBe(400)
		expect((await api('put', `/${C}/current`).send({ stand: null })).body.current).toBeNull()
		course = (await api('get', '')).body.courses.find((c: { id: string }) => c.id === C)
		expect(course.manifestUrl).toBe(`/board-content/${C}/manifest.json`)

		// a version of another course is refused
		const other = `${C}-b`
		await prepared(other)
		const foreign = (await publish(false, other)).body.stand
		expect((await api('put', `/${C}/current`).send({ stand: foreign })).status).toBe(404)
	})

	it('a built-in course id can be overridden and given back', async () => {
		await prepared('intro')
		const { stand } = (await publish(true, 'intro')).body
		const list = async () =>
			(await api('get', '')).body.courses.find((c: { id: string }) => c.id === 'intro')
		expect(await list()).toMatchObject({
			source: 'both',
			current: stand,
			manifestUrl: `/board/inhalt/${stand}/manifest.json`,
		})
		await api('put', '/intro/current').send({ stand: null })
		expect(await list()).toMatchObject({
			source: 'both',
			current: null,
			manifestUrl: '/board-content/intro/manifest.json',
		})
	})

	it('the registry, the versions and current survive a restart', async () => {
		await prepared()
		const { stand } = (await publish(true)).body
		await h.restart()
		const course = (await api('get', '')).body.courses.find((c: { id: string }) => c.id === C)
		expect(course).toMatchObject({ current: stand, source: 'uploaded' })
		expect(
			(
				await request(h.url)
					.get(`/board/inhalt/${stand}/manifest.json`)
					.set('Cookie', h.cookie('paul@example.com'))
			).status,
		).toBe(200)
	})
})

describe('removed frames', () => {
	it('names the frames of the current version that the draft no longer has, and still publishes', async () => {
		await prepared()
		await publish(true)
		const manifestFile = sampleFiles(C).find((f) => f.path === 'manifest.json')!
		const manifest = JSON.parse(manifestFile.bytes.toString('utf8'))
		const [dropped] = manifest.frames.splice(1, 1)
		expect((await putFile(h, key, C, 'manifest.json', JSON.stringify(manifest))).status).toBe(200)
		const guideFile = sampleFiles(C).find((f) => f.path === 'leitfaden.json')!
		const guide = JSON.parse(guideFile.bytes.toString('utf8'))
		guide.folien = guide.folien.filter((f: { frameId: string }) => f.frameId !== dropped.id)
		expect((await putFile(h, key, C, 'leitfaden.json', JSON.stringify(guide))).status).toBe(200)
		const res = await publish()
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		expect(res.body.removedFrames).toEqual([{ id: dropped.id, title: dropped.titel }])
	})
})

describe('the staff guide', () => {
	it('is not in the version, is read from guides/<stand>.json for the current version, and follows a switch', async () => {
		const { LeitfadenStore } = await import('../../server/board/leitfaden.js')
		const store = new LeitfadenStore()
		await prepared()
		expect(store.get(C)).toBeNull()
		const v1 = (await publish(true)).body.stand
		expect(existsSync(join(h.dir, 'inhalte', v1, 'leitfaden.json'))).toBe(false)
		// nobody can fetch the staff guide through the version either: not a participant, not a signed-out visitor
		for (const cookie of [h.cookie('paul@example.com'), '']) {
			const got = await request(h.url)
				.get(`/board/inhalt/${v1}/leitfaden.json`)
				.set('Cookie', cookie)
			expect([401, 404]).toContain(got.status)
		}
		expect(existsSync(join(h.dir, 'guides', `${v1}.json`))).toBe(true)
		const first = store.get(C)!.toString('utf8')
		expect(JSON.parse(first).modul).toBe(C)

		const guide = JSON.parse(first)
		guide.folien[0].titel = 'second'
		expect((await putFile(h, key, C, 'leitfaden.json', JSON.stringify(guide))).status).toBe(200)
		const v2 = (await publish(true)).body.stand
		expect(JSON.parse(store.get(C)!.toString('utf8')).folien[0].titel).toBe('second')
		await api('put', `/${C}/current`).send({ stand: v1 })
		expect(JSON.parse(store.get(C)!.toString('utf8')).folien[0].titel).not.toBe('second')
		await api('put', `/${C}/current`).send({ stand: v2 })
		expect(JSON.parse(store.get(C)!.toString('utf8')).folien[0].titel).toBe('second')
		await api('put', `/${C}/current`).send({ stand: null })
		expect(store.get(C)).toBeNull()
	})
})

describe('races', () => {
	it('two publishes at once: one runs, the other is told so', async () => {
		await prepared()
		const rev = await revision()
		const [a, b] = await Promise.all([
			api('post', `/${C}/publish`).send({ draftRevision: rev }),
			api('post', `/${C}/publish`).send({ draftRevision: rev }),
		])
		expect([a.status, b.status].sort()).toEqual([200, 409])
		expect([a, b].find((r) => r.status === 409)!.body.rule).toBe('publish-in-progress')
	})

	it('a file that arrives while a publish runs waits for it and lands after it', async () => {
		await prepared()
		const rev = await revision()
		const { withDraftLock } = await import('../../server/board/course-drafts.js')
		// hold the lock of the draft, so the publish and the file both have to queue for it, the publish first
		let release!: () => void
		const gate = new Promise<void>((resolve) => (release = resolve))
		const held = withDraftLock(C, () => gate)
		const pub = api('post', `/${C}/publish`)
			.send({ draftRevision: rev })
			.then((r) => r)
		await new Promise((r) => setTimeout(r, 150))
		const put = putFile(h, key, C, 'docs/late.txt', 'late').then((r) => r)
		await new Promise((r) => setTimeout(r, 150))
		release()
		await held
		const [published, stored] = await Promise.all([pub, put])
		// the version was made from the draft as it was when the publish took it
		expect(published.status, JSON.stringify(published.body)).toBe(200)
		expect(readdirSync(join(h.dir, 'inhalte', published.body.stand, 'docs'))).not.toContain(
			'late.txt',
		)
		// and the file landed after it, on the next revision
		expect(stored.status).toBe(200)
		expect(stored.body.revision).toBe(rev + 1)
		expect(readFileSync(join(h.dir, 'drafts', C, 'docs', 'late.txt'), 'utf8')).toBe('late')
		// publishing the new revision then includes it
		const next = await publish(false)
		expect(readdirSync(join(h.dir, 'inhalte', next.body.stand, 'docs'))).toContain('late.txt')
	})
})
