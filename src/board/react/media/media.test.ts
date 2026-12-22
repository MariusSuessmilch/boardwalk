import { describe, expect, it, vi } from 'vitest'
import { FILE_BASE_W } from '../shapes/file'
import { PAGE_UNIT } from '../../core'
import type { ShapeOf } from '../../core'
import { setup } from '../editor/test-utils'
import { pruefeDatei } from './dateien'
import { downloadUrl } from './download'
import { isAllowedEmbedUrl, safeAssetSrc, toEmbed } from './embeds'
import { VIDEO_BAR_HEIGHT } from '../shapes/media'
import { shrinkTo } from './image-prep'
import { fitToView, insertFiles, lesAnfang, type MediaDeps, type UploadOptionen } from './insert'
import { installMediaInput } from './install'
import { UploadError } from './upload'
import { UPLOAD_FEHLER_MS, uploadsFor } from './uploads'

const HASH = 'a'.repeat(64)
const ASSET = `/board/assets/k1/${HASH}.png`

const png = (name = 'bild.png') =>
	new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' })
const pdf = () => new File(['%PDF-1.4'], 'skript.pdf', { type: 'application/pdf' })

function deps(): MediaDeps & { notes: string[] } {
	const notes: string[] = []
	return {
		notes,
		upload: vi.fn(async (f: Blob, o: UploadOptionen) => ({
			url: `/board/assets/k1/${'a'.repeat(64)}.${f.type === 'application/pdf' ? 'pdf' : o.endung === 'jpeg' ? 'jpg' : o.endung}`,
			bytes: f.size,
		})),
		prepareImage: vi.fn(async (file: File) => ({
			file,
			natural: { w: 300, h: 150 },
			preview: null,
		})),
		prepareVideo: vi.fn(async () => ({ natural: { w: 1280, h: 720 } })),
		lesAnfang,
		notify: (m: string) => notes.push(m),
	}
}

/** Editor mit (Schein-)Presence: Uploads gehen an den Server statt an Object-URLs. */
function connected(role: 'teilnehmer' | 'trainer' = 'teilnehmer') {
	const ctx = setup(role)
	Object.defineProperty(ctx.editor, 'presence', { get: () => ({}) })
	return ctx
}

