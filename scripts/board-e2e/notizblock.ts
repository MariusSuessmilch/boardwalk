/**
 * Browser-Ende-zu-Ende-Test: Notizblock (Stapel, von dem man Notizen abzieht), Trainer und Gast im selben Kurs-Board
 * des Testkurses `sample` (Arbeitsfläche „Work area“, Folie 5), siehe tests/content/.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/notizblock.ts [--port 5862] [--sync-port 3462] [--headed]
 *
 * Das Skript startet über scripts/board-e2e/lib/board.ts einen eigenen Sync-Server und Vite (temporäres Datenverzeichnis,
 * Testinhalt, nie Port 5173) und beendet sie am Ende. Der Trainer öffnet das Kurs-Board mit `?board=`, der Gast kommt
 * über den Gruppenlink.
 *
 * Prüft in einem frischen Kurs-Board:
 *   1. Trainer: Notiz-Knopf öffnet das Flyout (Notiz / Notizblock), Notizblock setzen (danach ausgewählt, Auswahl-
 *      Werkzeug), Doppelklick + Tippen setzt die Vorlage; der Gast sieht Block und Vorlage
 *   2. Gast zieht je eine Note ab, mit Maus und mit dem Finger (CDP-Touch), bei 100 % und 35 %: Note folgt dem
 *      Zeiger, liegt beim Loslassen dort, hat Farbe, Größe und Vorlage des Blocks, ist ausgewählt, Autor Gast;
 *      der Block bleibt unverändert; der Trainer sieht die Note an derselben Stelle
 *   3. Undo nimmt das Abziehen in einem Schritt zurück (Redo stellt es wieder her), auch beim Trainer
 *   4. Druckansicht /neu/druck/<Board>/basics: Block mit Stapel-Optik und Vorlage im PDF
 *   5. Gast: Klick wählt den Block (keine Note), Ziehen verschiebt ihn, Entf löscht ihn (Trainer sieht beides)
 * Screenshots nach reports/board-e2e/<Zeit>-nb-*.png. Exit-Code 1 bei Fehlschlag.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoardWith,
	printUrl,
	startStack,
	stopStack,
	type OpenBoard,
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
	const args: Args = { port: 5862, syncPort: 3462, headed: false }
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
/** Name des Gasts (so steht er als Autor an den Notizen). */
const GUEST = 'Anna Gast'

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

interface Vec {
	x: number
	y: number
}
interface Box extends Vec {
	w: number
	h: number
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

/** Kamera mittig auf den Test-Frame, Zoom `z`. */
async function setZoom(page: Page, z: number) {
	await page.evaluate(
		({ i, zoom }) => {
			const board = (window as unknown as DevWindow).__board!
			const frame = board.editor.frames.find((f) => f.id === board.frameIds[i])!
			const vp = board.controller.viewport
			board.controller.set({
				x: frame.x + frame.w / 2 - vp.w / 2 / zoom,
				y: frame.y + frame.h / 2 - vp.h / 2 / zoom,
				z: zoom,
			})
		},
		{ i: FRAME_INDEX, zoom: z },
	)
	await page.waitForTimeout(250)
}

interface UiState {
	toolId: string
	selectedIds: string[]
	editingId: string | null
}

const uiState = (page: Page): Promise<UiState> =>
	page.evaluate(() => {
		const { state } = (window as unknown as DevWindow).__board!.editor
		return {
			toolId: state.toolId,
			selectedIds: [...state.selectedIds],
			editingId: state.editingId,
		}
	})

interface ShapeInfo {
	id: string
	type: string
	bounds: Box
	parentId: string | null
	/** Stil und Maße (ohne Vorlage), zum Vergleich Block ↔ Note */
	style: string
	text: string
	author: string | undefined
}

/** Notes und Notizblöcke der Seite. */
const shapes = (page: Page): Promise<ShapeInfo[]> =>
	page.evaluate(() => {
		const editor = (window as unknown as DevWindow).__board!.editor
		const plain = (n: { text?: string; content?: unknown[] }): string =>
			(n.text ?? '') + (n.content ?? []).map((c) => plain(c as typeof n)).join(' ')
		return editor
			.getPageShapes()
			.filter((s) => s.type === 'note' || s.type === 'note-pad')
			.map((s) => {
				const p = s.props as {
					w: number
					h: number
					color: string
					size: string
					scale: number
					richText: { content?: unknown[] }
				}
				return {
					id: s.id,
					type: s.type,
					bounds: editor.getPageBounds(s),
					parentId: s.parentId,
					style: `${p.color}|${p.size}|${p.w}|${p.h}|${p.scale}`,
					text: plain(p.richText).replace(/\s+/g, ' ').trim(),
					author: s.meta.authorName,
				}
			})
	})

const toPage = (page: Page, p: Vec): Promise<Vec> =>
	page.evaluate((pt) => (window as unknown as DevWindow).__board!.editor.screenToPage(pt), p)

const toScreen = (page: Page, p: Vec): Promise<Vec> =>
	page.evaluate((pt) => (window as unknown as DevWindow).__board!.editor.pageToScreen(pt), p)

const center = (b: Box): Vec => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
const fmt = (p: Vec) => `${Math.round(p.x * 10) / 10}, ${Math.round(p.y * 10) / 10}`
const sameBox = (a: Box, b: Box, tol: number) =>
	Math.abs(a.x - b.x) <= tol &&
	Math.abs(a.y - b.y) <= tol &&
	Math.abs(a.w - b.w) <= tol &&
	Math.abs(a.h - b.h) <= tol

/** Ein Finger zieht von `from` nach `to` (CDP-Touch: Zeigerart touch wie auf dem Tablet). */
async function touchDrag(page: Page, from: Vec, to: Vec, steps = 10, mid?: () => Promise<void>) {
	const cdp = await page.context().newCDPSession(page)
	const point = (p: Vec) => [{ x: Math.round(p.x), y: Math.round(p.y), id: 1 }]
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) })
	for (let i = 1; i <= steps; i++) {
		const t = i / steps
		const p = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(p) })
		await sleep(16)
	}
	if (mid) await mid()
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
	await cdp.detach()
}

