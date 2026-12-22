import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	captureLogger,
	gastToken,
	kursBoardAnlegen,
	setupAuth,
	tempDataDir,
	type AuthFixture,
} from './helpers.js'

let fx: AuthFixture
let app: Express
let dataDir: string

const PNG = Buffer.concat([
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
	Buffer.from('rest-eines-bildes'),
])
const PDF = Buffer.from('%PDF-1.4\n%Testdatei\n')
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

beforeAll(async () => {
	fx = await setupAuth()
	const express = (await import('express')).default
	const { createBoardAssetsRouter } = await import('../assets.js')
	dataDir = tempDataDir()
	app = express()
	app.use(express.json())
	app.use(createBoardAssetsRouter({ dataDir, logger: captureLogger().logger }))
})

afterAll(() => {
	fx.cleanup()
	rmSync(dataDir, { recursive: true, force: true })
})

const auth = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })

function upload(body: Buffer, type: string, key: keyof AuthFixture['tokens'] = 'teilnehmer') {
	return request(app).post('/board/assets').set(auth(key)).set('Content-Type', type).send(body)
}

describe('POST /board/assets', () => {
	it('speichert ein Bild im eigenen Raum, inhaltsadressiert und idempotent', async () => {
		const res = await upload(PNG, 'image/png')
		expect(res.status).toBe(201)
		expect(res.body.url).toBe(`/board/assets/k1/${sha(PNG)}.png`)
		expect(res.body.bytes).toBe(PNG.length)
		const file = join(dataDir, 'k1', 'assets', `${sha(PNG)}.png`)
		expect(readFileSync(file).equals(PNG)).toBe(true)
		const again = await upload(PNG, 'image/png', 'trainer')
		expect(again.body.url).toBe(res.body.url)
		// keine Reste temporärer Dateien
		expect(readdirSync(join(dataDir, 'k1', 'assets'))).toEqual([`${sha(PNG)}.png`])
	})

	it('PDFs dürfen alle hochladen, die schreiben dürfen; der Raum kommt aus users.json', async () => {
		const fremd = await upload(PDF, 'application/pdf', 'fremd')
		expect(fremd.status).toBe(201)
		expect(fremd.body.url).toBe(`/board/assets/k2/${sha(PDF)}.pdf`)
		expect(existsSync(join(dataDir, 'k2', 'assets', `${sha(PDF)}.pdf`))).toBe(true)
		const teilnehmer = await upload(PDF, 'application/pdf', 'teilnehmer')
		expect(teilnehmer.status).toBe(201)
		expect(teilnehmer.body.url).toBe(`/board/assets/k1/${sha(PDF)}.pdf`)
		const res = await upload(PDF, 'application/pdf', 'freelancer')
		expect(res.status).toBe(201)
		expect(res.body.url).toBe(`/board/assets/k1/${sha(PDF)}.pdf`)
	})

	it('streamt große Dateien in Stücken und hasht dabei (3 MB, chunked)', async () => {
		const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024, 7)])
		const server = app.listen(0, '127.0.0.1')
		await new Promise((r) => server.once('listening', r))
		try {
			const { port } = server.address() as AddressInfo
			const body = await new Promise<string>((resolve, reject) => {
				const req = http.request(
					{
						host: '127.0.0.1',
						port,
						method: 'POST',
						path: '/board/assets',
						headers: { ...auth('trainer'), 'Content-Type': 'image/png' },
					},
					(res) => {
						let text = ''
						res.on('data', (c) => (text += c))
						res.on('end', () => resolve(text))
					},
				)
				req.on('error', reject)
				for (let i = 0; i < big.length; i += 64 * 1024) req.write(big.subarray(i, i + 64 * 1024))
				req.end()
			})
			expect(JSON.parse(body).url).toBe(`/board/assets/k1/${sha(big)}.png`)
			expect(readFileSync(join(dataDir, 'k1', 'assets', `${sha(big)}.png`)).equals(big)).toBe(true)
		} finally {
			server.closeAllConnections()
			await new Promise((r) => server.close(r))
		}
	})

	it('erneutes Hochladen einer vorhandenen Datei frischt deren Zeitstempel auf (Aufräumen nach 24 h)', async () => {
		const file = join(dataDir, 'k1', 'assets', `${sha(PNG)}.png`)
		await upload(PNG, 'image/png')
		const old = new Date(Date.now() - 48 * 60 * 60 * 1000)
		utimesSync(file, old, old)
		expect((await upload(PNG, 'image/png', 'teilnehmer2')).status).toBe(201)
		expect(Date.now() - statSync(file).mtimeMs).toBeLessThan(60_000)
	})

	it('ohne Anmeldung 401', async () => {
		const anon = await request(app).post('/board/assets').set('Content-Type', 'image/png').send(PNG)
		expect(anon.status).toBe(401)
	})

	it('weist falsche Typen und Inhalte ab, die nicht zum Typ passen (415)', async () => {
		expect((await upload(Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(415)
		expect((await upload(Buffer.from('<html></html>'), 'text/html')).status).toBe(415)
		expect((await upload(Buffer.from('<svg onload=alert(1)>'), 'image/png')).status).toBe(415)
		expect((await upload(PNG, 'image/jpeg')).status).toBe(415)
		expect((await upload(Buffer.alloc(0), 'image/png')).status).toBe(400)
	})

	it('weist Dateien über 20 MB ab (413): angekündigt per Content-Length und tatsächlich gestreamt', async () => {
		const declared = await request(app)
			.post('/board/assets')
			.set(auth('teilnehmer'))
			.set('Content-Type', 'image/png')
			.set('Content-Length', String(20 * 1024 * 1024 + 1))
			.send(PNG)
			.ok(() => true)
		expect(declared.status).toBe(413)
		expect(declared.body.error).toMatch(/20 MB/)
		expect(declared.body).toMatchObject({ grund: 'zu-gross', grenzeBytes: 20 * 1024 * 1024 })

		// Ohne Content-Length (chunked): express.raw bricht beim Limit ab.
		const server = app.listen(0, '127.0.0.1')
		await new Promise((r) => server.once('listening', r))
		try {
			const { port } = server.address() as AddressInfo
			const status = await new Promise<number>((resolve, reject) => {
				const req = http.request(
					{
						host: '127.0.0.1',
						port,
						method: 'POST',
						path: '/board/assets',
						headers: { ...auth('teilnehmer'), 'Content-Type': 'image/png' },
					},
					(res) => {
						res.resume()
						resolve(res.statusCode ?? 0)
					},
				)
				// Der Server antwortet, bevor alles gesendet ist: Schreibfehler danach sind erwartet.
				req.on('error', (err) => (req.writableEnded ? undefined : reject(err)))
				req.write(PNG)
				const chunk = Buffer.alloc(1024 * 1024)
				for (let i = 0; i < 21; i++) req.write(chunk)
				req.end()
			})
			expect(status).toBe(413)
		} finally {
			server.closeAllConnections()
			await new Promise((r) => server.close(r))
		}
		expect(readdirSync(join(dataDir, 'k1', 'assets')).every((f) => !f.endsWith('.tmp'))).toBe(true)
	})
})

describe('Grenzen je Nutzer und Raum', () => {
	async function limitedApp(options: {
		uploadLimit?: { max: number; windowMs: number }
		roomQuotaBytes?: number
	}) {
		const express = (await import('express')).default
		const { createBoardAssetsRouter } = await import('../assets.js')
		const dir = tempDataDir()
		const limited = express()
		limited.use(
			createBoardAssetsRouter({ dataDir: dir, logger: captureLogger().logger, ...options }),
		)
		return { limited, dir }
	}
	const png = (n: number) => Buffer.concat([PNG, Buffer.from(`bild-${n}`)])

	it('höchstens N Uploads je Nutzer im Zeitfenster → 429 mit Retry-After, andere Nutzer unberührt', async () => {
		const { limited, dir } = await limitedApp({ uploadLimit: { max: 3, windowMs: 300 } })
		const post = (n: number, key: keyof AuthFixture['tokens'] = 'teilnehmer') =>
			request(limited)
				.post('/board/assets')
				.set(auth(key))
				.set('Content-Type', 'image/png')
				.send(png(n))
		try {
			for (let i = 0; i < 3; i++) expect((await post(i)).status).toBe(201)
			const blocked = await post(3)
			expect(blocked.status).toBe(429)
			expect(blocked.body.error).toMatch(/höchstens 3/)
			expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1)
			expect((await post(4, 'teilnehmer2')).status).toBe(201)
			await new Promise((r) => setTimeout(r, 350))
			expect((await post(5)).status).toBe(201)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})

	it('Kontingent je Raum: darüber 413 mit Meldung, andere Räume unberührt', async () => {
		const { limited, dir } = await limitedApp({ roomQuotaBytes: 3 * png(0).length })
		const post = (body: Buffer, headers: Record<string, string> = {}) =>
			request(limited)
				.post('/board/assets')
				.set(auth('teilnehmer'))
				.set('Content-Type', 'image/png')
				.set(headers)
				.send(body)
		try {
			for (let i = 0; i < 3; i++) expect((await post(png(i))).status).toBe(201)
			const full = await post(png(9))
			expect(full.status).toBe(413)
			expect(full.body.error).toMatch(/Speicherplatz des Raums/)
			expect(readdirSync(join(dir, 'k1', 'assets'))).toHaveLength(3)
			// angekündigte Größe über dem Rest: abgelehnt, bevor der Rumpf gelesen wird
			const declared = await post(png(8), { 'Content-Length': String(png(8).length) })
			expect(declared.status).toBe(413)
			// anderer Raum hat eigenes Kontingent
			const other = await request(limited)
				.post('/board/assets')
				.set(auth('fremd'))
				.set('Content-Type', 'image/png')
				.send(png(9))
			expect(other.status).toBe(201)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})
})

describe('GET /board/assets/:courseId/:file', () => {
	const file = `${sha(PNG)}.png`

	it('liefert an Raum-Mitglieder mit festem Typ und nosniff', async () => {
		await upload(PNG, 'image/png')
		const res = await request(app).get(`/board/assets/k1/${file}`).set(auth('teilnehmer2'))
		expect(res.status).toBe(200)
		expect(res.headers['content-type']).toMatch(/^image\/png/)
		expect(res.headers['x-content-type-options']).toBe('nosniff')
		expect(Buffer.from(res.body).equals(PNG)).toBe(true)
	})

	it('fremder Raum 403, ohne Anmeldung 401', async () => {
		expect((await request(app).get(`/board/assets/k1/${file}`).set(auth('fremd'))).status).toBe(403)
		expect((await request(app).get(`/board/assets/k1/${file}`)).status).toBe(401)
	})

	it('weist Pfad-Traversal und ungültige Namen ab, fehlende Dateien 404', async () => {
		const get = (path: string) => request(app).get(path).set(auth('teilnehmer'))
		for (const path of [
			'/board/assets/k1/..%2F..%2Fusers.json',
			'/board/assets/..%2Fk1/' + file,
			'/board/assets/k1/%2E%2E%2Fk2%2F' + file,
			'/board/assets/k1/' + file.replace('.png', '.svg'),
			'/board/assets/k1/kurz.png',
		]) {
			const res = await get(path)
			expect([400, 404], path).toContain(res.status)
			expect(res.headers['content-type'] ?? '', path).not.toMatch(/^image|^application\/pdf/)
		}
		expect((await get('/board/assets/k1/..%2F..%2Fusers.json')).status).toBe(400)
		expect((await get(`/board/assets/k1/${'b'.repeat(64)}.png`)).status).toBe(404)
		expect(existsSync(join(dataDir, 'k1', 'assets', file))).toBe(true)
	})
})

describe('Datenordner unter einem Punkt-Ordner (z. B. Git-Worktree)', () => {
	it('liefert trotzdem aus (send prüft Punkt-Dateien nur unterhalb des Asset-Ordners)', async () => {
		const express = (await import('express')).default
		const { createBoardAssetsRouter } = await import('../assets.js')
		const root = tempDataDir()
		const dotted = express()
		dotted.use(
			createBoardAssetsRouter({
				dataDir: join(root, '.worktrees', 'board'),
				logger: captureLogger().logger,
			}),
		)
		try {
			const up = await request(dotted)
				.post('/board/assets')
				.set(auth('teilnehmer'))
				.set('Content-Type', 'image/png')
				.send(PNG)
			expect(up.status).toBe(201)
			const res = await request(dotted).get(up.body.url).set(auth('teilnehmer'))
			expect(res.status).toBe(200)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})
})

describe('Vorlage und Kurs-Boards: Upload mit ?raum=, Abruf mit derselben Raumprüfung', () => {
	const K = 'k-2026-11-19-trail-a5a5a5'
	const K2 = 'k-2026-11-19-trail-b6b6b6'
	let gast: string
	const png = (n: string) => Buffer.concat([PNG, Buffer.from(`kurs-board-${n}`)])
	const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
	const hoch = (token: string, query: string, body: Buffer, type = 'image/png') =>
		request(app)
			.post(`/board/assets${query}`)
			.set(bearer(token))
			.set('Content-Type', type)
			.send(body)

	beforeAll(async () => {
		await kursBoardAnlegen(K)
		await kursBoardAnlegen(K2)
		gast = await gastToken(K)
	})

	it('Gast lädt ohne Angabe und mit ?raum=<sein Board> in sein Board hoch', async () => {
		const ohne = await hoch(gast, '', png('g1'))
		expect(ohne.status).toBe(201)
		expect(ohne.body.url).toBe(`/board/assets/${K}/${sha(png('g1'))}.png`)
		const mit = await hoch(gast, `?raum=${K}`, png('g2'))
		expect(mit.status).toBe(201)
		expect(mit.body.url).toBe(`/board/assets/${K}/${sha(png('g2'))}.png`)
	})

	it('Gast: kein anderer Raum (anderes Kurs-Board, Vorlage, k1, 000)', async () => {
		for (const raum of [K2, 'vorlage', 'k1', '000']) {
			const res = await hoch(gast, `?raum=${raum}`, png(`x-${raum}`))
			expect(res.status, raum).toBe(403)
			expect(existsSync(join(dataDir, raum, 'assets', `${sha(png(`x-${raum}`))}.png`)), raum).toBe(
				false,
			)
		}
		// PDFs darf auch der Gast ablegen (in sein Board)
		expect((await hoch(gast, '', PDF, 'application/pdf')).status).toBe(201)
	})

	it('ungültiger oder doppelter ?raum=: 400, bevor der Rumpf gelesen wird', async () => {
		for (const query of ['?raum=..%2Fk1', '?raum=a.b', '?raum=', `?raum=${K}&raum=${K2}`]) {
			expect((await hoch(gast, query, png('q'))).status, query).toBe(400)
		}
		// Express 5 liest Klammern nicht als Objekt: `raum[x]` ist ein anderer Name, es gilt der eigene Raum
		const klammer = await hoch(gast, '?raum[x]=k1', png('klammer'))
		expect(klammer.body.url).toBe(`/board/assets/${K}/${sha(png('klammer'))}.png`)
	})

	it('Staff: Trainer lädt in Vorlage und jedes Kurs-Board, Freelancer nur in Kurs-Boards; fremder Raum 403', async () => {
		expect(
			(await upload(png('t1'), 'image/png', 'trainer').query({ raum: 'vorlage' })).status,
		).toBe(201)
		expect((await upload(png('t2'), 'image/png', 'trainer').query({ raum: K })).status).toBe(201)
		expect((await upload(png('f1'), 'image/png', 'freelancer').query({ raum: K2 })).status).toBe(
			201,
		)
		expect(
			(await upload(png('f2'), 'image/png', 'freelancer').query({ raum: 'vorlage' })).status,
		).toBe(403)
		expect((await upload(png('t3'), 'image/png', 'trainer').query({ raum: 'k2' })).status).toBe(403)
		// eigener Raum mit Angabe wie ohne
		const eigen = await upload(png('t4'), 'image/png', 'trainer').query({ raum: 'k1' })
		expect(eigen.body.url).toBe(`/board/assets/k1/${sha(png('t4'))}.png`)
		// Teilnehmer mit Einladung nicht in Kurs-Boards und Vorlage
		for (const raum of [K, 'vorlage']) {
			expect(
				(await upload(png(`tn-${raum}`), 'image/png', 'teilnehmer').query({ raum })).status,
				raum,
			).toBe(403)
		}
	})

	it('Abruf: Gast nur sein Board; Staff Vorlage und Kurs-Boards; Teilnehmer und Fremde nicht', async () => {
		const imBoard = (await hoch(gast, '', png('abruf'))).body.url as string
		const inVorlage = (
			await upload(png('abruf-v'), 'image/png', 'trainer').query({ raum: 'vorlage' })
		).body.url as string
		const inK1 = (await upload(png('abruf-k1'), 'image/png', 'teilnehmer')).body.url as string
		const inK2 = (await upload(png('abruf-k2'), 'image/png', 'trainer').query({ raum: K2 })).body
			.url as string
		const get = (url: string, headers: Record<string, string>) => request(app).get(url).set(headers)

		expect((await get(imBoard, bearer(gast))).status).toBe(200)
		for (const url of [inVorlage, inK1, inK2])
			expect((await get(url, bearer(gast))).status, url).toBe(403)
		for (const key of ['trainer', 'freelancer'] as const) {
			for (const url of [imBoard, inVorlage, inK2])
				expect((await get(url, auth(key))).status, `${key} ${url}`).toBe(200)
		}
		for (const key of ['teilnehmer', 'fremd'] as const) {
			for (const url of [imBoard, inVorlage])
				expect((await get(url, auth(key))).status, `${key} ${url}`).toBe(403)
		}
	})

	it('nach „Link erneuern“: alte Gast-Sitzung 401 für Upload und Abruf', async () => {
		const K3 = 'k-2026-11-19-trail-c7c7c7'
		await kursBoardAnlegen(K3)
		const alt = await gastToken(K3)
		const url = (await hoch(alt, '', png('alt'))).body.url as string
		expect((await request(app).get(url).set(bearer(alt))).status).toBe(200)
		const { kursBoards } = await import('../kurs-boards.js')
		kursBoards().linkErneuern(K3)
		expect((await hoch(alt, '', png('alt2'))).status).toBe(401)
		expect((await request(app).get(url).set(bearer(alt))).status).toBe(401)
	})
})

describe('Neue Arten über ?endung=', () => {
	// eigene App mit großem Upload-Limit: die gemeinsame zählt die Uploads aller Tests je Nutzer
	let neu: Express
	let neuDir: string
	beforeAll(async () => {
		const express = (await import('express')).default
		const { createBoardAssetsRouter } = await import('../assets.js')
		neuDir = tempDataDir()
		neu = express()
		neu.use(express.json())
		neu.use(
			createBoardAssetsRouter({
				dataDir: neuDir,
				logger: captureLogger().logger,
				uploadLimit: { max: 10_000, windowMs: 60_000 },
			}),
		)
	})
	afterAll(() => rmSync(neuDir, { recursive: true, force: true }))
	const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom-video')])
	const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('webm-video')])
	const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('office')])
	const roh = (
		body: Buffer | string,
		query: string,
		key: keyof AuthFixture['tokens'] = 'teilnehmer',
		type = 'application/octet-stream',
	) =>
		request(neu)
			.post(`/board/assets${query}`)
			.set(auth(key))
			.set('Content-Type', type)
			.send(Buffer.from(body))

	it('speichert jede Gruppe unter <sha256>.<speicherEndung> und meldet die Größe', async () => {
		const faelle: Array<[Buffer | string, string, string]> = [
			[PNG, 'png', 'png'],
			[PNG.subarray(0, 8), 'PNG', 'png'],
			[Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), 'jpeg', 'jpg'],
			[PDF, 'pdf', 'pdf'],
			[MP4, 'mp4', 'mp4'],
			[MP4, 'mov', 'mov'],
			[WEBM, 'webm', 'webm'],
			[ZIP, 'docx', 'docx'],
			[ZIP, 'xlsx', 'xlsx'],
			[ZIP, 'pptx', 'pptx'],
			['a,b\n1,2\n', 'csv', 'csv'],
			['{"a":1}', 'json', 'json'],
			['<h1>Hallo</h1>', 'html', 'html'],
			['<svg xmlns="http://www.w3.org/2000/svg"/>', 'svg', 'svg'],
			['Grüße, Welt 😀', 'md', 'md'],
		]
		for (const [body, endung, ext] of faelle) {
			const buf = Buffer.from(body)
			const res = await roh(body, `?endung=${endung}`)
			expect(res.status, endung).toBe(201)
			expect(res.body, endung).toEqual({
				url: `/board/assets/k1/${sha(buf)}.${ext}`,
				bytes: buf.length,
			})
			expect(readFileSync(join(neuDir, 'k1', 'assets', `${sha(buf)}.${ext}`)).equals(buf)).toBe(
				true,
			)
		}
	})

	it('Text mit BOM ist erlaubt', async () => {
		const res = await roh(
			Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a;b')]),
			'?endung=csv',
		)
		expect(res.status).toBe(201)
	})

	it('400 endung-ungueltig: leer, mehrfach', async () => {
		for (const q of ['?endung=', '?endung=png&endung=pdf']) {
			const res = await roh(PNG, q)
			expect(res.status, q).toBe(400)
			expect(res.body.grund, q).toBe('endung-ungueltig')
		}
	})

	it('415 art-nicht-erlaubt für fremde Endungen, mit den erlaubten Arten in der Meldung', async () => {
		for (const q of ['?endung=exe', '?endung=bat', '?endung=jsx', '?endung=php', '?endung=zip']) {
			const res = await roh('x', q)
			expect(res.status, q).toBe(415)
			expect(res.body.grund, q).toBe('art-nicht-erlaubt')
			expect(res.body.error).toContain('DOCX, XLSX, PPTX')
		}
	})

	it('415 typ-ungueltig, wenn der Content-Type nicht application/octet-stream ist', async () => {
		for (const type of ['application/json', 'text/plain', 'image/png']) {
			const res = await roh('{"a":1}', '?endung=json', 'teilnehmer', type)
			expect(res.status, type).toBe(415)
			expect(res.body.grund, type).toBe('typ-ungueltig')
		}
	})

	it('415 inhalt-passt-nicht: Bild, PDF, Video, Office mit falschen Bytes', async () => {
		const faelle: Array<[Buffer | string, string]> = [
			['<svg onload=alert(1)>', 'png'],
			[PNG, 'jpg'],
			[PNG, 'pdf'],
			[WEBM, 'mp4'],
			[MP4, 'webm'],
			['kein video', 'mov'],
			[PNG, 'docx'],
			['PK', 'xlsx'],
		]
		for (const [body, endung] of faelle) {
			const res = await roh(body, `?endung=${endung}`)
			expect(res.status, endung).toBe(415)
			expect(res.body.grund, endung).toBe('inhalt-passt-nicht')
		}
	})

	it('415 inhalt-passt-nicht: Text mit NUL oder ungültigem UTF-8, tmp-Datei weg', async () => {
		for (const body of [
			Buffer.from('ab\u0000cd'),
			Buffer.from([0xff, 0xfe, 0x41]),
			Buffer.from([0x61, 0xe2, 0x82]),
		]) {
			const res = await roh(body, '?endung=txt')
			expect(res.status).toBe(415)
			expect(res.body.grund).toBe('inhalt-passt-nicht')
		}
		expect(readdirSync(join(neuDir, 'k1', 'assets')).filter((f) => f.endsWith('.tmp'))).toEqual([])
	})

	it('ungültiges UTF-8 über Stückgrenzen hinweg wird beim Streamen erkannt', async () => {
		const server = neu.listen(0, '127.0.0.1')
		await new Promise((r) => server.once('listening', r))
		try {
			const { port } = server.address() as AddressInfo
			const euro = Buffer.from('€')
			const status = await new Promise<number>((resolve, reject) => {
				const req = http.request(
					{
						host: '127.0.0.1',
						port,
						method: 'POST',
						path: '/board/assets?endung=txt',
						headers: { ...auth('teilnehmer'), 'Content-Type': 'application/octet-stream' },
					},
					(res) => {
						res.resume()
						resolve(res.statusCode ?? 0)
					},
				)
				req.on('error', reject)
				req.write(Buffer.from('ok '))
				req.write(euro.subarray(0, 1))
				req.write(euro.subarray(1))
				req.write(euro.subarray(0, 2)) // abgeschnittenes Zeichen am Ende
				req.end()
			})
			expect(status).toBe(415)
		} finally {
			server.closeAllConnections()
			await new Promise((r) => server.close(r))
		}
	})

	it('400 leer', async () => {
		const res = await roh(Buffer.alloc(0), '?endung=txt')
		expect(res.status).toBe(400)
		expect(res.body.grund).toBe('leer')
	})

	it('Grenzen je Gruppe vorab per Content-Length: 5 MB Text, 20 MB Bild, 50 MB Video', async () => {
		const mib = 1024 * 1024
		const faelle: Array<[string, number]> = [
			['txt', 5 * mib],
			['png', 20 * mib],
			['docx', 20 * mib],
			['mp4', 50 * mib],
		]
		for (const [endung, grenze] of faelle) {
			const res = await request(neu)
				.post(`/board/assets?endung=${endung}`)
				.set(auth('teilnehmer'))
				.set('Content-Type', 'application/octet-stream')
				.set('Content-Length', String(grenze + 1))
				.send(Buffer.from('x'))
				.ok(() => true)
			expect(res.status, endung).toBe(413)
			expect(res.body, endung).toMatchObject({ grund: 'zu-gross', grenzeBytes: grenze })
			expect(res.body.error, endung).toContain(`${grenze / mib} MB`)
		}
	})

	it('Grenze beim Lesen ohne Content-Length (chunked): Text über 5 MB → 413', async () => {
		const server = neu.listen(0, '127.0.0.1')
		await new Promise((r) => server.once('listening', r))
		try {
			const { port } = server.address() as AddressInfo
			const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
				const req = http.request(
					{
						host: '127.0.0.1',
						port,
						method: 'POST',
						path: '/board/assets?endung=txt',
						headers: { ...auth('teilnehmer'), 'Content-Type': 'application/octet-stream' },
					},
					(res) => {
						let text = ''
						res.on('data', (c) => (text += c))
						res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }))
					},
				)
				req.on('error', (err) => (req.writableEnded ? undefined : reject(err)))
				const chunk = Buffer.alloc(1024 * 1024, 0x61)
				for (let i = 0; i < 6; i++) req.write(chunk)
				req.end()
			})
			expect(result.status).toBe(413)
			expect(JSON.parse(result.body)).toMatchObject({
				grund: 'zu-gross',
				grenzeBytes: 5 * 1024 * 1024,
			})
		} finally {
			server.closeAllConnections()
			await new Promise((r) => server.close(r))
		}
		expect(readdirSync(join(neuDir, 'k1', 'assets')).filter((f) => f.endsWith('.tmp'))).toEqual([])
	})

	it('Fehler tragen grund: 401, 400 raum, 403, 429, 413 raum-voll', async () => {
		const anon = await request(neu)
			.post('/board/assets?endung=txt')
			.set('Content-Type', 'application/octet-stream')
			.send('x')
		expect(anon.status).toBe(401)
		expect(anon.body.grund).toBe('nicht-angemeldet')
		const raum = await roh('x', '?endung=txt&raum=..%2Fk1')
		expect(raum.status).toBe(400)
		expect(raum.body.grund).toBe('raum-ungueltig')
		const fremd = await roh('x', '?endung=txt&raum=k2')
		expect(fremd.status).toBe(403)
		expect(fremd.body.grund).toBe('keine-berechtigung')

		const express = (await import('express')).default
		const { createBoardAssetsRouter } = await import('../assets.js')
		const dir = tempDataDir()
		const limited = express()
		limited.use(
			createBoardAssetsRouter({
				dataDir: dir,
				logger: captureLogger().logger,
				uploadLimit: { max: 1, windowMs: 60_000 },
				roomQuotaBytes: 10,
			}),
		)
		try {
			const post = (body: string) =>
				request(limited)
					.post('/board/assets?endung=txt')
					.set(auth('teilnehmer'))
					.set('Content-Type', 'application/octet-stream')
					.send(Buffer.from(body))
			const voll = await post('0123456789ab')
			expect(voll.status).toBe(413)
			expect(voll.body).toMatchObject({ grund: 'raum-voll', grenzeBytes: 10 })
			const zuViele = await post('x')
			expect(zuViele.status).toBe(429)
			expect(zuViele.body.grund).toBe('zu-viele')
			expect(Number(zuViele.headers['retry-after'])).toBeGreaterThanOrEqual(1)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})

	it('Altweg: Content-Type statt endung; fremde Typen 415 art-nicht-erlaubt', async () => {
		const ok = await roh(PNG, '', 'teilnehmer', 'image/png')
		expect(ok.status).toBe(201)
		const bad = await roh('<html>', '', 'teilnehmer', 'text/html')
		expect(bad.status).toBe(415)
		expect(bad.body.grund).toBe('art-nicht-erlaubt')
		const octet = await roh(PNG, '')
		expect(octet.status).toBe(415)
		expect(octet.body.grund).toBe('art-nicht-erlaubt')
	})

	it('gleicher Inhalt unter anderer Endung liegt unter anderem Namen', async () => {
		const a = await roh('gleich', '?endung=txt')
		const b = await roh('gleich', '?endung=md')
		expect(a.body.url).toBe(`/board/assets/k1/${sha(Buffer.from('gleich'))}.txt`)
		expect(b.body.url).toBe(`/board/assets/k1/${sha(Buffer.from('gleich'))}.md`)
	})
})