describe('Embed-Links', () => {
	it('erkennt YouTube in allen Formen samt Startzeit', () => {
		const id = 'dQw4w9WgXcQ'
		for (const url of [
			`https://www.youtube.com/watch?v=${id}`,
			`https://youtube.com/watch?v=${id}&list=x`,
			`https://youtu.be/${id}`,
			`https://www.youtube.com/shorts/${id}`,
			`https://m.youtube.com/watch?v=${id}`,
			`https://www.youtube.com/embed/${id}`,
		]) {
			expect(toEmbed(url)?.url).toBe(`https://www.youtube.com/embed/${id}`)
		}
		expect(toEmbed(`https://youtu.be/${id}?t=90`)?.url).toBe(
			`https://www.youtube.com/embed/${id}?start=90`,
		)
		expect(toEmbed(`https://www.youtube.com/watch?v=${id}&t=1m30s`)?.url).toContain('start=90')
	})

	it('macht aus Drive-Datei-Links die einbettbare /preview-Form', () => {
		const fileId = '1AbCdEfGhIjKlMnOpQrStUvWxYz'
		expect(toEmbed(`https://drive.google.com/file/d/${fileId}/view?usp=sharing`)).toMatchObject({
			url: `https://drive.google.com/file/d/${fileId}/preview`,
			label: 'Google Drive',
		})
		expect(toEmbed(`https://drive.google.com/open?id=${fileId}`)?.url).toContain('/preview')
	})

	it('lehnt alles andere ab und lässt nur Player-URLs ins iframe', () => {
		expect(toEmbed('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull()
		expect(toEmbed('javascript:alert(1)')).toBeNull()
		expect(toEmbed('kein link')).toBeNull()
		expect(isAllowedEmbedUrl('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe(true)
		expect(isAllowedEmbedUrl('https://evil.example/embed')).toBe(false)
	})
})

describe('Asset-Quellen (Bilder, PDFs)', () => {
	const origin = 'https://board.example'
	const check = (src: unknown, allowBlob = false) => safeAssetSrc(src, { origin, allowBlob })

	it('lässt nur eigene Assets derselben Origin durch, als normalisierten Pfad', () => {
		expect(check(ASSET)).toBe(ASSET)
		expect(check(`${origin}${ASSET}`)).toBe(ASSET)
		for (const ext of ['png', 'jpg', 'gif', 'webp', 'pdf']) {
			expect(check(`/board/assets/kurs_1-a/${HASH}.${ext}`)).not.toBeNull()
		}
	})

	it('lehnt Traversal, fremde Origins, javascript:, data: und alles außerhalb des Dateischemas ab', () => {
		for (const src of [
			'/board/assets/../../auth/invite?token=angreifer',
			'/board/assets/%2e%2e/%2e%2e/auth/invite',
			'/board/assets/..%2f..%2fauth/invite',
			`/board/assets/k1/${HASH}.png/../../../auth/logout`,
			`https://tracker.example/board/assets/k1/${HASH}.png`,
			`//tracker.example/board/assets/k1/${HASH}.png`,
			`\\\\tracker.example\\board\\assets\\k1\\${HASH}.png`,
			`http://board.example/board/assets/k1/${HASH}.png`,
			'javascript:alert(1)',
			`data:image/png;base64,iVBORw0KGgo=`,
			`${ASSET}?token=x`,
			`${ASSET}#x`,
			`/board/assets/k1/${HASH.toUpperCase()}.png`,
			`/board/assets/k1/${HASH.slice(1)}.png`,
			`/board/assets/k1/${HASH}.svg`,
			`/board/assets/k1/${HASH}.html`,
			`/board/assets/k.1/${HASH}.png`,
			`/board/assets/${HASH}.png`,
			'/board/assets/',
			'',
			42,
			undefined,
		]) {
			expect(check(src), String(src)).toBeNull()
		}
	})

	it('Object-URLs nur im Dev-Modus und nur von der eigenen Origin', () => {
		const blob = `blob:${origin}/0b6c3f2e-1111-4a4a-8888-123456789abc`
		expect(check(blob, true)).toBe(blob)
		expect(check(blob, false)).toBeNull()
		expect(check('blob:https://evil.example/0b6c3f2e-1111-4a4a-8888-123456789abc', true)).toBeNull()
	})
})

describe('Asset-Quellen je Gruppe', () => {
	const origin = 'https://board.example'
	it('gruppen: text nimmt .csv, bild nicht; ohne gruppen bleiben .svg und .html abgelehnt', () => {
		const csv = `/board/assets/k1/${HASH}.csv`
		expect(safeAssetSrc(csv, { origin, allowBlob: false, gruppen: ['text'] })).toBe(csv)
		expect(safeAssetSrc(csv, { origin, allowBlob: false, gruppen: ['bild'] })).toBeNull()
		expect(safeAssetSrc(csv, { origin, allowBlob: false })).toBeNull()
		for (const ext of ['svg', 'html']) {
			expect(
				safeAssetSrc(`/board/assets/k1/${HASH}.${ext}`, { origin, allowBlob: false }),
			).toBeNull()
		}
		const mp4 = `/board/assets/k1/${HASH}.mp4`
		expect(safeAssetSrc(mp4, { origin, allowBlob: false, gruppen: ['video'] })).toBe(mp4)
		expect(safeAssetSrc(mp4, { origin, allowBlob: false })).toBeNull()
	})

	it('json wird nicht mit js verwechselt, Endungen außerhalb der Tabelle fallen durch', () => {
		const json = `/board/assets/k1/${HASH}.json`
		expect(safeAssetSrc(json, { origin, allowBlob: false, gruppen: ['text'] })).toBe(json)
		for (const ext of ['exe', 'jpeg', 'svgz', 'PNG']) {
			expect(
				safeAssetSrc(`/board/assets/k1/${HASH}.${ext}`, {
					origin,
					allowBlob: false,
					gruppen: ['bild', 'pdf', 'video', 'text', 'office'],
				}),
				ext,
			).toBeNull()
		}
	})
})

describe('Download-URL', () => {
	it('hängt den Namen kodiert an die geprüfte Quelle (Umlaute, Leerzeichen)', () => {
		expect(downloadUrl(`/board/assets/k1/${HASH}.csv`, 'Übersicht März.csv')).toBe(
			`/board/assets/k1/${HASH}.csv?download=${encodeURIComponent('Übersicht März.csv')}`,
		)
	})

	it('ohne Namen der Standardname der Gruppe, Endung wird an die Ablage angepasst', () => {
		expect(downloadUrl(ASSET, undefined)).toBe(`${ASSET}?download=Bild.png`)
		expect(downloadUrl(ASSET, 'foto.jpeg')).toBe(`${ASSET}?download=foto.png`)
		expect(downloadUrl(`/board/assets/k1/${HASH}.pdf`, undefined)).toContain(
			'?download=Dokument.pdf',
		)
	})

	it('Object-URLs bleiben unverändert, ungültige Quellen ergeben null', () => {
		const blob = `blob:${globalThis.location?.origin ?? 'http://localhost'}/0b6c3f2e-1111-4a4a-8888-123456789abc`
		expect(downloadUrl(blob, 'x.png')).toBe(blob)
		for (const bad of [
			'javascript:alert(1)',
			'https://evil.example/x.png',
			`${ASSET}?x=1`,
			'',
			42,
		]) {
			expect(downloadUrl(bad, 'x.png'), String(bad)).toBeNull()
		}
	})
})

describe('pruefeDatei', () => {
	const file = (name: string, type: string, size = 10) =>
		new File([new Uint8Array(size)], name, { type })

	it('nimmt erlaubte Arten, die Endung kommt vor dem MIME-Typ', () => {
		expect(pruefeDatei(file('skript.ts', 'video/mp2t'))).toMatchObject({
			endung: 'ts',
			art: { gruppe: 'text' },
		})
		expect(pruefeDatei(file('Screenshot', 'image/png'))).toMatchObject({ endung: 'png' })
	})

	it('.exe: Meldung mit „Erlaubt sind“', () => {
		const r = pruefeDatei(file('setup.exe', 'application/x-msdownload'))
		expect(r).toHaveProperty('meldung')
		expect((r as { meldung: string }).meldung).toMatch(/Erlaubt sind/)
	})

	it('60 MB .mp4 → „höchstens 50 MB“, 0 Bytes → „ist leer“', () => {
		const big = { name: 'film.mp4', type: 'video/mp4', size: 60 * 1024 * 1024 } as File
		expect((pruefeDatei(big) as { meldung: string }).meldung).toMatch(/höchstens 50 MB/)
		expect((pruefeDatei(file('leer.txt', 'text/plain', 0)) as { meldung: string }).meldung).toMatch(
			/ist leer/,
		)
	})
})

describe('Große Fotos', () => {
	const MIB = 1024 * 1024
	const foto = (size: number) => ({ name: 'foto.jpg', type: 'image/jpeg', size }) as File

	it('pruefeDatei: ein 25-MB-Bild geht durch, über 100 MB nicht', () => {
		expect(pruefeDatei(foto(25 * MIB))).toMatchObject({ endung: 'jpg', art: { gruppe: 'bild' } })
		expect((pruefeDatei(foto(101 * MIB)) as { meldung: string }).meldung).toMatch(/höchstens 20 MB/)
		expect(pruefeDatei(foto(0))).toHaveProperty('meldung')
	})

	it('25-MB-Foto: prepareImage verkleinert, der Upload läuft', async () => {
		const { editor, store } = connected()
		const d = deps()
		const klein = new Blob(['klein'], { type: 'image/webp' })
		d.prepareImage = vi.fn(async () => ({
			file: klein,
			natural: { w: 6000, h: 4000 },
			preview: null,
		}))
		const gross = new File([new Uint8Array(25 * MIB)], 'foto.jpg', { type: 'image/jpeg' })
		const [id] = await insertFiles(editor, [gross], { x: 0, y: 0 }, d)
		expect(id).toBeDefined()
		expect(d.upload).toHaveBeenCalledWith(klein, expect.objectContaining({ endung: 'webp' }))
		expect(store.get(id)?.type).toBe('image')
		expect(d.notes).toEqual([])
	})

	it('vorbereitetes Bild über 20 MB: abgelehnt mit der bisherigen Meldung, kein Upload', async () => {
		const { editor, store } = connected()
		const d = deps()
		const noch = new Blob([new Uint8Array(21 * MIB)], { type: 'image/png' })
		d.prepareImage = vi.fn(async () => ({
			file: noch,
			natural: { w: 1000, h: 1000 },
			preview: null,
		}))
		const ids = await insertFiles(editor, [png('riesig.png')], { x: 0, y: 0 }, d)
		expect(ids).toEqual([])
		expect(d.upload).not.toHaveBeenCalled()
		expect(store.getAll()).toHaveLength(0)
		const [u] = uploadsFor(editor).list()
		expect(u.zustand).toBe('fehler')
		expect(u.meldung).toMatch(/höchstens 20 MB/)
	})
})

describe('Einfügen von Dateien', () => {
	const csv = (name = 'liste.csv') => new File(['a;b\n1;2\n'], name, { type: 'text/csv' })
	const mp4 = (size = 100) => new File([new Uint8Array(size)], 'film.mp4', { type: 'video/mp4' })

	it('Bild: Upload, Seitenverhältnis wie das Original, mittig am Punkt, begrenzt auf den Ausschnitt', async () => {
		const { editor, store } = connected()
		const d = deps()
		const [id] = await insertFiles(editor, [png()], { x: 1000, y: 800 }, d)
		const image = store.get(id) as ShapeOf<'image'>
		expect(d.upload).toHaveBeenCalledOnce()
		expect(image.props.src).toMatch(/^\/board\/assets\/k1\//)
		expect(image.props).toMatchObject({ name: 'bild.png', bytes: 4 })
		expect(image.props.w / image.props.h).toBeCloseTo(2)
		expect(image.props.w).toBeCloseTo(300 * PAGE_UNIT)
		expect(image.x + image.props.w / 2).toBeCloseTo(1000)
		expect(editor.state.selectedIds).toEqual([id])

		const big = fitToView({ w: 8000, h: 4000 }, { x: 0, y: 0, w: 1000, h: 1000 })
		expect(big.w).toBeCloseTo(500)
		expect(big.h).toBeCloseTo(250)
	})

	it('Bild über 2000 px: lädt die verkleinerte Fassung und die Vorschau hoch, Größe nach dem Original', async () => {
		const { editor, store } = connected()
		const d = deps()
		const main = new Blob(['klein'], { type: 'image/webp' })
		const preview = new Blob(['vorschau'], { type: 'image/webp' })
		d.prepareImage = vi.fn(async () => ({ file: main, natural: { w: 2880, h: 1800 }, preview }))
		let n = 0
		d.upload = vi.fn(async (b: Blob) => ({
			url: `/board/assets/k1/${String(++n).repeat(64)}.webp`,
			bytes: b.size,
		}))
		const [id] = await insertFiles(editor, [png('screenshot.png')], { x: 0, y: 0 }, d)
		const image = store.get(id) as ShapeOf<'image'>
		expect(d.upload).toHaveBeenNthCalledWith(1, main, expect.objectContaining({ endung: 'webp' }))
		expect(d.upload).toHaveBeenNthCalledWith(
			2,
			preview,
			expect.objectContaining({ endung: 'webp' }),
		)
		expect(image.props.src).toBe(`/board/assets/k1/${'1'.repeat(64)}.webp`)
		expect(image.props.previewSrc).toBe(`/board/assets/k1/${'2'.repeat(64)}.webp`)
		expect(image.props.name).toBe('screenshot.png')
		expect(image.props.w / image.props.h).toBeCloseTo(2880 / 1800)
	})

	it('scheitert nur die Vorschau (z. B. Upload-Grenze), kommt das Bild ohne Vorschau', async () => {
		const { editor, store } = connected()
		const d = deps()
		const preview = new Blob(['vorschau'], { type: 'image/webp' })
		d.prepareImage = vi.fn(async (file: File) => ({ file, natural: { w: 800, h: 600 }, preview }))
		d.upload = vi.fn(async (f: Blob) => {
			if (f === preview) throw new Error('429')
			return { url: ASSET, bytes: 4 }
		})
		const [id] = await insertFiles(editor, [png()], { x: 0, y: 0 }, d)
		const image = store.get(id) as ShapeOf<'image'>
		expect(image.props.src).toBe(ASSET)
		expect(image.props).not.toHaveProperty('previewSrc')
		expect(d.notes).toEqual([])
	})

	it('shrinkTo: längste Seite auf das Maß, im Seitenverhältnis; kleine Bilder bleiben', () => {
		expect(shrinkTo({ w: 2880, h: 1800 }, 2000)).toEqual({ w: 2000, h: 1250 })
		expect(shrinkTo({ w: 1800, h: 2880 }, 400)).toEqual({ w: 250, h: 400 })
		expect(shrinkTo({ w: 320, h: 160 }, 400)).toBeNull()
		expect(shrinkTo({ w: 2000, h: 10 }, 2000)).toBeNull()
	})

	it('PDF dürfen alle mit Schreibrecht einfügen, auch Teilnehmer', async () => {
		const tn = connected('teilnehmer')
		const d = deps()
		const [id] = await insertFiles(tn.editor, [pdf()], { x: 0, y: 0 }, d)
		expect(tn.store.get(id)).toMatchObject({
			type: 'pdf-viewer',
			props: { page: 1, name: 'skript.pdf', bytes: 8 },
		})
		expect(d.notes).toEqual([])
		const tr = connected('trainer')
		const [id2] = await insertFiles(tr.editor, [pdf()], { x: 0, y: 0 }, deps())
		expect(tr.store.get(id2)).toMatchObject({ type: 'pdf-viewer', props: { page: 1 } })
	})

	it('CSV: Upload mit endung csv, file-Shape mit Name und Größe, Höhe nach dem Inhalt', async () => {
		const { editor, store } = connected()
		const d = deps()
		const [id] = await insertFiles(
			editor,
			[csv('Teilnehmerliste März.csv')],
			{ x: 2000, y: 1500 },
			d,
		)
		expect(d.upload).toHaveBeenCalledWith(
			expect.any(File),
			expect.objectContaining({ endung: 'csv' }),
		)
		const file = store.get(id) as ShapeOf<'file'>
		expect(file.type).toBe('file')
		// zwei Zeilen: Kopf 240 + Vorschau-Mindesthöhe 200
		expect(file.props).toMatchObject({ name: 'Teilnehmerliste März.csv', w: 1536, h: 704 })
		expect(file.props.src).toMatch(/\.csv$/)
		expect(file.props.bytes).toBeGreaterThan(0)
		expect(file.x + file.props.w / 2).toBeCloseTo(2000)
	})

	it('Höhe der Datei-Karte folgt den Zeilen der Vorschau', async () => {
		const { editor, store } = connected()
		const hoehe = async (name: string, inhalt: string) => {
			const [id] = await insertFiles(
				editor,
				[new File([inhalt], name)],
				{ x: 2000, y: 1500 },
				deps(),
			)
			// im Grundmaß der Karte
			const { w, h } = (store.get(id) as ShapeOf<'file'>).props
			return Math.round((h * FILE_BASE_W) / w)
		}
		const zeilen = (n: number) => Array.from({ length: n }, (_, i) => `z${i}`).join('\n')
		// Text: 80 + n · 34 über dem Kopf von 240, mindestens 200
		expect(await hoehe('a.py', zeilen(1))).toBe(440)
		expect(await hoehe('a.py', zeilen(10) + '\n')).toBe(240 + 80 + 10 * 34)
		expect(await hoehe('a.py', zeilen(14))).toBe(240 + 80 + 14 * 34)
		// mehr als 14 Zeilen: volle Höhe wie bisher
		expect(await hoehe('a.py', zeilen(15))).toBe(800)
		expect(await hoehe('leer.txt', '\n')).toBe(440)
		// CSV: höchstens 8 Zeilen, danach volle Höhe
		expect(await hoehe('t.csv', 'a;b\n' + zeilen(5).replace(/z/g, '1;'))).toBe(240 + 80 + 6 * 49)
		expect(await hoehe('t.csv', zeilen(8).replace(/z/g, 'x;'))).toBe(240 + 80 + 8 * 49)
		expect(await hoehe('t.csv', zeilen(9).replace(/z/g, 'x;'))).toBe(800)
		// Datei länger als der gelesene Anfang: volle Höhe
		expect(await hoehe('gross.txt', 'x\n'.repeat(40000))).toBe(800)
	})

	it('Lesefehler beim Anfang: Karte bleibt voll hoch', async () => {
		const { editor, store } = connected()
		const d = deps()
		d.lesAnfang = vi.fn(async () => {
			throw new Error('nein')
		})
		const [id] = await insertFiles(editor, [csv()], { x: 2000, y: 1500 }, d)
		expect((store.get(id) as ShapeOf<'file'>).props.h).toBe(1280)
	})

	it('Office-Karte ist niedriger (1536 × 499), mp4 wird zu einer video-Shape', async () => {
		const { editor, store } = connected()
		const docx = new File([new Uint8Array(10)], 'Konzept.docx')
		const [a, b] = await insertFiles(editor, [docx, mp4()], { x: 2000, y: 1500 }, deps())
		const { w, h } = (store.get(a) as ShapeOf<'file'>).props
		expect([w, Math.round(h)]).toEqual([1536, 499])
		const video = store.get(b) as ShapeOf<'video'>
		expect(video.type).toBe('video')
		expect(video.props).toMatchObject({ name: 'film.mp4', bytes: 100 })
		// 16:9 aus den Metadaten, Bildbreite mindestens begrenzt auf 1600
		expect(video.props.w).toBeLessThanOrEqual(1600)
		expect(video.props.h).toBeCloseTo(video.props.w / (16 / 9) + VIDEO_BAR_HEIGHT)
		expect(editor.state.selectedIds).toEqual([a, b])
	})

	it('Video ohne Metadaten: 16:9', async () => {
		const { editor, store } = connected()
		const d = deps()
		d.prepareVideo = vi.fn(async () => ({ natural: null }))
		const [id] = await insertFiles(editor, [mp4()], { x: 0, y: 0 }, d)
		const v = store.get(id) as ShapeOf<'video'>
		expect(v.props.h - VIDEO_BAR_HEIGHT).toBeCloseTo(v.props.w * (9 / 16))
	})

	it('abgelehnt: .exe und zu großes Video ergeben keinen Upload und eine Meldung, bei zweien „(dazu 1 weitere)“', async () => {
		const { editor, store } = connected()
		const d = deps()
		const exe = new File(['MZ'], 'setup.exe', { type: 'application/x-msdownload' })
		await insertFiles(editor, [exe], { x: 0, y: 0 }, d)
		expect(d.notes).toHaveLength(1)
		expect(d.notes[0]).toMatch(/Erlaubt sind/)
		const gross = { name: 'film.mp4', type: 'video/mp4', size: 60 * 1024 * 1024 } as File
		await insertFiles(editor, [gross], { x: 0, y: 0 }, d)
		expect(d.notes[1]).toMatch(/höchstens 50 MB/)
		await insertFiles(editor, [exe, gross], { x: 0, y: 0 }, d)
		expect(d.notes).toHaveLength(3)
		expect(d.notes[2]).toMatch(/\(dazu 1 weitere\)$/)
		expect(d.upload).not.toHaveBeenCalled()
		expect(store.getAll()).toHaveLength(0)
		expect(uploadsFor(editor).list()).toEqual([])
	})

	it('nur lesend: nichts', async () => {
		const { editor, store } = connected()
		editor.state.readOnly = true
		const d = deps()
		expect(await insertFiles(editor, [png(), csv()], { x: 0, y: 0 }, d)).toEqual([])
		expect(d.upload).not.toHaveBeenCalled()
		expect(d.notes).toEqual([])
		expect(store.getAll()).toHaveLength(0)
	})

	it('Platzhalter während des Uploads mit Name und Anteil, danach weg', async () => {
		const { editor } = connected()
		const d = deps()
		let weiter!: (h: { url: string; bytes: number }) => void
		let progress!: (a: number) => void
		d.upload = vi.fn(
			(_b: Blob, o: UploadOptionen) =>
				new Promise((resolve) => {
					progress = o.onProgress!
					weiter = resolve
				}),
		) as unknown as MediaDeps['upload']
		const done = insertFiles(editor, [csv('Teilnehmerliste.csv')], { x: 100, y: 100 }, d)
		const uploads = uploadsFor(editor)
		expect(uploads.list()).toHaveLength(1)
		expect(uploads.list()[0]).toMatchObject({ name: 'Teilnehmerliste.csv', zustand: 'vorbereiten' })
		await vi.waitFor(() => expect(d.upload).toHaveBeenCalled())
		progress(0.4)
		expect(uploads.list()[0]).toMatchObject({ zustand: 'laedt', anteil: 0.4 })
		weiter({ url: `/board/assets/k1/${'a'.repeat(64)}.csv`, bytes: 9 })
		await done
		expect(uploads.list()).toEqual([])
	})

	it('Upload-Fehler: Platzhalter zeigt die Meldung und verschwindet nach 6000 ms', async () => {
		vi.useFakeTimers()
		try {
			const { editor, store } = connected()
			const d = deps()
			d.upload = vi.fn(async () => {
				throw new UploadError(
					'„liste.csv“ ist keine gültige Textdatei (UTF-8).',
					'inhalt-passt-nicht',
				)
			})
			expect(await insertFiles(editor, [csv()], { x: 0, y: 0 }, d)).toEqual([])
			expect(store.getAll()).toHaveLength(0)
			const [u] = uploadsFor(editor).list()
			expect(u).toMatchObject({ zustand: 'fehler', meldung: expect.stringContaining('UTF-8') })
			vi.advanceTimersByTime(UPLOAD_FEHLER_MS - 1)
			expect(uploadsFor(editor).list()).toHaveLength(1)
			vi.advanceTimersByTime(1)
			expect(uploadsFor(editor).list()).toEqual([])
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('Einfügen aus der Zwischenablage', () => {
	function fakeDocument() {
		const target = new EventTarget() as EventTarget & { querySelector: () => null }
		target.querySelector = () => null
		return target as unknown as Document
	}

	function pasteEvent(data: { files?: File[]; text?: string }) {
		const event = new Event('paste', { cancelable: true })
		Object.defineProperty(event, 'clipboardData', {
			value: {
				files: data.files ?? [],
				items: [],
				getData: (type: string) => (type === 'text/plain' ? (data.text ?? '') : ''),
			},
		})
		return event
	}

	it('Bild aus der Zwischenablage → Upload und Bild am Zeiger', async () => {
		const { editor, store } = connected()
		const d = deps()
		const doc = fakeDocument()
		const uninstall = installMediaInput(editor, d, doc)
		editor.lastPagePoint = { x: 700, y: 700 }
		const event = pasteEvent({ files: [png()] })
		doc.dispatchEvent(event)
		expect(event.defaultPrevented).toBe(true)
		await vi.waitFor(() => expect(store.getAll()).toHaveLength(1))
		expect(store.getAll()[0].type).toBe('image')
		uninstall()
	})

	it('YouTube-Link → Embed; anderer Text → Text, je Zeile ein Absatz; Vimeo-Link → Text mit Hinweis', () => {
		const { editor, store } = connected()
		const doc = fakeDocument()
		const d = deps()
		installMediaInput(editor, d, doc)
		const yt = pasteEvent({ text: 'https://youtu.be/dQw4w9WgXcQ' })
		doc.dispatchEvent(yt)
		expect(yt.defaultPrevented).toBe(true)
		const [embed] = store.getAll() as ShapeOf<'embed'>[]
		expect(embed.props.url).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ')

		const plain = pasteEvent({ text: 'Hallo\nWelt' })
		doc.dispatchEvent(plain)
		expect(plain.defaultPrevented).toBe(true)
		expect(store.getAll().map((s) => s.type)).toEqual(['embed', 'text'])
		expect(d.notes).toEqual([])

		doc.dispatchEvent(pasteEvent({ text: 'https://vimeo.com/76979871' }))
		doc.dispatchEvent(pasteEvent({ text: 'x'.repeat(5001) }))
		expect(store.getAll()).toHaveLength(3)
		expect(d.notes).toHaveLength(2)
	})
})
