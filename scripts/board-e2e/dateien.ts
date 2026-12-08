/**
 * Browser-Ende-zu-Ende-Test „Dateien aufs Board legen“ (Ablegen, Vorschau, Herunterladen, Ablehnung, Video), Trainer
 * und Gast im selben Kurs-Board des Testkurses `sample` (Arbeitsfläche „Work area“, Folie 5), dazu ein Freelancer in
 * der Vorlage von `sample` (nur lesend), siehe tests/content/.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/dateien.ts [--port 5864] [--sync-port 3464] [--headed]
 *
 * Das Skript startet über scripts/board-e2e/lib/board.ts einen eigenen Sync-Server und Vite (temporäres Datenverzeichnis,
 * Testinhalt, nie Port 5173) und beendet sie am Ende. Der Trainer öffnet das Kurs-Board mit `?board=`, der Gast kommt
 * über den Gruppenlink, der Freelancer öffnet `?vorlage=sample`.
 *
 * Prüft in einem frischen Kurs-Board:
 *   1. Ablege-Rahmen beim Ziehen einer Datei, weg beim Verlassen; für nur Lesende nie
 *   2. Hochladen gedrosselt: Platzhalter mit Name und Fortschritt
 *   3. Gast legt CSV, HTML, Python, DOCX, PDF, Bild, WebM und MP4 ab: richtige Shape-Art, Trainer sieht sie
 *   4. Vorschau: CSV als Tabelle, HTML als Text (kein Skript, kein iframe); Karte so hoch wie der Inhalt
 *   5. Herunterladen je Art mit dem ursprünglichen Namen und gleichem Inhalt (auch Bild, PDF, Video)
 *   6. Datei-URL direkt: nie als Seite (text/plain bzw. Anhang, nosniff, CSP sandbox)
 *   7. PDF-Betrachter und Bild laufen trotz CSP-Kopfzeile; WebM spielt (Range), MP4 nur Hoch- und Herunterladen
 *   8. Ablehnung: .exe, zu große Datei (kein Upload), Windows-1252-CSV (Tipp zu UTF-8)
 *   9. Nach dem Neuladen liegen alle Dateien noch da
 * Screenshots nach reports/board-e2e/<Zeit>-dateien-*.png. Exit-Code 1 bei Fehlschlag.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoardWith,
	startStack,
	stopStack,
	type OpenBoard,
	type OpenWithOptions,
	type Stack,
} from './lib/board'

/** Dev-Handgriff der Seite (nur im Browser-Kontext von page.evaluate nutzbar). */
type DevWindow = { __board?: BoardDevHandle }

interface Args {
	port: number
	syncPort: number
	headed: boolean
}

function parseArgs(argv: string[]): Args {
	const args: Args = { port: 5864, syncPort: 3464, headed: false }
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--sync-port') args.syncPort = Number(argv[++i])
		else if (a === '--headed') args.headed = true
		else throw new Error(`Unbekanntes Argument ${a}`)
	}
	return args
}

const ROOT = resolve(import.meta.dirname, '../..')
const OUT_DIR = join(ROOT, 'reports/board-e2e')
const VIEWPORT = { width: 1280, height: 800 }
/** Frame, in dem getestet wird (Index im Manifest; `sample` Folie 5 „Work area“, Gruppe basics, leer). */
const FRAME_INDEX = 4

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class Check {
	readonly results: { name: string; ok: boolean; detail?: string }[] = []
	pass(name: string, detail?: string) {
		this.results.push({ name, ok: true, detail })
		console.log(`  ✓ ${name}${detail ? ` (${detail})` : ''}`)
	}
	fail(name: string, detail: string) {
		this.results.push({ name, ok: false, detail })
		console.log(`  ✗ ${name}: ${detail}`)
	}
	expect(name: string, ok: boolean, detail: string) {
		if (ok) this.pass(name, detail)
		else this.fail(name, detail)
	}
	get ok() {
		return this.results.every((r) => r.ok)
	}
}

interface ShapeInfo {
	id: string
	type: string
	parentId: string | null
	x: number
	y: number
	props: Record<string, unknown>
	text: string
}

/** Shapes der Seite über den Dev-Handgriff, dazu der sichtbare Text im DOM. */
async function shapes(page: Page): Promise<ShapeInfo[]> {
	return page.evaluate(() => {
		const editor = (window as unknown as DevWindow).__board!.editor
		return editor.getPageShapes().map((s) => ({
			id: s.id,
			type: s.type,
			parentId: s.parentId,
			x: s.x,
			y: s.y,
			props: JSON.parse(JSON.stringify(s.props)) as Record<string, unknown>,
			text: document.querySelector(`[data-shape-id="${s.id}"] .board-rich-text`)?.textContent ?? '',
		}))
	})
}

