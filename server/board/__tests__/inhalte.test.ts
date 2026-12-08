import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	createInhalteRouter,
	friereInhalteEin,
	httpQuelle,
	standardQuelle,
	STAND_MUSTER,
	verzeichnisQuelle,
} from '../inhalte.js'

const P = '/board-content/trail/'
let root: string
let quelleDir: string
let dir: string

function schreibe(rel: string, inhalt: string | Buffer) {
	const f = join(quelleDir, 'trail', rel)
	mkdirSync(join(f, '..'), { recursive: true })
	writeFileSync(f, inhalt)
}

function manifest(extra: Record<string, unknown> = {}) {
	return {
		version: 1,
		modul: 'trail',
		frames: [
			{
				id: 'frame:1',
				slide: {
					html: `${P}slides/a.html`,
					thumb: `${P}thumbs/a.webp`,
					thumbSmall: `${P}thumbs-s/a.webp`,
				},
				kopiertexte: [{ titel: 'T', url: `${P}docs/a-1.txt` }],
				interaktiv: [
					{
						nr: 1,
						titel: 'Spiel',
						url: `${P}interaktiv/a-1.html`,
						dateien: [{ name: 'doom.wasm', url: `${P}interaktiv/a-1/doom.wasm` }],
					},
				],
				videos: [
					{
						video: `${P}videos/v.mp4`,
						poster: `${P}videos/v.webp`,
						untertitel: `${P}videos/v.vtt`,
					},
				],
			},
			{
				id: 'frame:2',
				slide: { html: `${P}slides/b.html`, thumb: `${P}thumbs/b.webp` },
				kopiertexte: [],
			},
		],
		...extra,
	}
}

function fixture(m: unknown = manifest()) {
	schreibe('manifest.json', JSON.stringify(m))
	schreibe(
		'slides/a.html',
		`<img src="${P}assets/bild%20eins.png?v=1"><div style="background:url('${P}assets/hg.png')"></div>`,
	)
	schreibe('slides/b.html', '<p>b</p>')
	for (const f of [
		'thumbs/a.webp',
		'thumbs-s/a.webp',
		'thumbs/b.webp',
		'docs/a-1.txt',
		'interaktiv/a-1.html',
		'videos/v.webp',
		'videos/v.vtt',
		'assets/bild eins.png',
		'assets/hg.png',
	]) {
		schreibe(f, 'x-' + f)
	}
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'inhalte-'))
	quelleDir = join(root, 'quelle')
	dir = join(root, 'inhalte')
	fixture()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const opt = () => ({ quelle: verzeichnisQuelle(quelleDir), dir })

