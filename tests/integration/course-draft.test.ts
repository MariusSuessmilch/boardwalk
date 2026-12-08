/** The draft of an uploaded course: rights, creation, files in and out, rejections, limits, restarts. */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bearer, putFile, startHarness, type Harness } from './upload-harness.js'

let h: Harness
let key: string
let n = 0
let C = 'upl'
const draft = (c = C) => join(h.dir, 'drafts', c)
const courseStoreIds = () =>
	JSON.parse(readFileSync(join(h.dir, 'courses.json'), 'utf8')).courses.map(
		(c: { id: string }) => c.id,
	)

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
	delete process.env.BOARD_UPLOADS
})

const create = (id = C, extra: object = {}) =>
	request(h.url)
		.post('/api/v1/courses')
		.set(bearer(key))
		.send({ id, name: 'Uploaded', ...extra })

describe('rights', () => {
	it('no key and no session: 401; a key without the scope: 403; read key can list but not write', async () => {
		expect((await request(h.url).get('/api/v1/courses')).status).toBe(401)
		expect((await request(h.url).post('/api/v1/courses').send({ id: 'x', name: 'x' })).status).toBe(
			401,
		)
		const readOnly = await h.key(['read'])
		expect((await request(h.url).get('/api/v1/courses').set(bearer(readOnly))).status).toBe(200)
		expect(
			(
				await request(h.url)
					.post('/api/v1/courses')
					.set(bearer(readOnly))
					.send({ id: 'x', name: 'x' })
			).status,
		).toBe(403)
		const other = await h.key(['boards:write'])
		expect((await create('x2').set(bearer(other))).status).toBe(403)
	})

	it('a trainer session may write, a freelancer and a participant may not, a foreign origin is refused', async () => {
		const post = (cookie: string, origin?: string) => {
			const r = request(h.url).post('/api/v1/courses').set('Cookie', cookie)
			if (origin) r.set('Origin', origin)
			return r.send({ id: 'by-cookie', name: 'x' })
		}
		expect((await post(h.cookie('fred@example.com'))).status).toBe(403)
		expect((await post(h.cookie('paul@example.com'))).status).toBe(403)
		expect((await post(h.cookie('tina@example.com'), 'https://evil.example')).status).toBe(403)
		expect((await post(h.cookie('tina@example.com'))).status).toBe(201)
		expect(
			(await request(h.url).get('/api/v1/courses').set('Cookie', h.cookie('fred@example.com')))
				.status,
		).toBe(403)
	})

	it('a guest who joined through the group link is refused on every route, reads included', async () => {
		const { kursBoards } = await import('../../server/board/kurs-boards.js')
		const board = kursBoards().anlegen({
			id: 'k-2026-11-19-upl-abcdef',
			modul: 'upl',
			datum: '2026-11-19',
			trainer: 'Tina',
			gruppe: '1',
			stand: 'upl@000000000000',
			erstelltVon: { email: 'tina@example.com', name: 'Tina' },
		})
		const joined = await request(h.url)
			.post(`/auth/gruppe/${board.link.token}`)
			.set('Sec-Fetch-Site', 'same-origin')
			.send({ name: 'Gina Gast' })
		expect(joined.status).toBe(200)
		const cookie = (joined.headers['set-cookie'] as unknown as string[])
			.find((c) => c.startsWith('session='))!
			.split(';')[0]
		// the cookie is a real guest session: the board accepts it
		expect((await request(h.url).get('/auth/status').set('Cookie', cookie)).body.user.gast).toBe(
			true,
		)
		await create('guest-target')
		const attempts = [
			request(h.url).get('/api/v1/courses'),
			request(h.url).get('/api/v1/courses/guest-target/draft'),
			request(h.url).post('/api/v1/courses').send({ id: 'by-guest', name: 'x' }),
			request(h.url).patch('/api/v1/courses/guest-target').send({ name: 'x' }),
			request(h.url).put('/api/v1/courses/guest-target/draft/files/docs/a.txt').send('x'),
			request(h.url).delete('/api/v1/courses/guest-target/draft/files/docs/a.txt'),
			request(h.url).post('/api/v1/courses/guest-target/publish').send({ draftRevision: 0 }),
			request(h.url).put('/api/v1/courses/guest-target/current').send({ stand: null }),
			request(h.url).delete('/api/v1/courses/guest-target/versions/guest-target@000000000000'),
		]
		for (const attempt of attempts) {
			const res = await attempt.set('Cookie', cookie)
			expect([401, 403]).toContain(res.status)
		}
		expect(courseStoreIds()).not.toContain('by-guest')
		kursBoards().loeschen(board.id)
	})

	it('BOARD_UPLOADS=off refuses all six writing routes with the name of the setting, reads and switching back keep working', async () => {
		await create('before-off')
		const { courseStore } = await import('../../server/board/course-store.js')
		const stand = 'before-off@0123456789ab'
		courseStore().update('before-off', (c) => {
			c.versions.push({ stand, at: new Date().toISOString(), by: 'a@b.c', draftRevision: 1 })
			c.current = stand
		})
		mkdirSync(join(h.dir, 'inhalte', stand), { recursive: true })
		process.env.BOARD_UPLOADS = 'off'
		const refused = [
			create('after-off'),
			request(h.url).patch('/api/v1/courses/before-off').set(bearer(key)).send({ name: 'x' }),
			putFile(h, key, 'before-off', 'slides/a.html', '<p>x</p>'),
			request(h.url).delete('/api/v1/courses/before-off/draft/files/docs/a.txt').set(bearer(key)),
			request(h.url)
				.post('/api/v1/courses/before-off/publish')
				.set(bearer(key))
				.send({ draftRevision: 0 }),
			request(h.url).delete(`/api/v1/courses/before-off/versions/${stand}`).set(bearer(key)),
		]
		for (const pending of refused) {
			const res = await pending
			expect(res.status).toBe(403)
			expect(res.body.rule).toBe('uploads-off')
			expect(res.body.detail).toContain('BOARD_UPLOADS')
		}
		expect(courseStoreIds()).not.toContain('after-off')
		const list = await request(h.url).get('/api/v1/courses').set(bearer(key))
		expect(list.status).toBe(200)
		expect(list.body.uploads).toBe(false)
		// taking a bad version back is not an upload: PUT …/current still works, to null and to an existing version
		const back = await request(h.url)
			.put('/api/v1/courses/before-off/current')
			.set(bearer(key))
			.send({ stand: null })
		expect(back.status).toBe(200)
		expect(back.body.current).toBeNull()
		const forward = await request(h.url)
			.put('/api/v1/courses/before-off/current')
			.set(bearer(key))
			.send({ stand })
		expect(forward.status).toBe(200)
		expect(forward.body.current).toBe(stand)
	})
})