describe('Auslieferung: Typen, Anhang, Sicherheitskopfzeilen, Download, Range', () => {
	let neu: Express
	let neuDir: string
	beforeAll(async () => {
		const express = (await import('express')).default
		const { createBoardAssetsRouter } = await import('../assets.js')
		neuDir = tempDataDir()
		neu = express()
		neu.use(express.json())
		neu.use(
			createBoardAssetsRouter({
				dataDir: neuDir,
				logger: captureLogger().logger,
				uploadLimit: { max: 10_000, windowMs: 60_000 },
			}),
		)
	})
	afterAll(() => rmSync(neuDir, { recursive: true, force: true }))
	const MP4 = Buffer.concat([
		Buffer.from([0, 0, 0, 0x18]),
		Buffer.from('ftypisom-video-0123456789'),
	])
	const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('office')])
	const ablegen = async (body: Buffer | string, endung: string) => {
		const res = await request(neu)
			.post(`/board/assets?endung=${endung}`)
			.set(auth('teilnehmer'))
			.set('Content-Type', 'application/octet-stream')
			.send(Buffer.from(body))
		expect(res.status).toBe(201)
		return res.body.url as string
	}
	const holen = (url: string, key: keyof AuthFixture['tokens'] = 'teilnehmer2') =>
		request(neu)
			.get(url)
			.set(auth(key))
			.buffer(true)
			.parse((r, cb) => {
				const chunks: Buffer[] = []
				r.on('data', (c: Buffer) => chunks.push(c))
				r.on('end', () => cb(null, Buffer.concat(chunks)))
			})

	it('alle Antworten: nosniff, CSP sandbox, Cache-Control', async () => {
		for (const [body, endung] of [
			[PNG, 'png'],
			[PDF, 'pdf'],
			[MP4, 'mp4'],
			['a', 'txt'],
			[ZIP, 'docx'],
		] as const) {
			const res = await holen(await ablegen(body, endung))
			expect(res.status, endung).toBe(200)
			expect(res.headers['x-content-type-options'], endung).toBe('nosniff')
			expect(res.headers['content-security-policy'], endung).toBe("sandbox; default-src 'none'")
			expect(res.headers['cache-control'], endung).toBe('private, max-age=31536000, immutable')
		}
	})

	it('Bild, PDF, Video ohne Content-Disposition, mit festem Typ (mov als video/mp4)', async () => {
		const faelle: Array<[Buffer, string, string]> = [
			[PNG, 'png', 'image/png'],
			[PDF, 'pdf', 'application/pdf'],
			[MP4, 'mp4', 'video/mp4'],
			[MP4, 'mov', 'video/mp4'],
		]
		for (const [body, endung, typ] of faelle) {
			const res = await holen(await ablegen(body, endung))
			expect(res.headers['content-type'], endung).toBe(typ)
			expect(res.headers['content-disposition'], endung).toBeUndefined()
		}
	})

	it('Text und Code nie als HTML oder SVG, immer als Anhang', async () => {
		for (const [body, endung] of [
			['<script>alert(1)</script>', 'html'],
			['<svg onload=alert(1)/>', 'svg'],
			['{"a":1}', 'json'],
			['x = 1', 'py'],
		] as const) {
			const res = await holen(await ablegen(body, endung))
			expect(res.headers['content-type'], endung).toBe('text/plain; charset=utf-8')
			expect(res.headers['content-disposition'], endung).toMatch(/^attachment/)
			expect(Buffer.from(res.body).toString()).toBe(body)
		}
	})

	it('Office als octet-stream und Anhang', async () => {
		const res = await holen(await ablegen(ZIP, 'xlsx'))
		expect(res.headers['content-type']).toBe('application/octet-stream')
		expect(res.headers['content-disposition']).toMatch(/^attachment/)
	})

	it('?download= setzt den Namen: ASCII-Ersatz und UTF-8-Name, Endung der Ablage erzwungen', async () => {
		const url = await ablegen('a,b', 'csv')
		const res = await holen(`${url}?download=${encodeURIComponent('Prüfung "Q3" (neu).csv')}`)
		expect(res.status).toBe(200)
		expect(res.headers['content-disposition']).toBe(
			`attachment; filename="Pr_fung _Q3_ (neu).csv"; filename*=UTF-8''Pr%C3%BCfung%20_Q3_%20%28neu%29.csv`,
		)
		expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
		const fremdEndung = await holen(`${url}?download=rechnung.exe`)
		expect(fremdEndung.headers['content-disposition']).toContain('filename="rechnung.exe.csv"')
		const ausHtml = await holen(`${url}?download=seite.html`)
		expect(ausHtml.headers['content-disposition']).toContain('filename="seite.csv"')
		const pfad = await holen(`${url}?download=${encodeURIComponent('../../etc/passwd')}`)
		expect(pfad.headers['content-disposition']).toContain('filename="passwd.csv"')
		const leer = await holen(`${url}?download=`)
		expect(leer.headers['content-disposition']).toContain('filename="Datei.csv"')
	})

	it('?download= bei Bild, PDF und Video gibt einen Anhang (Standardnamen ohne Wunsch)', async () => {
		const bild = await holen(`${await ablegen(PNG, 'png')}?download=Foto.jpeg`)
		expect(bild.headers['content-disposition']).toContain('filename="Foto.png"')
		expect(bild.headers['content-type']).toBe('image/png')
		const pdf = await holen(`${await ablegen(PDF, 'pdf')}?download=`)
		expect(pdf.headers['content-disposition']).toContain('filename="Dokument.pdf"')
		const video = await holen(`${await ablegen(MP4, 'mp4')}?download=Clip.mp4`)
		expect(video.headers['content-disposition']).toContain('filename="Clip.mp4"')
	})

	it('doppeltes ?download= → 400 download-ungueltig', async () => {
		const url = await ablegen('a', 'txt')
		const res = await holen(`${url}?download=a&download=b`)
		expect(res.status).toBe(400)
		expect(res.body).toBeDefined()
		expect(JSON.parse(Buffer.from(res.body).toString()).grund).toBe('download-ungueltig')
	})

	it('Fehler tragen grund: 401, 403, 404, 400 Pfad', async () => {
		const url = await ablegen('grund', 'txt')
		const grund = async (r: Promise<request.Response>) =>
			JSON.parse(Buffer.from((await r).body).toString()).grund
		expect(await grund(holen(url, 'fremd'))).toBe('keine-berechtigung')
		const anon = await request(neu).get(url)
		expect(anon.status).toBe(401)
		expect(anon.body.grund).toBe('nicht-angemeldet')
		expect(await grund(holen(`/board/assets/k1/${'9'.repeat(64)}.txt`))).toBe('nicht-gefunden')
		expect(await grund(holen('/board/assets/k1/kurz.txt'))).toBe('pfad-ungueltig')
		expect(await grund(holen(`/board/assets/k1/${'9'.repeat(64)}.jpeg`))).toBe('pfad-ungueltig')
	})

	it('Range: 206 mit Content-Range, Accept-Ranges und denselben Kopfzeilen', async () => {
		const url = await ablegen(MP4, 'mp4')
		const res = await request(neu)
			.get(url)
			.set(auth('teilnehmer2'))
			.set('Range', 'bytes=4-7')
			.buffer(true)
			.parse((r, cb) => {
				const chunks: Buffer[] = []
				r.on('data', (c: Buffer) => chunks.push(c))
				r.on('end', () => cb(null, Buffer.concat(chunks)))
			})
		expect(res.status).toBe(206)
		expect(res.headers['content-range']).toBe(`bytes 4-7/${MP4.length}`)
		expect(res.headers['accept-ranges']).toBe('bytes')
		expect(res.headers['content-type']).toBe('video/mp4')
		expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
		expect(Buffer.from(res.body).toString()).toBe('ftyp')
	})
})