describe('friereInhalteEin', () => {
	it('bildet einen stabilen Stand-Namen und schreibt Verweise um', async () => {
		const stand = await friereInhalteEin('trail', opt())
		expect(stand).toMatch(STAND_MUSTER)
		expect(await friereInhalteEin('trail', opt())).toBe(stand)
		const neu = `/board/inhalt/${stand}/`
		const m = readFileSync(join(dir, stand, 'manifest.json'), 'utf8')
		expect(m).toContain(`${neu}slides/a.html`)
		expect(m).toContain(`${neu}videos/v.webp`)
		expect(m).toContain(`${neu}docs/a-1.txt`)
		expect(m).toContain(`${neu}interaktiv/a-1.html`)
		// Ausnahmen bleiben beim aktuellen Stand
		expect(m).toContain(`${P}videos/v.mp4`)
		expect(m).toContain(`${P}interaktiv/a-1/doom.wasm`)
		expect(m).not.toContain(`"${P}slides`)
		const html = readFileSync(join(dir, stand, 'slides/a.html'), 'utf8')
		expect(html).toContain(`${neu}assets/bild%20eins.png?v=1`)
		expect(html).not.toContain(P)
		expect(readFileSync(join(dir, stand, 'assets/bild eins.png'), 'utf8')).toBe(
			'x-assets/bild eins.png',
		)
		expect(existsSync(join(dir, stand, 'videos/v.mp4'))).toBe(false)
		expect(existsSync(join(dir, stand, 'interaktiv/a-1/doom.wasm'))).toBe(false)
		expect(readdirSync(dir)).toEqual([stand])
	})

	it('nimmt die Fragedatei eines Quiz (frames[].quiz[].url) mit und schreibt die URL um', async () => {
		const m = manifest()
		;(m.frames[0] as Record<string, unknown>).quiz = [
			{ nr: 1, titel: 'Quiz', anzahl: 6, hash: '0a1b2c3d4e5f', url: `${P}quiz/a-1.json` },
		]
		schreibe('manifest.json', JSON.stringify(m))
		schreibe('quiz/a-1.json', '{"titel":"Quiz"}')
		const stand = await friereInhalteEin('trail', opt())
		const neu = `/board/inhalt/${stand}/`
		const geschrieben = JSON.parse(readFileSync(join(dir, stand, 'manifest.json'), 'utf8'))
		expect(geschrieben.frames[0].quiz[0].url).toBe(`${neu}quiz/a-1.json`)
		expect(readFileSync(join(dir, stand, 'quiz/a-1.json'), 'utf8')).toBe('{"titel":"Quiz"}')
	})

	it('nimmt den öffentlichen Leitfaden (leitfaden.url) mit und schreibt die URL um', async () => {
		const m = manifest({
			leitfaden: { oeffentlich: true, url: `${P}leitfaden-oeffentlich.json` },
		})
		schreibe('manifest.json', JSON.stringify(m))
		schreibe('leitfaden-oeffentlich.json', '{"version":2,"folien":[]}')
		const stand = await friereInhalteEin('trail', opt())
		const geschrieben = JSON.parse(readFileSync(join(dir, stand, 'manifest.json'), 'utf8'))
		expect(geschrieben.leitfaden).toEqual({
			oeffentlich: true,
			url: `/board/inhalt/${stand}/leitfaden-oeffentlich.json`,
		})
		expect(readFileSync(join(dir, stand, 'leitfaden-oeffentlich.json'), 'utf8')).toBe(
			'{"version":2,"folien":[]}',
		)
		// Ein späterer Import ändert die Quelle; der Stand behält den Leitfaden von damals
		schreibe('leitfaden-oeffentlich.json', '{"version":2,"folien":[{"neu":1}]}')
		expect(await friereInhalteEin('trail', opt())).toBe(stand)
		expect(readFileSync(join(dir, stand, 'leitfaden-oeffentlich.json'), 'utf8')).toBe(
			'{"version":2,"folien":[]}',
		)
	})

	it('liefert den eingefrorenen öffentlichen Leitfaden ohne Anmeldung aus', async () => {
		schreibe(
			'manifest.json',
			JSON.stringify(
				manifest({ leitfaden: { oeffentlich: true, url: `${P}leitfaden-oeffentlich.json` } }),
			),
		)
		schreibe('leitfaden-oeffentlich.json', '{"version":2,"folien":[]}')
		const stand = await friereInhalteEin('trail', opt())
		const app = express()
		app.use(createInhalteRouter({ dir }))
		const res = await request(app).get(`/board/inhalt/${stand}/leitfaden-oeffentlich.json`)
		expect(res.status).toBe(200)
		expect(res.headers['content-type']).toMatch(/^application\/json/)
		expect(res.body).toEqual({ version: 2, folien: [] })
	})

	it('kopiert beim zweiten Aufruf nicht erneut', async () => {
		const stand = await friereInhalteEin('trail', opt())
		const f = join(dir, stand, 'slides/b.html')
		writeFileSync(f, 'markiert')
		await friereInhalteEin('trail', opt())
		expect(readFileSync(f, 'utf8')).toBe('markiert')
	})

	it('gleichzeitige Läufe gehen nicht kaputt', async () => {
		const r = await Promise.all([1, 2, 3].map(() => friereInhalteEin('trail', opt())))
		expect(new Set(r).size).toBe(1)
		expect(readdirSync(dir)).toEqual([r[0]])
	})

	it('geändertes Manifest ergibt neuen Stand, der alte bleibt', async () => {
		const a = await friereInhalteEin('trail', opt())
		fixture(manifest({ zusatz: 1 }))
		const b = await friereInhalteEin('trail', opt())
		expect(b).not.toBe(a)
		expect(readdirSync(dir).sort()).toEqual([a, b].sort())
	})

	it('fehlende Datei: Fehler, kein Stand, kein Temp-Rest', async () => {
		rmSync(join(quelleDir, 'trail/assets/hg.png'))
		await expect(friereInhalteEin('trail', opt())).rejects.toThrow(/assets\/hg\.png/)
		expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
	})

	it('lehnt Pfade mit .. ab', async () => {
		fixture(manifest({ boese: `${P}../geheim.txt` }))
		await expect(friereInhalteEin('trail', opt())).rejects.toThrow(/Unzulässiger Pfad/)
		fixture(manifest({ boese: `${P}%2e%2e/geheim.txt` }))
		await expect(friereInhalteEin('trail', opt())).rejects.toThrow(/Unzulässiger Pfad/)
		expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
	})

	it('unbekanntes Modul', async () => {
		await expect(friereInhalteEin('../x', opt())).rejects.toThrow(/Unbekanntes Modul/)
	})

	it('liest über HTTP', async () => {
		const server = http.createServer((req, res) => {
			const p = decodeURIComponent((req.url ?? '').split('?')[0])
			const f = join(quelleDir, p.replace('/board-content/', ''))
			if (!existsSync(f) || p.includes('..')) {
				res.statusCode = 404
				return res.end()
			}
			res.end(readFileSync(f))
		})
		await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
		try {
			const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
			const viaHttp = await friereInhalteEin('trail', { quelle: httpQuelle(base), dir })
			const viaDir = await friereInhalteEin('trail', opt())
			expect(viaHttp).toBe(viaDir)
			rmSync(join(quelleDir, 'trail/docs/a-1.txt'))
			fixture(manifest({ z: 2 }))
			rmSync(join(quelleDir, 'trail/docs/a-1.txt'))
			await expect(friereInhalteEin('trail', { quelle: httpQuelle(base), dir })).rejects.toThrow(
				/404/,
			)
		} finally {
			server.close()
		}
	})

	it('standardQuelle: INHALT_BASE_URL, Verzeichnis, sonst HTTP', async () => {
		const aufrufe: string[] = []
		const orig = globalThis.fetch
		globalThis.fetch = (async (u: string) => {
			aufrufe.push(String(u))
			return new Response('{}')
		}) as typeof fetch
		try {
			await standardQuelle({ INHALT_BASE_URL: 'http://a/' }, quelleDir).lies(
				'trail',
				'manifest.json',
			)
			await standardQuelle({}, join(root, 'gibtsnicht')).lies('trail', 'manifest.json')
			expect(await standardQuelle({}, quelleDir).lies('trail', 'slides/b.html')).toEqual(
				Buffer.from('<p>b</p>'),
			)
		} finally {
			globalThis.fetch = orig
		}
		expect(aufrufe).toEqual([
			'http://a/board-content/trail/manifest.json',
			'http://web:8080/board-content/trail/manifest.json',
		])
	})
})