async function waitFor<T>(
	label: string,
	probe: () => Promise<T>,
	ok: (value: T) => boolean,
	timeout = 8000,
): Promise<T> {
	const startAt = Date.now()
	let value = await probe()
	while (!ok(value)) {
		if (Date.now() - startAt > timeout) {
			throw new Error(`Timeout: ${label} (zuletzt ${JSON.stringify(value).slice(0, 400)})`)
		}
		await sleep(100)
		value = await probe()
	}
	return value
}

/** Zur Test-Folie springen und kurz warten (die Seite ist schon geöffnet und synchron). */
async function toTestFrame(page: Page) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), FRAME_INDEX)
	await page.waitForTimeout(300)
}

/** Bildschirmpunkt eines Seitenpunkts. */
async function toScreen(page: Page, p: { x: number; y: number }) {
	return page.evaluate((pt) => {
		const { camera } = (window as unknown as DevWindow).__board!.controller
		return { x: (pt.x - camera.x) * camera.z, y: (pt.y - camera.y) * camera.z }
	}, p)
}

/** Bytes einer Testdatei, base64-kodiert (so gehen sie unverändert in den Browser). */
interface TestDatei {
	name: string
	type: string
	b64: string
}

const datei = (name: string, type: string, bytes: Buffer | string): TestDatei => ({
	name,
	type,
	b64: Buffer.from(bytes).toString('base64'),
})