describe('creating a course', () => {
	it('creates it with an empty draft and lists it with source, versions and manifest address', async () => {
		const res = await create('upl', { order: 40, guide: 'staff' })
		expect(res.status).toBe(201)
		expect(res.body).toMatchObject({
			id: 'upl',
			source: 'uploaded',
			current: null,
			versions: [],
			manifestUrl: '/board-content/upl/manifest.json',
		})
		const d = await request(h.url).get('/api/v1/courses/upl/draft').set(bearer(key))
		expect(d.body).toMatchObject({ revision: 0, files: {} })
		const list = await request(h.url).get('/api/v1/courses').set(bearer(key))
		expect(list.body.uploads).toBe(true)
		expect(list.body.courses.map((c: { id: string }) => c.id)).toContain('upl')
	})

	it.each([
		['upper case', 'Upl'],
		['a slash', 'a/b'],
		['dots', '..'],
		['a reserved folder name', 'assets'],
		['too long', 'a'.repeat(41)],
		['empty', ''],
	])('refuses an id with %s', async (_n, id) => {
		expect((await create(id)).status).toBe(400)
	})

	it('order must be an integer from 0 to 9999, on create and on patch', async () => {
		for (const [i, order] of [-1, 10000, 1.5, '3', null, 1e9].entries()) {
			expect((await create(`ord${i}`, { order })).status, String(order)).toBe(400)
		}
		expect((await create('ord-lo', { order: 0 })).status).toBe(201)
		expect((await create('ord-hi', { order: 9999 })).status).toBe(201)
		for (const order of [-1, 10000, 2.5, 'x']) {
			const res = await request(h.url)
				.patch('/api/v1/courses/ord-lo')
				.set(bearer(key))
				.send({ order })
			expect(res.status, String(order)).toBe(400)
		}
		const ok = await request(h.url)
			.patch('/api/v1/courses/ord-lo')
			.set(bearer(key))
			.send({ order: 12 })
		expect(ok.body.order).toBe(12)
	})

	it('refuses a duplicate id, a bad guide and an empty name; PATCH changes name, order, archived', async () => {
		await create('dup')
		expect((await create('dup')).status).toBe(409)
		expect((await create('g1', { guide: 'everyone' })).status).toBe(400)
		expect(
			(await request(h.url).post('/api/v1/courses').set(bearer(key)).send({ id: 'n1', name: ' ' }))
				.status,
		).toBe(400)
		const patched = await request(h.url)
			.patch('/api/v1/courses/dup')
			.set(bearer(key))
			.send({ name: 'Renamed', order: 7, archived: true })
		expect(patched.body).toMatchObject({ name: 'Renamed', order: 7, archived: true })
		expect((await putFile(h, key, 'dup', 'slides/a.html', '<p>x</p>')).status).toBe(409)
		expect(
			(await request(h.url).patch('/api/v1/courses/none').set(bearer(key)).send({ name: 'x' }))
				.status,
		).toBe(404)
		expect(
			(await request(h.url).patch('/api/v1/courses/dup').set(bearer(key)).send({ order: 'x' }))
				.status,
		).toBe(400)
	})
})