/** Text der PDF-Seiten (pdf.js, wie im Board). */
async function pdfText(buf: Buffer): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
	const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise
	let text = ''
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent()
		text += content.items.map((it) => ('str' in it ? it.str : '')).join(' ') + '\n'
	}
	await doc.loadingTask.destroy()
	return text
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
		const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
		const board = await createCourseBoard(stack, trainer, { course: 'sample' })
		const guest = await joinAsGuest(stack, board, GUEST)
		console.log(`Kurs-Board ${board.id}, ${stack.base}/`)

		// --- Browser ----------------------------------------------------------------------
		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const opened: OpenBoard[] = []
			const open = async (hasTouch: boolean, who: string, asTrainer: boolean) => {
				const o = await openBoardWith(browser, stack!, asTrainer ? trainer : guest, {
					board: asTrainer ? board.id : undefined,
					viewport: VIEWPORT,
					who,
					contextOptions: { hasTouch },
				})
				opened.push(o)
				await toTestFrame(o.page)
				return o
			}
			const tCtx = (await open(false, 'Trainer', true)).context
			const tPage = opened[0].page
			const aPage = (await open(false, 'Teilnehmer', false)).page
			const aTouch = (await open(true, 'Teilnehmer (Touch)', false)).page
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-nb-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameId = await aPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.frameIds[i],
				FRAME_INDEX,
			)
			for (const page of [tPage, aPage, aTouch]) await setZoom(page, 1)

			// --- 1. Trainer setzt den Block mit Vorlage --------------------------------------
			console.log('1. Trainer: Notizblock setzen, Vorlage tippen')
			const spot = { x: 420, y: 330 }
			const away = { x: 640, y: 640 }
			await tPage.click('.board-tools > .board-tool > [data-tool="note"]')
			const flyout = tPage.locator('[data-tool-options="note"]')
			const flyoutOk =
				(await flyout.locator('[data-tool="note"]').count()) === 1 &&
				(await flyout.locator('[data-tool="note-pad"]').count()) === 1 &&
				(await flyout.locator('[data-color]').count()) > 0
			await shot(tPage, '1-werkzeug-flyout')
			await flyout.locator('[data-tool="note-pad"]').click()
			const toolNow = (await uiState(tPage)).toolId
			await tPage.mouse.click(spot.x, spot.y)
			const placed = await waitFor(
				'Block gesetzt',
				() => shapes(tPage),
				(list) => list.some((s) => s.type === 'note-pad'),
			)
			const pad0 = placed.find((s) => s.type === 'note-pad')!
			const afterPlace = await uiState(tPage)
			const target = await toPage(tPage, spot)
			check.expect(
				'Flyout am Notiz-Knopf bietet Notiz und Notizblock; Klick setzt den Block mittig, danach ausgewählt',
				flyoutOk &&
					toolNow === 'note-pad' &&
					afterPlace.toolId === 'select' &&
					afterPlace.editingId === null &&
					afterPlace.selectedIds.length === 1 &&
					afterPlace.selectedIds[0] === pad0.id &&
					Math.hypot(center(pad0.bounds).x - target.x, center(pad0.bounds).y - target.y) < 1 &&
					pad0.parentId === frameId,
				`Flyout ${flyoutOk}, Werkzeug ${toolNow} → ${afterPlace.toolId}, Mitte ${fmt(center(pad0.bounds))} (Ziel ${fmt(target)}), Frame ${pad0.parentId === frameId}`,
			)
			await shot(tPage, '2-block-ausgewaehlt')
			await tPage.mouse.dblclick(spot.x, spot.y)
			await tPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await tPage.keyboard.type('Idee: …')
			await tPage.keyboard.press('Enter')
			await tPage.keyboard.type('Nutzen: …')
			await tPage.keyboard.press('Escape')
			await tPage.mouse.click(away.x, away.y)
			const remotePad = await waitFor(
				'Vorlage beim Teilnehmer',
				() => shapes(aPage),
				(list) => list.some((s) => s.id === pad0.id && s.text === 'Idee: … Nutzen: …'),
			).catch((e: Error) => e)
			check.expect(
				'Doppelklick bearbeitet die Vorlage; Teilnehmer sieht Block und Vorlage',
				!(remotePad instanceof Error),
				remotePad instanceof Error ? remotePad.message : '„Idee: … / Nutzen: …“',
			)
			await tPage.mouse.move(away.x, away.y)
			await shot(tPage, '3-block-unausgewaehlt')
			const pad = (await shapes(aPage)).find((s) => s.id === pad0.id)!

			/** Zieht vom Block nach `to` ab (Maus mit Cmd/Strg ohne Einrasten, sonst Finger) und prüft alles. */
			async function pull(touch: boolean, page: Page, to: Vec, z: number, label: string) {
				const before = await shapes(page)
				const padBefore = before.find((s) => s.id === pad.id)!
				const from = await toScreen(page, center(padBefore.bounds))
				let live: ShapeInfo | undefined
				const probeLive = async () => {
					live = (await shapes(page)).find((s) => !before.some((b) => b.id === s.id))
				}
				if (touch) {
					await touchDrag(page, from, to, 10, probeLive)
				} else {
					await page.mouse.move(from.x, from.y)
					await page.mouse.down()
					await page.keyboard.down('ControlOrMeta')
					await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
					await page.mouse.move(to.x, to.y, { steps: 5 })
					await page.waitForTimeout(60)
					await probeLive()
					if (label === 'Maus, 100 %') await shot(page, '5-abziehen')
					await page.mouse.up()
					await page.keyboard.up('ControlOrMeta')
				}
				const after = await waitFor(
					`Note abgezogen (${label})`,
					() => shapes(page),
					(list) => list.length === before.length + 1,
				)
				const note = after.find((s) => !before.some((b) => b.id === s.id))!
				const ui = await uiState(page)
				const fromPage = await toPage(page, from)
				const toPagePt = await toPage(page, to)
				const expected = {
					x: padBefore.bounds.x + toPagePt.x - fromPage.x,
					y: padBefore.bounds.y + toPagePt.y - fromPage.y,
				}
				// Finger: ohne Cmd/Strg kann die Note um höchstens die Einrast-Distanz springen.
				const tol = touch ? 9 / z : 1 / z
				const padAfter = after.find((s) => s.id === pad.id)!
				const followed =
					!!live &&
					Math.hypot(live.bounds.x - expected.x, live.bounds.y - expected.y) <= tol + 1 / z
				check.expect(
					`${label}: Note folgt dem Zeiger und liegt beim Loslassen dort`,
					followed &&
						note.type === 'note' &&
						Math.hypot(note.bounds.x - expected.x, note.bounds.y - expected.y) <= tol,
					`Note ${fmt(note.bounds)}, erwartet ${fmt(expected)} (Toleranz ${tol.toFixed(1)}), während des Ziehens ${live ? fmt(live.bounds) : '–'}`,
				)
				check.expect(
					`${label}: Farbe, Größe und Vorlage des Blocks, ausgewählt, Autor Teilnehmer; Block unverändert`,
					note.style === padBefore.style &&
						note.text === padBefore.text &&
						note.author === GUEST &&
						ui.selectedIds.length === 1 &&
						ui.selectedIds[0] === note.id &&
						ui.editingId === null &&
						padAfter.style === padBefore.style &&
						padAfter.text === padBefore.text &&
						sameBox(padAfter.bounds, padBefore.bounds, 0.001),
					`Stil ${note.style}, Text „${note.text}“, Autor ${note.author}, Auswahl ${JSON.stringify(ui.selectedIds)}, Bearbeitung ${ui.editingId}`,
				)
				const remote = await waitFor(
					`Note beim Trainer (${label})`,
					() => shapes(tPage),
					(list) => list.some((s) => s.id === note.id && sameBox(s.bounds, note.bounds, 0.01)),
				).catch((e: Error) => e)
				check.expect(
					`${label}: Trainer sieht die Note an derselben Stelle`,
					!(remote instanceof Error),
					remote instanceof Error ? remote.message : fmt(note.bounds),
				)
				return note
			}

			// --- 2. Teilnehmer zieht ab: Maus und Touch, 100 % --------------------------------
			console.log('2. Teilnehmer: Abziehen bei 100 % (Maus, Touch)')
			const padScreen = await toScreen(aPage, center(pad.bounds))
			await aPage.mouse.move(padScreen.x, padScreen.y)
			await aPage.waitForTimeout(80)
			const hoverHint = await aPage.locator('[data-pad-hint]').textContent()
			const cursor = await aPage.evaluate(() =>
				getComputedStyle(document.querySelector('.board-viewport')!).getPropertyValue(
					'--tool-cursor',
				),
			)
			check.expect(
				'Maus über dem Block: Hinweis „Ziehen: Notiz abziehen“ und Cursor grab',
				(hoverHint ?? '').includes('Notiz abziehen') && cursor.trim() === 'grab',
				`„${hoverHint}“, Cursor ${cursor.trim()}`,
			)
			await shot(aPage, '4-hover-hinweis')
			const mouseNote = await pull(
				false,
				aPage,
				{ x: padScreen.x + 380, y: padScreen.y + 40 },
				1,
				'Maus, 100 %',
			)
			await shot(aPage, '6-nach-abziehen')

			console.log('3. Undo/Redo des Abziehens')
			await aPage.keyboard.press('ControlOrMeta+z')
			const undone = await waitFor(
				'Undo beim Trainer',
				() => shapes(tPage),
				(list) => !list.some((s) => s.id === mouseNote.id) && list.some((s) => s.id === pad.id),
			).catch((e: Error) => e)
			await aPage.keyboard.press('ControlOrMeta+Shift+z')
			const redone = await waitFor(
				'Redo beim Trainer',
				() => shapes(tPage),
				(list) => list.some((s) => s.id === mouseNote.id),
			).catch((e: Error) => e)
			check.expect(
				'Undo nimmt das Abziehen in einem Schritt zurück (Block bleibt), Redo stellt es wieder her',
				!(undone instanceof Error) && !(redone instanceof Error),
				undone instanceof Error ? undone.message : redone instanceof Error ? redone.message : 'ja',
			)

			const touchPad = await toScreen(aTouch, center(pad.bounds))
			await pull(true, aTouch, { x: touchPad.x + 700, y: touchPad.y + 60 }, 1, 'Touch, 100 %')
			await shot(aTouch, '7-touch-nach-abziehen')

			// --- 3. 35 % --------------------------------------------------------------------
			console.log('4. Teilnehmer: Abziehen bei 35 % (Maus, Touch)')
			for (const page of [tPage, aPage, aTouch]) await setZoom(page, 0.35)
			const p35 = await toScreen(aPage, center(pad.bounds))
			await pull(false, aPage, { x: p35.x, y: p35.y + 170 }, 0.35, 'Maus, 35 %')
			const t35 = await toScreen(aTouch, center(pad.bounds))
			await pull(true, aTouch, { x: t35.x - 170, y: t35.y + 40 }, 0.35, 'Touch, 35 %')
			await shot(aTouch, '8-z35-touch')
			await aPage.mouse.click(1000, 700)
			await shot(tPage, '9-trainer-sieht-alles-35')
			await setZoom(tPage, 0.05)
			await shot(tPage, '10-uebersicht')

			// --- 4. Druckansicht --------------------------------------------------------------
			console.log('5. Druckansicht (Backup-PDF)')
			const druck = await tCtx.newPage()
			druck.on('pageerror', (e) => errors.push(`Druck: ${e.message}`))
			await druck.goto(printUrl(stack!, board, 'basics'))
			await druck.waitForFunction(
				() => {
					const state = document
						.querySelector('[data-testid="druck-status"]')
						?.getAttribute('data-state')
					return state === 'ready' || state === 'error'
				},
				undefined,
				{ timeout: 60000 },
			)
			const status = await druck.locator('[data-testid="druck-status"]').textContent()
			const dom = await druck.evaluate(
				({ frame, id }) => {
					const el = document.querySelector<HTMLElement>(
						`[data-druck-frame="${frame}"] [data-shape-id="${id}"]`,
					)
					return el
						? {
								text: el.textContent ?? '',
								// Notiz: 2 Schatten, Block: 4 (Kontaktschatten, zwei Blätter, Schlagschatten)
								sheets: getComputedStyle(el).boxShadow.split('px').length > 12,
								interactive: !!el.querySelector('[contenteditable], button'),
							}
						: null
				},
				{ frame: frameId, id: pad.id },
			)
			const pdf = await druck.pdf({ printBackground: true, preferCSSPageSize: true })
			await druck
				.locator(`[data-druck-frame="${frameId}"]`)
				.screenshot({ path: join(OUT_DIR, `${iso}-nb-11-druck.png`) })
			console.log(`    Screenshot: ${join(OUT_DIR, `${iso}-nb-11-druck.png`)}`)
			const text = await pdfText(pdf)
			check.expect(
				'Druckansicht: Block mit Stapel-Optik und Vorlage, ohne Bedienelemente, im PDF der Gruppe',
				!!dom &&
					dom.sheets &&
					!dom.interactive &&
					dom.text.includes('Notizblock') &&
					// Kennzeichnung steht per CSS in Großbuchstaben, im PDF-Text also „NOTIZBLOCK“
					text.toLowerCase().includes('notizblock') &&
					text.includes('Idee:') &&
					text.includes('Nutzen:'),
				`${status}; Block im Frame ${!!dom}, Blätter ${dom?.sheets}, PDF mit „Notizblock“ ${text.toLowerCase().includes('notizblock')}, „Idee:“ ${text.includes('Idee:')}`,
			)
			await druck.close()

			// --- 5. Teilnehmer: auswählen, verschieben, löschen --------------------------------
			console.log('6. Teilnehmer: Block auswählen, verschieben, löschen')
			for (const page of [tPage, aPage]) await setZoom(page, 1)
			await aPage.click('.board-tools > .board-tool > [data-tool="note"]')
			const padTool = aPage.locator('[data-tool-options="note"] [data-tool="note-pad"]')
			check.expect(
				'Teilnehmer hat das Notizblock-Werkzeug (bedienbar)',
				(await padTool.count()) === 1 && (await padTool.isEnabled()),
				`${await padTool.count()} Knopf`,
			)
			await aPage.keyboard.press('Escape')
			const count = (await shapes(aPage)).length
			const c = await toScreen(aPage, center(pad.bounds))
			await aPage.mouse.click(c.x, c.y)
			const sel = await uiState(aPage)
			const selectedHint = await aPage.locator('[data-pad-hint]').textContent()
			check.expect(
				'Klick wählt den Block aus (keine Note), Hinweis „Ziehen verschiebt den Block“',
				sel.selectedIds.length === 1 &&
					sel.selectedIds[0] === pad.id &&
					(await shapes(aPage)).length === count &&
					(selectedHint ?? '').includes('verschiebt den Block'),
				`Auswahl ${JSON.stringify(sel.selectedIds)}, „${selectedHint}“`,
			)
			await shot(aPage, '12-block-ausgewaehlt-hinweis')
			await aPage.keyboard.down('ControlOrMeta')
			await aPage.mouse.move(c.x, c.y)
			await aPage.mouse.down()
			await aPage.mouse.move(c.x, c.y + 120, { steps: 6 })
			await aPage.mouse.up()
			await aPage.keyboard.up('ControlOrMeta')
			const moved = await waitFor(
				'verschobener Block beim Trainer',
				() => shapes(tPage),
				(list) =>
					Math.abs((list.find((s) => s.id === pad.id)?.bounds.y ?? 0) - (pad.bounds.y + 120)) < 0.5,
			).catch((e: Error) => e)
			check.expect(
				'Ausgewählter Block verschiebt sich beim Ziehen (keine neue Note), Trainer sieht die neue Lage',
				!(moved instanceof Error) && (await shapes(aPage)).length === count,
				moved instanceof Error ? moved.message : `y ${Math.round(pad.bounds.y)} → +120`,
			)
			await shot(aPage, '13-block-verschoben')
			await aPage.keyboard.press('Delete')
			const deleted = await waitFor(
				'gelöschter Block beim Trainer',
				() => shapes(tPage),
				(list) => !list.some((s) => s.id === pad.id),
			).catch((e: Error) => e)
			check.expect(
				'Teilnehmer löscht den Block (Trainer sieht ihn nicht mehr), abgezogene Notes bleiben',
				!(deleted instanceof Error) && deleted.filter((s) => s.type === 'note').length === 4,
				deleted instanceof Error ? deleted.message : `${deleted.length} Notes bleiben`,
			)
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
