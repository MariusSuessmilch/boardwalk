/** What a published version contains: exactly the checked files of the draft, never the guide or draft state (F2). */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer, sampleFiles, startHarness, uploadFiles, type Harness } from './upload-harness.js'
import { walkFiles } from './upload-measure.js'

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
	C = `ver${++n}`
})

const api = (method: 'get' | 'post' | 'put' | 'patch', url: string) =>
	request(h.url)[method](`/api/v1/courses${url}`).set(bearer(key))
const publish = async () => {
	const rev = (await api('get', `/${C}/draft`)).body.revision as number
	return api('post', `/${C}/publish`).send({ draftRevision: rev })
}
const asParticipant = (url: string) =>
	request(h.url).get(url).set('Cookie', h.cookie('paul@example.com'))

async function prepared(change?: (files: ReturnType<typeof sampleFiles>) => void) {
	expect((await api('post', '').send({ id: C, name: 'Uploaded' })).status).toBe(201)
	const files = sampleFiles(C)
	change?.(files)
	expect(JSON.stringify(await uploadFiles(h, key, C, files))).toBe('[]')
	return files
}

describe('files of a version', () => {
	it('names of private files in titles and slide text do not make them part of the version', async () => {
		const secret = ['leitfaden.json', '.state/draft.json', 'import-bericht.json']
		const files = await prepared((all) => {
			const manifest = all.find((f) => f.path === 'manifest.json')!
			const json = JSON.parse(manifest.bytes.toString('utf8'))
			json.frames[0].titel = secret.map((s) => `/board-content/${C}/${s}`).join(' ')
			manifest.bytes = Buffer.from(JSON.stringify(json))
			const slide = all.find((f) => f.path.startsWith('slides/'))!
			const text = secret.map((s) => `<p>/board-content/${C}/${s}</p>`).join('')
			slide.bytes = Buffer.from(slide.bytes.toString('utf8') + text)
		})
		const res = await publish()
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		const { stand } = res.body
		for (const s of secret) {
			const got = await asParticipant(`/board/inhalt/${stand}/${s}`)
			expect(got.status, s).toBe(404)
			expect(existsSync(join(h.dir, 'inhalte', stand, ...s.split('/')))).toBe(false)
		}
		// no guest or participant can read the guide by its published name either
		expect(files.some((f) => f.path === 'leitfaden.json')).toBe(true)
	})

	it('the file list of a version is the checked list without the guide and the root files', async () => {
		const files = await prepared()
		const { stand } = (await publish()).body
		const inVersion = walkFiles(join(h.dir, 'inhalte', stand))
			.filter((p) => p !== '.version.json')
			.sort()
		const expected = files
			.map((f) => f.path)
			.filter((p) => p.includes('/') || p === 'manifest.json' || p === 'leitfaden-oeffentlich.json')
			.sort()
		expect(inVersion).toEqual(expected)
		expect(inVersion).not.toContain('leitfaden.json')
		expect(inVersion).not.toContain('import-bericht.json')
	})

	it('a reference to a file that is not in the version fails the publish with a finding', async () => {
		await prepared((all) => {
			const manifest = all.find((f) => f.path === 'manifest.json')!
			const json = JSON.parse(manifest.bytes.toString('utf8'))
			const frame = json.frames.find((f: { kopiertexte: unknown[] }) => f.kopiertexte.length > 0)
			frame.kopiertexte[0].url = `/board-content/${C}/import-bericht.json`
			manifest.bytes = Buffer.from(JSON.stringify(json))
		})
		const res = await publish()
		expect(res.status).toBe(422)
		expect(JSON.stringify(res.body.findings)).toContain('import-bericht.json')
		const folders = existsSync(join(h.dir, 'inhalte')) ? readdirSync(join(h.dir, 'inhalte')) : []
		expect(folders.filter((d) => d.startsWith(`${C}@`))).toEqual([])
	})

	it('a guide of the staff stays out of the version and in guides/<stand>.json', async () => {
		await prepared()
		const { stand } = (await publish()).body
		expect(existsSync(join(h.dir, 'guides', `${stand}.json`))).toBe(true)
		expect(readFileSync(join(h.dir, 'guides', `${stand}.json`), 'utf8').includes('"frameId"')).toBe(
			true,
		)
		expect((await asParticipant(`/board/inhalt/${stand}/leitfaden.json`)).status).toBe(404)
	})
})