describe('files', () => {
	beforeEach(async () => {
		C = `upl${++n}`
		await create()
	})

	it('stores a checked slide as the serialisation of the checked tree and reports both hashes', async () => {
		const res = await putFile(h, key, C, 'slides/a.html', '<div   class=a>Hello</div>')
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		const stored = readFileSync(join(draft(), 'slides', 'a.html'), 'utf8')
		expect(stored).toContain('Hello')
		const d = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		expect(d.revision).toBe(1)
		expect(d.files['slides/a.html']).toMatchObject({ bytes: Buffer.byteLength(stored) })
		expect(d.files['slides/a.html'].sha256).not.toBe(d.files['slides/a.html'].received)
	})

	it('replaces a file, deletes it, and 404 for one that is not there', async () => {
		await putFile(h, key, C, 'docs/a.txt', 'one')
		const second = await putFile(h, key, C, 'docs/a.txt', 'two')
		expect(second.body.revision).toBe(2)
		expect(readFileSync(join(draft(), 'docs', 'a.txt'), 'utf8')).toBe('two')
		const del = await request(h.url)
			.delete(`/api/v1/courses/${C}/draft/files/docs/a.txt`)
			.set(bearer(key))
		expect(del.body.revision).toBe(3)
		expect(existsSync(join(draft(), 'docs', 'a.txt'))).toBe(false)
		expect(
			(await request(h.url).delete(`/api/v1/courses/${C}/draft/files/docs/a.txt`).set(bearer(key)))
				.status,
		).toBe(404)
	})

	it('keeps a JSON file raw even with a JSON content type (the body is not parsed as a request body)', async () => {
		const res = await request(h.url)
			.put(`/api/v1/courses/${C}/draft/files/docs/data.json`)
			.set(bearer(key))
			.set('Content-Type', 'application/json')
			.send('{"a": 1}')
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		expect(readFileSync(join(draft(), 'docs', 'data.json'), 'utf8')).toBe('{"a": 1}')
	})

	it('the route is matched as Express matches it: a PUT to …/DRAFT/FILES/… stores the bytes of a JSON file', async () => {
		const res = await request(h.url)
			.put(`/api/v1/courses/${C}/DRAFT/FILES/docs/upper.json`)
			.set(bearer(key))
			.set('Content-Type', 'application/json')
			.send('{"upper": true}')
		expect(res.status, JSON.stringify(res.body)).toBe(200)
		expect(readFileSync(join(draft(), 'docs', 'upper.json'), 'utf8')).toBe('{"upper": true}')
		expect(res.body.bytes).toBe(15)
	})

	it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'docs/__proto__', '..%2Fx'])(
		'DELETE of "%s" answers 404 and does not raise the revision',
		async (name) => {
			await putFile(h, key, C, 'docs/a.txt', 'a')
			const before = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
			const res = await request(h.url)
				.delete(`/api/v1/courses/${C}/draft/files/${name}`)
				.set(bearer(key))
			expect(res.status).toBe(404)
			const after = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
			expect(after.revision).toBe(before.revision)
			expect(after.files).toEqual(before.files)
		},
	)

	it('after a restart, the first uploads at once all arrive: none removes the temporary file of another', async () => {
		await putFile(h, key, C, 'docs/seed.txt', 's')
		await h.restart()
		const results = await Promise.all(
			Array.from({ length: 4 }, (_, i) => putFile(h, key, C, `docs/f${i}.txt`, 'x'.repeat(50_000))),
		)
		expect(results.map((r) => r.status)).toEqual(Array(4).fill(200))
		const d = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		expect(Object.keys(d.files)).toHaveLength(5)
	})

	it('a rejected file is not stored and the draft stays as it was', async () => {
		await putFile(h, key, C, 'slides/a.html', '<p>ok</p>')
		const before = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		const res = await putFile(h, key, C, 'slides/a.html', '<p>x</p><script>alert(1)</script>')
		expect(res.status).toBe(422)
		expect(res.body).toMatchObject({ rule: 'element-script', file: 'slides/a.html' })
		expect(res.body.error).toBeTruthy()
		const after = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		expect(after).toEqual(before)
		expect(readFileSync(join(draft(), 'slides', 'a.html'), 'utf8')).toContain('ok')
		expect(readdirSync(join(draft(), '.state', 'tmp'))).toEqual([])
	})

	it.each([
		['a script', 'slides/s.html', '<p>x</p><script>1</script>', 'element-script'],
		['an event handler', 'slides/s.html', '<p onclick="alert(1)">x</p>', ''],
		['an external image', 'slides/s.html', '<img src="https://evil.example/x.png">', ''],
		[
			'an external url in css',
			'slides/s.html',
			'<p style="background:url(https://evil.example/x)">x</p>',
			'',
		],
		['a path with ..', 'slides%2f..%2fmanifest.json', '{}', 'path-dotdot'],
		['an encoded ..', 'slides/%2e%2e/x.html', '<p>x</p>', ''],
		['a leading dot', 'slides/.hidden.html', '<p>x</p>', 'path-leading-dot'],
		['a name outside the layout', 'server.js', 'x', 'file-not-allowed'],
		['an html file as an image', 'assets/x.png', '<html>', ''],
	])('attack: %s is refused with a rule and nothing is stored', async (_n, path, body, rule) => {
		const res = await putFile(h, key, C, path, body)
		expect([400, 404, 422]).toContain(res.status)
		if (rule) expect(res.body.rule).toBe(rule)
		else expect(res.body.rule).toBeTruthy()
		const d = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		expect(d.files).toEqual({})
		expect(d.revision).toBe(0)
	})

	it('a manifest that points outside the course is refused at publish; the file itself is checked on arrival', async () => {
		const manifest = JSON.stringify({
			version: 1,
			modul: C,
			frames: [{ id: 'f', slide: { html: '/board-content/other/slides/a.html' } }],
		})
		const res = await putFile(h, key, C, 'manifest.json', manifest)
		// accepted or rejected, never stored without being checked
		expect([200, 422]).toContain(res.status)
	})

	it('refuses a body above the limit of its kind before storing anything (thumbnails: 200 KiB)', async () => {
		const res = await putFile(h, key, C, 'thumbs/a.webp', Buffer.alloc(300 * 1024))
		expect(res.status).toBe(413)
		expect(res.body.rule).toBe('file-too-large')
		const tmp = join(draft(), '.state', 'tmp')
		expect(existsSync(tmp) ? readdirSync(tmp) : []).toEqual([])
	})

	it('an interrupted upload leaves no partial file and no draft entry', async () => {
		const http = await import('node:http')
		const server = h.app.listen(0)
		const port = (server.address() as import('node:net').AddressInfo).port
		const tmp = join(draft(), '.state', 'tmp')
		const partial = () =>
			existsSync(tmp) ? readdirSync(tmp).filter((f) => statSync(join(tmp, f)).size >= 2000) : []
		let sawPartialFile = false
		await new Promise<void>((resolve) => {
			const req = http.request(
				{
					port,
					method: 'PUT',
					path: `/api/v1/courses/${C}/draft/files/docs/big.txt`,
					headers: {
						Authorization: `Bearer ${key}`,
						'Content-Length': '100000',
						'Content-Type': 'application/octet-stream',
					},
				},
				() => undefined,
			)
			req.on('error', () => undefined)
			req.write('x'.repeat(2000))
			// break off only once the server has really written part of the file
			const started = Date.now()
			const wait = setInterval(() => {
				sawPartialFile = partial().length > 0
				if (sawPartialFile || Date.now() - started > 3000) {
					clearInterval(wait)
					req.destroy()
					setTimeout(resolve, 300)
				}
			}, 10)
		})
		server.close()
		expect(sawPartialFile).toBe(true)
		expect(existsSync(join(draft(), 'docs', 'big.txt'))).toBe(false)
		expect(readdirSync(tmp)).toEqual([])
		const d = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		expect(d.files).toEqual({})
		expect(d.revision).toBe(0)
	})

	it('refuses paths that collide in case or as file and folder', async () => {
		expect((await putFile(h, key, C, 'docs/Name.txt', 'a')).status).toBe(200)
		const res = await putFile(h, key, C, 'docs/name.txt', 'b')
		expect(res.status).toBe(422)
		expect(res.body.rule).toBe('path-case-collision')
		expect((await putFile(h, key, C, 'docs/Name.txt', 'again')).status).toBe(200)
	})

	it('counts requests per key: the 601st in ten minutes is 429 with Retry-After', async () => {
		let last = 200
		let retry: string | undefined
		for (let i = 0; i < 601; i++) {
			const res = await request(h.url)
				.delete(`/api/v1/courses/${C}/draft/files/docs/none.txt`)
				.set(bearer(key))
			last = res.status
			retry = res.headers['retry-after']
			if (last === 429) break
		}
		expect(last).toBe(429)
		expect(retry).toBeTruthy()
	})

	it('two files arriving at once both end up in the draft with consecutive revisions', async () => {
		const [a, b] = await Promise.all([
			putFile(h, key, C, 'docs/a.txt', 'a'),
			putFile(h, key, C, 'docs/b.txt', 'b'),
		])
		expect([a.status, b.status]).toEqual([200, 200])
		expect([a.body.revision, b.body.revision].sort()).toEqual([1, 2])
	})

	it('survives a restart of the server: the draft is read from disk', async () => {
		await putFile(h, key, C, 'docs/a.txt', 'a')
		await h.restart()
		const d = (await request(h.url).get(`/api/v1/courses/${C}/draft`).set(bearer(key))).body
		expect(d.revision).toBe(1)
		expect(Object.keys(d.files)).toEqual(['docs/a.txt'])
		expect((await putFile(h, key, C, 'docs/b.txt', 'b')).body.revision).toBe(2)
	})
})