/** Kleinstes PDF mit zwei Textseiten („Seite 1“, „Seite 2“). */
function twoPagePdf(): string {
	const content = (n: number) => `BT /F1 48 Tf 80 130 Td (Seite ${n}) Tj ET`
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
		`<< /Length ${content(1).length} >>\nstream\n${content(1)}\nendstream`,
		`<< /Length ${content(2).length} >>\nstream\n${content(2)}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	]
	let pdf = '%PDF-1.4\n'
	const offsets: number[] = []
	objects.forEach((body, i) => {
		offsets.push(pdf.length)
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
	})
	const xref = pdf.length
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
	for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
	return pdf
}

/** Kleine echte OOXML-Datei (ZIP ohne Kompression mit den drei Pflichtteilen eines DOCX). */
function kleinesDocx(): Buffer {
	const eintraege: [string, string][] = [
		[
			'[Content_Types].xml',
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		],
		[
			'_rels/.rels',
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		],
		[
			'word/document.xml',
			'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Konzept für den Kurs</w:t></w:r></w:p></w:body></w:document>',
		],
	]
	const teile: Buffer[] = []
	const zentral: Buffer[] = []
	let offset = 0
	for (const [name, inhalt] of eintraege) {
		const n = Buffer.from(name)
		const d = Buffer.from(inhalt)
		const crc = crc32(d)
		const lokal = Buffer.alloc(30)
		lokal.writeUInt32LE(0x04034b50, 0)
		lokal.writeUInt16LE(20, 4)
		lokal.writeUInt32LE(crc, 14)
		lokal.writeUInt32LE(d.length, 18)
		lokal.writeUInt32LE(d.length, 22)
		lokal.writeUInt16LE(n.length, 26)
		teile.push(lokal, n, d)
		const z = Buffer.alloc(46)
		z.writeUInt32LE(0x02014b50, 0)
		z.writeUInt16LE(20, 4)
		z.writeUInt16LE(20, 6)
		z.writeUInt32LE(crc, 16)
		z.writeUInt32LE(d.length, 20)
		z.writeUInt32LE(d.length, 24)
		z.writeUInt16LE(n.length, 28)
		z.writeUInt32LE(offset, 42)
		zentral.push(z, n)
		offset += lokal.length + n.length + d.length
	}
	const zentralBytes = Buffer.concat(zentral)
	const ende = Buffer.alloc(22)
	ende.writeUInt32LE(0x06054b50, 0)
	ende.writeUInt16LE(eintraege.length, 8)
	ende.writeUInt16LE(eintraege.length, 10)
	ende.writeUInt32LE(zentralBytes.length, 12)
	ende.writeUInt32LE(offset, 16)
	return Buffer.concat([...teile, zentralBytes, ende])
}

function crc32(buf: Buffer): number {
	let c: number
	let crc = 0xffffffff
	for (const byte of buf) {
		c = (crc ^ byte) & 0xff
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
		crc = (crc >>> 8) ^ c
	}
	return (crc ^ 0xffffffff) >>> 0
}

/** Zieht Dateien über das Dokument und lässt sie los: dragenter, dragover, drop an einem Bildschirmpunkt. */
async function ablegen(page: Page, dateien: TestDatei[], punkt: { x: number; y: number }) {
	await page.evaluate(
		({ dateien, punkt }) => {
			const data = new DataTransfer()
			for (const d of dateien) {
				const bytes = Uint8Array.from(atob(d.b64), (c) => c.charCodeAt(0))
				data.items.add(new File([bytes], d.name, { type: d.type }))
			}
			const ziel = document.elementFromPoint(punkt.x, punkt.y) ?? document.body
			for (const type of ['dragenter', 'dragover', 'drop']) {
				ziel.dispatchEvent(
					new DragEvent(type, {
						dataTransfer: data,
						clientX: punkt.x,
						clientY: punkt.y,
						bubbles: true,
						cancelable: true,
					}),
				)
			}
		},
		{ dateien, punkt },
	)
}

/** Zieht nur über das Board (ohne loszulassen), `leave` verlässt es wieder. */
async function ziehen(page: Page, punkt: { x: number; y: number }, leave = false) {
	await page.evaluate(
		({ punkt, leave }) => {
			const data = new DataTransfer()
			data.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }))
			const ziel = document.elementFromPoint(punkt.x, punkt.y) ?? document.body
			const send = (type: string) =>
				ziel.dispatchEvent(
					new DragEvent(type, {
						dataTransfer: data,
						clientX: punkt.x,
						clientY: punkt.y,
						bubbles: true,
						cancelable: true,
					}),
				)
			if (leave) send('dragleave')
			else {
				send('dragenter')
				send('dragover')
			}
		},
		{ punkt, leave },
	)
}

/** WebM im Browser: eine Sekunde Canvas-Animation per MediaRecorder. */
async function webmErzeugen(page: Page): Promise<string> {
	return page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const canvas = document.createElement('canvas')
				canvas.width = 320
				canvas.height = 180
				const ctx = canvas.getContext('2d')!
				const stream = canvas.captureStream(25)
				const rec = new MediaRecorder(stream, { mimeType: 'video/webm' })
				const teile: Blob[] = []
				rec.ondataavailable = (e) => teile.push(e.data)
				rec.onerror = () => reject(new Error('MediaRecorder-Fehler'))
				rec.onstop = async () => {
					const buf = new Uint8Array(await new Blob(teile).arrayBuffer())
					let s = ''
					for (const b of buf) s += String.fromCharCode(b)
					resolve(btoa(s))
				}
				let i = 0
				const timer = setInterval(() => {
					ctx.fillStyle = `hsl(${(i * 12) % 360} 70% 50%)`
					ctx.fillRect(0, 0, 320, 180)
					ctx.fillStyle = '#fff'
					ctx.fillRect(10 + i * 8, 80, 40, 20)
					if (++i > 30) {
						clearInterval(timer)
						rec.stop()
					}
				}, 40)
				rec.start()
			}),
	)
}

/** PNG im Browser: farbige Fläche 320 × 160. */
async function pngErzeugen(page: Page): Promise<string> {
	return page.evaluate(async () => {
		const canvas = document.createElement('canvas')
		canvas.width = 320
		canvas.height = 160
		const ctx = canvas.getContext('2d')!
		ctx.fillStyle = '#87cdcb'
		ctx.fillRect(0, 0, 320, 160)
		ctx.fillStyle = '#db73a6'
		ctx.fillRect(40, 40, 120, 80)
		const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'))
		const buf = new Uint8Array(await blob.arrayBuffer())
		let s = ''
		for (const b of buf) s += String.fromCharCode(b)
		return btoa(s)
	})
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	let stack: Stack | null = null
	const check = new Check()
	const errors: string[] = []

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const base = stack.base
		const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
		const frei = await createStaff(stack, 'freelancer', 'Fred Freelancer')
		const board = await createCourseBoard(stack, trainer, { course: 'sample' })
		const gast = await joinAsGuest(stack, board, 'Anna Gast')
		console.log(`Kurs-Board ${board.id}, ${base}/`)

		// --- Browser ----------------------------------------------------------------------
		const browser = await chromium.launch({
			headless: !args.headed,
			args: ['--autoplay-policy=no-user-gesture-required'],
		})
		try {
			const opened: OpenBoard[] = []
			const open = async (
				account: typeof gast,
				who: string,
				extra: Pick<OpenWithOptions, 'board' | 'template'> = {},
			) => {
				const o = await openBoardWith(browser, stack!, account, {
					...extra,
					viewport: VIEWPORT,
					who,
					contextOptions: { acceptDownloads: true },
					// erwartete 4xx der Ablehnungs-Prüfungen und das Abspielen der Schein-MP4 sind keine Fehler
					ignoreErrors: /Failed to load resource|MEDIA_ELEMENT_ERROR/,
				})
				opened.push(o)
				await toTestFrame(o.page)
				return o
			}
			const tCtx = (await open(trainer, 'Trainer', { board: board.id })).context
			const tPage = opened[0].page
			const aCtx = (await open(gast, 'Teilnehmer')).context
			const aPage = opened[1].page
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-dateien-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameId = await aPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.frameIds[i],
				FRAME_INDEX,
			)
			const box = (await aPage.locator(`[data-frame-id="${frameId}"]`).boundingBox())!
			const at = (fx: number, fy: number) => ({
				x: box.x + box.width * fx,
				y: box.y + box.height * fy,
			})
			const ofType = async (page: Page, type: string) =>
				(await shapes(page)).filter((s) => s.type === type)
			/** Wartet, bis die Shape mit diesem Namen auf der Seite liegt. */
			const warteAuf = (page: Page, type: string, name: string, timeout = 15000) =>
				waitFor(
					`${type} „${name}“`,
					() => ofType(page, type),
					(l) => l.some((s) => s.props.name === name),
					timeout,
				).then((l) => l.find((s) => s.props.name === name)!)
			/** Schiebt eine Shape aus dem Weg (bleibt im Dokument), damit die nächste frei liegt. */
			const wegraeumen = (page: Page, id: string, slot: number) =>
				page.evaluate(
					({ id, slot, fb }) => {
						const editor = (window as unknown as DevWindow).__board!.editor
						const a = editor.screenToPage({ x: fb.x, y: fb.y })
						const z = editor.screenToPage({ x: fb.x + fb.width, y: fb.y + fb.height })
						const b = { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y }
						const s = editor.getShape(id)!
						// x und y der Shape gelten im Frame: Versatz = Seitenposition minus x und y
						const pb = editor.getPageBounds(s)
						const o = { x: pb.x - s.x, y: pb.y - s.y }
						const p = s.props as { w: number; h: number }
						const w = b.w * 0.3
						editor.updateShape(id, {
							x: b.x + b.w * (0.02 + 0.32 * (slot % 3)) - o.x,
							y: b.y + b.h * (0.04 + 0.3 * Math.floor(slot / 3)) - o.y,
							props: { w, h: (p.h * w) / p.w },
						} as never)
					},
					{ id, slot, fb: box },
				)
			/** Klickt den Download-Link der Shape (programmatisch) und liefert Name und Bytes der Datei. */
			const herunterladen = async (page: Page, id: string) => {
				const [dl] = await Promise.all([
					page.waitForEvent('download', { timeout: 15000 }),
					page
						.locator(`[data-shape-id="${id}"] a[data-testid="datei-herunterladen"]`)
						.first()
						.evaluate((a) => (a as HTMLAnchorElement).click()),
				])
				const pfad = await dl.path()
				return { name: dl.suggestedFilename(), bytes: readFileSync(pfad) }
			}
			const POST_RE = /\/board\/assets(\?|$)/
			let posts = 0
			aPage.on('request', (r) => {
				if (
					r.method() === 'POST' &&
					POST_RE.test(new URL(r.url()).pathname + new URL(r.url()).search)
				)
					posts++
			})
			const mitte = at(0.5, 0.45)

			// 1. Ablege-Rahmen
			console.log('1. Ablege-Rahmen')
			await ziehen(aPage, mitte)
			const rahmen = aPage.locator('[data-testid="ablage-rahmen"]')
			await rahmen.waitFor({ timeout: 3000 }).catch(() => {})
			const rahmenText = await rahmen.textContent().catch(() => null)
			await shot(aPage, '1-ablege-rahmen')
			check.expect(
				'Ablege-Rahmen erscheint beim Ziehen einer Datei („Datei hier ablegen“)',
				(rahmenText ?? '').includes('Datei hier ablegen'),
				String(rahmenText),
			)
			await ziehen(aPage, mitte, true)
			await waitFor(
				'Rahmen weg',
				() => rahmen.count(),
				(n) => n === 0,
				3000,
			).catch(() => {})
			check.expect('Ablege-Rahmen verschwindet beim Verlassen', (await rahmen.count()) === 0, '')
			const fPage = (await open(frei, 'Freelancer', { template: 'sample' })).page
			const nurLesen = await fPage.evaluate(
				() => (window as unknown as DevWindow).__board!.editor.state.readOnly,
			)
			await ziehen(fPage, { x: 640, y: 400 })
			await fPage.waitForTimeout(500)
			check.expect(
				'Für nur lesende Person erscheint kein Ablege-Rahmen',
				nurLesen === true && (await fPage.locator('[data-testid="ablage-rahmen"]').count()) === 0,
				`readOnly ${nurLesen}`,
			)
			await fPage.close()

			// 2. Hochladen gedrosselt: Platzhalter mit Fortschritt
			console.log('2. Platzhalter beim Hochladen')
			const cdp = await aCtx.newCDPSession(aPage)
			await cdp.send('Network.enable')
			await cdp.send('Network.emulateNetworkConditions', {
				offline: false,
				latency: 0,
				downloadThroughput: -1,
				uploadThroughput: 250 * 1024,
			})
			const grossText = datei('langsam.txt', 'text/plain', `${'Zeile für Zeile\n'.repeat(40000)}`)
			await ablegen(aPage, [grossText], at(0.8, 0.8))
			const platz = await waitFor(
				'Platzhalter',
				() =>
					aPage.evaluate(() => {
						const el = document.querySelector('[data-testid="upload-platzhalter"]')
						return el
							? { text: el.textContent ?? '', anteil: Number(el.getAttribute('data-anteil') ?? -1) }
							: null
					}),
				(v) => v !== null && v.anteil > 0 && v.anteil < 100,
				15000,
			).catch((e: Error) => e)
			if (platz instanceof Error) check.fail('Platzhalter mit Name und Fortschritt', platz.message)
			else {
				await shot(aPage, '2-platzhalter')
				check.expect(
					'Platzhalter mit Name und Fortschritt beim Hochladen',
					!!platz && platz.text.includes('langsam.txt'),
					`${platz?.text.slice(0, 40)}, ${platz?.anteil} %`,
				)
			}
			await cdp.send('Network.emulateNetworkConditions', {
				offline: false,
				latency: 0,
				downloadThroughput: -1,
				uploadThroughput: -1,
			})
			const langsam = await warteAuf(tPage, 'file', 'langsam.txt', 60000).catch((e: Error) => e)
			if (langsam instanceof Error)
				check.fail('Gedrosselt hochgeladene Datei kommt an', langsam.message)
			else {
				check.pass('Gedrosselt hochgeladene Datei kommt an')
				await wegraeumen(tPage, langsam.id, 8)
			}

			// 3. Dateien ablegen: Shape-Art und Trainer-Sicht
			console.log('3. Dateien ablegen')
			const csvText =
				'Name;Ort;Rolle\nAnna Müller;Köln;Teilnehmerin\nBen Schulz;Berlin;Trainer\nCora Weiß;München;Gast\n'
			const csv = datei('Teilnehmerliste März.csv', 'text/csv', csvText)
			const htmlText =
				'<!doctype html>\n<html><body>\n<h1>Hallo</h1>\n<script>window.__x = 1</script>\n</body></html>\n'
			const html = datei('seite.html', 'text/html', htmlText)
			const pyText = 'def gruss(name):\n    return f"Hallo {name}"\n\nprint(gruss("Welt"))\n'
			const py = datei('skript.py', 'text/x-python', pyText)
			const docxBytes = kleinesDocx()
			const docx = datei(
				'Konzept.docx',
				'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
				docxBytes,
			)
			const pdfText = twoPagePdf()
			const pdf = datei('skript.pdf', 'application/pdf', pdfText)
			const pngB64 = await pngErzeugen(aPage)
			const png = { name: 'bild.png', type: 'image/png', b64: pngB64 }
			const webmB64 = await webmErzeugen(aPage)
			const webm = { name: 'film.webm', type: 'video/webm', b64: webmB64 }
			const mp4Bytes = Buffer.concat([
				Buffer.from([0, 0, 0, 24]),
				Buffer.from('ftypmp42'),
				Buffer.alloc(1000, 7),
			])
			const mp4 = datei('handy.mp4', 'video/mp4', mp4Bytes)

			interface Fall {
				datei: TestDatei
				type: string
				bytes: Buffer
				ladename: string
			}
			const faelle: Fall[] = [
				{ datei: csv, type: 'file', bytes: Buffer.from(csvText), ladename: csv.name },
				{ datei: html, type: 'file', bytes: Buffer.from(htmlText), ladename: html.name },
				{ datei: py, type: 'file', bytes: Buffer.from(pyText), ladename: py.name },
				{ datei: docx, type: 'file', bytes: docxBytes, ladename: docx.name },
				{ datei: pdf, type: 'pdf-viewer', bytes: Buffer.from(pdfText), ladename: pdf.name },
				{ datei: png, type: 'image', bytes: Buffer.from(pngB64, 'base64'), ladename: png.name },
				{ datei: webm, type: 'video', bytes: Buffer.from(webmB64, 'base64'), ladename: webm.name },
				{ datei: mp4, type: 'video', bytes: mp4Bytes, ladename: mp4.name },
			]
			const ids: Record<string, string> = {}
			let slot = 0
			let videoGesehen206 = false
			tPage.on('response', (r) => {
				if (/\.webm(\?|$)/.test(r.url()) && r.status() === 206) videoGesehen206 = true
			})
			for (const f of faelle) {
				await ablegen(aPage, [f.datei], mitte)
				const s = await warteAuf(aPage, f.type, f.datei.name).catch((e: Error) => e)
				const beimTrainer =
					s instanceof Error
						? s
						: await warteAuf(tPage, f.type, f.datei.name).catch((e: Error) => e)
				if (s instanceof Error || beimTrainer instanceof Error) {
					check.fail(
						`${f.datei.name} liegt als ${f.type} auf dem Board und beim Trainer`,
						(s instanceof Error ? s : (beimTrainer as Error)).message,
					)
					continue
				}
				ids[f.datei.name] = beimTrainer.id
				check.pass(`${f.datei.name} liegt als ${f.type} auf dem Board und beim Trainer`)
				// Während die Shape frei liegt: Vorschau, Herunterladen, Player
				await tPage.waitForTimeout(400)
				if (f.datei.name === csv.name) {
					const tabelle = await waitFor(
						'CSV-Tabelle',
						() =>
							tPage.evaluate((id) => {
								const t = document.querySelector(
									`[data-shape-id="${id}"] [data-testid="datei-tabelle"]`,
								)
								return t ? [...t.querySelectorAll('tr')].map((r) => r.textContent) : []
							}, beimTrainer.id),
						(r) => r.length > 0,
						8000,
					).catch(() => [] as (string | null)[])
					const kuerzel = await tPage
						.locator(`[data-shape-id="${beimTrainer.id}"] .board-file-kuerzel`)
						.textContent()
					check.expect(
						'CSV-Vorschau als Tabelle mit den ersten Zeilen, Kürzel CSV',
						tabelle.length === 4 && /Anna Müller/.test(tabelle[1] ?? '') && kuerzel === 'CSV',
						`${tabelle.length} Zeilen, Kürzel ${kuerzel}`,
					)
					const w = beimTrainer.props.w as number
					const h = beimTrainer.props.h as number
					check.expect(
						'Karte richtet ihre Höhe nach dem Inhalt (4 Zeilen: niedriger als die volle Karte)',
						h < (800 * w) / 960 - 1 && h > (240 * w) / 960,
						`h/w = ${(h / w).toFixed(3)}, volle Karte ${(800 / 960).toFixed(3)}`,
					)
					await shot(tPage, '3-csv-karte-trainer')
				}
				if (f.datei.name === html.name) {
					const r = await tPage.evaluate((id) => {
						const el = document.querySelector(`[data-shape-id="${id}"]`)
						return {
							text: el?.querySelector('.board-file-code')?.textContent ?? '',
							iframes: el?.querySelectorAll('iframe').length ?? -1,
							skripte: el?.querySelectorAll('script').length ?? -1,
							gesetzt: (window as unknown as { __x?: number }).__x,
						}
					}, beimTrainer.id)
					const r2 = await aPage.evaluate(() => (window as unknown as { __x?: number }).__x)
					check.expect(
						'HTML-Vorschau als Text: Skript steht da, läuft nicht (window.__x undefiniert), kein iframe',
						r.text.includes('<script>window.__x = 1</script>') &&
							r.gesetzt === undefined &&
							r2 === undefined &&
							r.iframes === 0 &&
							r.skripte === 0,
						`Text ${r.text.length} Zeichen, iframes ${r.iframes}, __x ${r.gesetzt}/${r2}`,
					)
				}
				if (f.datei.name === pdf.name) {
					const first = await waitFor(
						'PDF Seite 1',
						() =>
							tPage
								.locator(`[data-shape-id="${beimTrainer.id}"] .board-pdf-page img[data-page="1"]`)
								.evaluate((el) => (el as HTMLImageElement).naturalWidth)
								.catch(() => 0),
						(w) => w > 0,
						15000,
					).catch((e: Error) => e)
					check.expect(
						'PDF-Betrachter rendert Seite 1 beim Trainer (pdf.js trotz CSP-Kopfzeile)',
						!(first instanceof Error),
						first instanceof Error ? first.message : `${first} px breit`,
					)
				}
				if (f.datei.name === png.name) {
					const w = await waitFor(
						'Bild geladen',
						() =>
							tPage
								.locator(`[data-shape-id="${beimTrainer.id}"] img`)
								.first()
								.evaluate((el) => (el as HTMLImageElement).naturalWidth)
								.catch(() => 0),
						(n) => n > 0,
						10000,
					).catch(() => 0)
					check.expect('Bild lädt trotz CSP-Kopfzeile', w > 0, `${w} px breit`)
				}
				if (f.datei.name === webm.name) {
					await tPage
						.locator(`[data-shape-id="${beimTrainer.id}"] [data-testid="video-start"]`)
						.click()
					const v = await waitFor(
						'Video spielt',
						() =>
							tPage.evaluate((id) => {
								const el = document.querySelector<HTMLVideoElement>(`[data-shape-id="${id}"] video`)
								return el
									? {
											ready: el.readyState,
											zeit: el.currentTime,
											dauer: el.duration,
											fehler: !!el.error,
										}
									: null
							}, beimTrainer.id),
						(x) => x !== null && x.ready >= 2 && x.zeit > 0,
						15000,
					).catch((e: Error) => e)
					await shot(tPage, '3-video-mit-player')
					check.expect(
						'WebM: Klick hängt den Player ein, readyState ≥ 2, Wiedergabe läuft',
						!(v instanceof Error),
						v instanceof Error ? v.message : JSON.stringify(v),
					)
					check.expect('Video wird mit Range-Anfrage geladen (206)', videoGesehen206, '')
				}
				// Herunterladen
				const dl = await herunterladen(tPage, beimTrainer.id).catch((e: Error) => e)
				if (dl instanceof Error) check.fail(`Herunterladen ${f.ladename}`, dl.message)
				else {
					const gleich = dl.bytes.equals(f.bytes)
					check.expect(
						`Herunterladen ${f.ladename}: Name und Inhalt wie das Original`,
						dl.name === f.ladename && gleich,
						`Name „${dl.name}“, ${dl.bytes.length} von ${f.bytes.length} Bytes${gleich ? '' : ', Inhalt abweichend'}`,
					)
				}
				await wegraeumen(tPage, beimTrainer.id, slot++)
			}

			// 4. Datei-URL direkt
			console.log('4. Datei-URL direkt')
			const htmlId = ids[html.name]
			if (htmlId) {
				const src = String((await shapes(tPage)).find((s) => s.id === htmlId)!.props.src)
				const res = await tCtx.request.get(`${base}${src}`)
				const h = res.headers()
				check.expect(
					'Datei-URL: HTML kommt als text/plain-Anhang, nosniff, CSP mit sandbox',
					res.status() === 200 &&
						(h['content-type'] ?? '').startsWith('text/plain') &&
						/attachment/.test(h['content-disposition'] ?? '') &&
						h['x-content-type-options'] === 'nosniff' &&
						/sandbox/.test(h['content-security-policy'] ?? ''),
					`${res.status()} ${h['content-type']} | ${h['content-disposition']} | ${h['x-content-type-options']} | ${h['content-security-policy']}`,
				)
				const neu = await tCtx.newPage()
				const dlOderSeite = await Promise.race([
					neu.waitForEvent('download', { timeout: 8000 }).then(() => 'download'),
					neu
						.goto(`${base}${src}`)
						.then(() => 'seite')
						.catch(() => 'download'),
				])
				const gesetzt = await neu
					.evaluate(() => (window as unknown as { __x?: number }).__x)
					.catch(() => undefined)
				const body = await neu.evaluate(() => document.body?.innerHTML ?? '').catch(() => '')
				check.expect(
					'Direkt im Browser geöffnet wird HTML nicht als Seite gezeigt',
					gesetzt === undefined && !/<h1>Hallo<\/h1>/.test(body),
					`Ergebnis ${dlOderSeite}, __x ${gesetzt}`,
				)
				await neu.close()
			} else check.fail('Datei-URL direkt', 'HTML-Datei fehlt')

			// 5. Ablehnung
			console.log('5. Ablehnung')
			const hinweis = aPage.locator('.board-notice')
			const vorher = posts
			await ablegen(aPage, [datei('setup.exe', 'application/x-msdownload', 'MZ')], mitte)
			const m1 = await hinweis.textContent({ timeout: 4000 }).catch(() => '')
			await shot(aPage, '5-ablehnung-exe')
			check.expect(
				'.exe wird abgelehnt: Meldung nennt die erlaubten Arten, kein Upload',
				/Erlaubt sind/.test(m1 ?? '') && posts === vorher,
				m1 ?? '',
			)
			await aPage.waitForTimeout(6300)
			// große Datei direkt im Browser bauen (kein Transfer von 51 MB)
			await aPage.evaluate((punkt) => {
				const data = new DataTransfer()
				data.items.add(
					new File([new Uint8Array(51 * 1024 * 1024)], 'zu-gross.mp4', { type: 'video/mp4' }),
				)
				const ziel = document.elementFromPoint(punkt.x, punkt.y) ?? document.body
				for (const type of ['dragenter', 'dragover', 'drop'])
					ziel.dispatchEvent(
						new DragEvent(type, {
							dataTransfer: data,
							clientX: punkt.x,
							clientY: punkt.y,
							bubbles: true,
							cancelable: true,
						}),
					)
			}, mitte)
			const m2 = await waitFor(
				'Meldung zu groß',
				() => hinweis.textContent().catch(() => ''),
				(t) => /höchstens 50 MB/.test(t ?? ''),
				4000,
			).catch(() => '')
			check.expect(
				'51-MB-Video wird abgelehnt: Meldung „höchstens 50 MB“, kein Upload',
				/höchstens 50 MB/.test(m2 ?? '') && posts === vorher,
				`${m2 ?? ''} (POSTs ${posts - vorher})`,
			)
			await aPage.waitForTimeout(6300)
			const kein = (await ofType(tPage, 'video')).filter(
				(s) => s.props.name === 'zu-gross.mp4',
			).length
			const exe = (await ofType(tPage, 'file')).filter((s) => s.props.name === 'setup.exe').length
			check.expect('Abgelehnte Dateien liegen nicht auf dem Board', kein === 0 && exe === 0, '')

			const latin = datei(
				'Excel-Export.csv',
				'text/csv',
				Buffer.from('Name;Stadt\nM\xe4ller;K\xf6ln\n', 'latin1'),
			)
			await ablegen(aPage, [latin], mitte)
			const fehlerText = await waitFor(
				'Meldung Latin-1',
				() =>
					aPage.evaluate(() => {
						const el = document.querySelector('[data-testid="upload-platzhalter"]')
						return el?.textContent ?? ''
					}),
				(t) => /UTF-8/.test(t),
				10000,
			).catch((e: Error) => e.message)
			await shot(aPage, '5-ablehnung-latin1')
			check.expect(
				'CSV in Windows-1252: Meldung mit Tipp „CSV UTF-8“',
				/CSV UTF-8/.test(String(fehlerText)),
				String(fehlerText).slice(0, 140),
			)
			const weg = await waitFor(
				'Platzhalter weg',
				() => aPage.locator('[data-testid="upload-platzhalter"]').count(),
				(n) => n === 0,
				9000,
			).catch(() => -1)
			check.expect(
				'Die Fehlermeldung verschwindet nach kurzer Zeit, nichts liegt auf dem Board',
				weg === 0 &&
					(await ofType(tPage, 'file')).every((s) => s.props.name !== 'Excel-Export.csv'),
				'',
			)

			// 6. Persistenz: alle Dateien ordentlich anordnen, neu laden
			console.log('6. Neu laden')
			const erwartet = Object.keys(ids).length + 1
			await shot(tPage, '6-vor-neuladen')
			await aPage.reload()
			await aPage.waitForFunction(() => (window as unknown as DevWindow).__board?.ready === true)
			await aPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
			const nachher = await waitFor(
				'Shapes nach Neuladen',
				async () =>
					(await shapes(aPage)).filter((s) =>
						['file', 'video', 'image', 'pdf-viewer'].includes(s.type),
					),
				(l) => l.length >= erwartet,
				15000,
			).catch((e: Error) => e)
			check.expect(
				'Nach dem Neuladen liegen alle Dateien noch da',
				!(nachher instanceof Error),
				nachher instanceof Error
					? nachher.message
					: `${nachher.length} Shapes: ${nachher.map((s) => s.props.name).join(', ')}`,
			)
			await aPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.goTo(i, false),
				FRAME_INDEX,
			)
			await aPage.waitForTimeout(800)
			await shot(aPage, '6-nach-neuladen')
			for (const o of opened) errors.push(...o.errors)
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Ablauf', e instanceof Error ? e.message : String(e))
	} finally {
		if (stack) await stopStack(stack)
	}

	if (errors.length) {
		check.fail('Keine Fehler im Browser', errors.slice(0, 10).join('\n'))
	}
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} Prüfungen bestanden`)
	process.exit(check.ok ? 0 : 1)
}

void main()