describe('Dateien zum Herunterladen (ContentDoc art datei)', () => {
	/** CSV mit BOM, Umlauten und CRLF, dazu Bytes, die kein UTF-8 sind (wie in einer xlsx) */
	const CSV = Buffer.from('\ufeffName;Ort\r\nMüller;Köln\r\n', 'utf8')
	const XLSX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe, 0x80, 0x0a])
	const MD = Buffer.from(`# Notiz\n\nVerweis ${P}docs/a-1.txt bleibt im Text\n`, 'utf8')
	const dateiDocs = [
		{ titel: 'T', url: `${P}docs/a-1.txt` },
		{
			titel: 'Kunden',
			url: `${P}docs/a-2.csv`,
			art: 'datei',
			dateiname: 'kunden.csv',
			bytes: CSV.length,
		},
		{
			titel: 'Vorlage',
			url: `${P}docs/a-3.xlsx`,
			art: 'datei',
			dateiname: 'Vorlage 2026.xlsx',
			bytes: XLSX.length,
		},
		{
			titel: 'Notiz',
			url: `${P}docs/a-4.md`,
			art: 'datei',
			dateiname: 'notiz.md',
			bytes: MD.length,
		},
	]

	beforeEach(() => {
		const m = manifest()
		m.frames[0].kopiertexte = dateiDocs
		fixture(m)
		schreibe('docs/a-2.csv', CSV)
		schreibe('docs/a-3.xlsx', XLSX)
		schreibe('docs/a-4.md', MD)
	})

	it('kopiert sie Byte für Byte, schreibt nur die URL im Manifest um, dateiname bleibt', async () => {
		const stand = await friereInhalteEin('trail', opt())
		const neu = `/board/inhalt/${stand}/`
		const m = JSON.parse(readFileSync(join(dir, stand, 'manifest.json'), 'utf8'))
		expect(m.frames[0].kopiertexte).toEqual(
			dateiDocs.map((d) => ({ ...d, url: d.url.replace(P, neu) })),
		)
		expect(readFileSync(join(dir, stand, 'docs/a-2.csv'))).toEqual(CSV)
		expect(readFileSync(join(dir, stand, 'docs/a-3.xlsx'))).toEqual(XLSX)
		// Text in Dateien wird nicht umgeschrieben (nur Folien-HTML)
		expect(readFileSync(join(dir, stand, 'docs/a-4.md'))).toEqual(MD)
	})

	it('liefert sie unverändert mit passendem Content-Type aus', async () => {
		const stand = await friereInhalteEin('trail', opt())
		const app = express()
		app.use(createInhalteRouter({ dir }))
		const roh = (r: request.Request) =>
			r.buffer(true).parse((res, cb) => {
				const teile: Buffer[] = []
				res.on('data', (c: Buffer) => teile.push(c))
				res.on('end', () => cb(null, Buffer.concat(teile)))
			})
		const csv = await roh(request(app).get(`/board/inhalt/${stand}/docs/a-2.csv`))
		expect(csv.status).toBe(200)
		// text is never served as a type a browser would act on (inhalt-types.ts); the board downloads it with `download`
		expect(csv.headers['content-type']).toBe('text/plain; charset=utf-8')
		expect(csv.body).toEqual(CSV)
		const xlsx = await roh(request(app).get(`/board/inhalt/${stand}/docs/a-3.xlsx`))
		expect(xlsx.headers['content-type']).toBe(
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		)
		expect(xlsx.body).toEqual(XLSX)
		const md = await request(app).get(`/board/inhalt/${stand}/docs/a-4.md`)
		expect(md.headers['content-type']).toBe('text/plain; charset=utf-8')
		expect(md.headers['x-content-type-options']).toBe('nosniff')
	})

	it('fehlt eine Datei, entsteht kein Stand', async () => {
		rmSync(join(quelleDir, 'trail/docs/a-3.xlsx'))
		await expect(friereInhalteEin('trail', opt())).rejects.toThrow(/docs\/a-3\.xlsx/)
		expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
	})
})

describe('Auslieferung', () => {
	let stand: string
	let app: express.Express
	beforeEach(async () => {
		stand = await friereInhalteEin('trail', opt())
		app = express()
		app.use(createInhalteRouter({ dir }))
	})

	it('liefert Datei unveränderlich und ohne Anmeldung', async () => {
		const res = await request(app).get(`/board/inhalt/${stand}/slides/b.html`)
		expect(res.status).toBe(200)
		expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable')
		// a slide is fetched as text, never opened as a page: plain text, with the sandbox policy
		expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
		expect(res.headers['x-content-type-options']).toBe('nosniff')
		expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
		expect(res.headers['cross-origin-resource-policy']).toBe('same-origin')
		const m = await request(app).get(`/board/inhalt/${stand}/manifest.json`)
		expect(m.headers['content-type']).toMatch(/application\/json/)
		const img = await request(app).get(`/board/inhalt/${stand}/assets/bild%20eins.png`)
		expect(img.status).toBe(200)
		expect(img.headers['content-type']).toBe('image/png')
	})

	it('404 bei Unbekanntem, Verzeichnis, Traversal, falschem Stand', async () => {
		const s = `/board/inhalt/${stand}`
		for (const u of [
			`${s}/nichts.html`,
			`${s}/slides`,
			`${s}/slides/`,
			`${s}/../../x`,
			`${s}/%2e%2e/%2e%2e/users.json`,
			`${s}/slides%2f..%2fmanifest.json`,
			`${s}/slides%5cb.html`,
			`/board/inhalt/trail@000000000000/manifest.json`,
			`/board/inhalt/..%2fx/manifest.json`,
			`/board/inhalt/${stand.toUpperCase()}/manifest.json`,
			`/board/inhalt/${stand}x/manifest.json`,
		]) {
			const res = await request(app).get(u)
			expect(res.status, u).toBe(404)
		}
	})

	it('404 bei Symlink aus dem Stand heraus', async () => {
		writeFileSync(join(root, 'geheim.txt'), 'geheim')
		symlinkSync(join(root, 'geheim.txt'), join(dir, stand, 'link.txt'))
		symlinkSync(root, join(dir, stand, 'linkdir'))
		expect((await request(app).get(`/board/inhalt/${stand}/link.txt`)).status).toBe(404)
		expect((await request(app).get(`/board/inhalt/${stand}/linkdir/geheim.txt`)).status).toBe(404)
	})
})
