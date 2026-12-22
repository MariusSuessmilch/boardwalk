/**
 * Browser-Ende-zu-Ende-Test: leere Textfelder und Emoji-Platzier-Modus des eigenen Boards, Trainer und Gast im
 * selben Kurs-Board des Testkurses `sample` (Arbeitsfläche „Work area“, Folie 5), jeweils mit Maus und mit Touch
 * (hasTouch), bei Zoom 100 % und 35 %.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/text-emoji.ts [--port 5863] [--sync-port 3463] [--headed]
 *
 * Das Skript startet über scripts/board-e2e/lib/board.ts einen eigenen Sync-Server und Vite (temporäres Datenverzeichnis,
 * Testinhalt, nie Port 5173) und beendet sie am Ende. Der Trainer öffnet das Kurs-Board mit `?board=`, der Gast kommt
 * über den Gruppenlink.
 *
 * Prüft in einem frischen Kurs-Board, je Rolle × Eingabe × Zoom:
 *   1. Text setzen, nichts tippen, daneben klicken: Der Text bleibt mit Platzhalter stehen (auch beim anderen Client)
 *      und ist per Klick/Tipp auswählbar, mit Maus auch per Auswahlrahmen
 *   2. Emoji wählen: Platzier-Modus statt sofortigem Setzen; mit Maus folgt die Vorschau dem Zeiger (Mitte, Größe);
 *      Klick/Tipp setzt die Mitte genau auf den Zeiger, danach Auswahl mit dem Emoji ausgewählt; der andere Client
 *      sieht es an derselben Stelle
 * Einmalig (Gast, Maus, 100 %): Abbruch per Esc, Werkzeugwechsel und Emoji-Knopf, Klick auf Bedienelemente
 * setzt nichts, Undo/Redo in einem Schritt, Shift-Klick, Verschieben, Doppelklick + Tippen, Entf (mit Sync).
 * Zum Schluss die Druckansicht /neu/druck/<Board>/basics: Platzhalter ausgeblendet, im PDF kein „Text“ dazu
 * (Gegenprobe mit erzwungenem Platzhalter), getippter Text steht drin.
 * Screenshots nach reports/board-e2e/<Zeit>-te-*.png. Exit-Code 1 bei Fehlschlag.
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
	const args: Args = { port: 5863, syncPort: 3463, headed: false }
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
/** Schriftgrößen wie in src/board/core/types.ts (Seiten-Einheiten). */
const PAGE_UNIT = 3200 / 1200
const FONT_M = 24 * PAGE_UNIT
const FONT_XL = 44 * PAGE_UNIT
const LINE_HEIGHT = 1.35
const EMPTY_TEXT_WIDTH_EM = 2.2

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
	emoji: string | null
}

const uiState = (page: Page): Promise<UiState> =>
	page.evaluate(() => {
		const { state } = (window as unknown as DevWindow).__board!.editor
		return {
			toolId: state.toolId,
			selectedIds: [...state.selectedIds],
			editingId: state.editingId,
			emoji: state.emoji,
		}
	})

interface TextInfo {
	id: string
	bounds: Box
	content: string
	placeholder: boolean
}

/** Text-Shapes der Seite: Seiten-Bounds, Inhalt (Rohtext), sichtbarer Platzhalter im DOM. */
const texts = (page: Page): Promise<TextInfo[]> =>
	page.evaluate(() => {
		const editor = (window as unknown as DevWindow).__board!.editor
		const plain = (n: { text?: string; content?: unknown[] }): string =>
			(n.text ?? '') + (n.content ?? []).map((c) => plain(c as typeof n)).join('')
		return editor
			.getPageShapes()
			.filter((s) => s.type === 'text')
			.map((s) => {
				const ph = document.querySelector<HTMLElement>(
					`[data-shape-id="${s.id}"] .board-text-placeholder`,
				)
				return {
					id: s.id,
					bounds: editor.getPageBounds(s),
					content: plain((s.props as { richText: { content?: unknown[] } }).richText),
					placeholder: !!ph && ph.offsetWidth > 0 && ph.textContent === 'Text',
				}
			})
	})

const toPage = (page: Page, p: Vec): Promise<Vec> =>
	page.evaluate((pt) => (window as unknown as DevWindow).__board!.editor.screenToPage(pt), p)

const toScreen = (page: Page, p: Vec): Promise<Vec> =>
	page.evaluate((pt) => (window as unknown as DevWindow).__board!.editor.pageToScreen(pt), p)

const center = (b: Box): Vec => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
const near = (a: Vec, b: Vec, tol: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tol
const fmt = (p: Vec) => `${Math.round(p.x * 10) / 10}, ${Math.round(p.y * 10) / 10}`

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

interface Actor {
	name: string
	page: Page
	/** zweiter Client (andere Rolle, Maus) für den Sync */
	other: Page
	touch: boolean
}

interface Spot {
	/** Klickpunkt für den Text (Bildschirm) */
	text: Vec
	/** Zielpunkt fürs Emoji */
	emoji: Vec
	/** freie Stelle auf dem Board (Bearbeitung beenden, Auswahl aufheben) */
	away: Vec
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
		const guest = await joinAsGuest(stack, board, 'Anna Gast')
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
			const tTouch = (await open(true, 'Trainer (Touch)', true)).page
			const aTouch = (await open(true, 'Teilnehmer (Touch)', false)).page
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-te-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameId = await aPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.frameIds[i],
				FRAME_INDEX,
			)

			const press = (actor: Actor, selector: string) =>
				actor.touch ? actor.page.tap(selector) : actor.page.click(selector)
			const pointAt = (actor: Actor, p: Vec) =>
				actor.touch ? actor.page.touchscreen.tap(p.x, p.y) : actor.page.mouse.click(p.x, p.y)
			const pickEmoji = (actor: Actor, emoji: string) =>
				actor.touch
					? actor.page.locator('.board-emoji-row button', { hasText: emoji }).tap()
					: actor.page.locator('.board-emoji-row button', { hasText: emoji }).click()

			/** Leeren Text setzen und daneben klicken; gibt die ID zurück. */
			async function emptyText(actor: Actor, spot: Spot, z: number, label: string) {
				const { page } = actor
				await press(actor, '[data-tool="text"]')
				await pointAt(actor, spot.text)
				const editing = await waitFor(
					'Text in Bearbeitung',
					() => uiState(page),
					(s) => s.editingId !== null,
				)
				const id = editing.editingId!
				await pointAt(actor, spot.away)
				const after = await waitFor(
					'Bearbeitung beendet',
					() => uiState(page),
					(s) => s.editingId === null,
				)
				const mine = (await texts(page)).find((t) => t.id === id)
				const expectedW = FONT_M * EMPTY_TEXT_WIDTH_EM
				check.expect(
					`${label}: leerer Text bleibt mit Platzhalter stehen`,
					!!mine &&
						mine.placeholder &&
						mine.content === '' &&
						Math.abs(mine.bounds.w - expectedW) < 0.5 &&
						Math.abs(mine.bounds.h - FONT_M * LINE_HEIGHT) < 1 &&
						after.selectedIds.length === 0,
					mine
						? `${Math.round(mine.bounds.w)} × ${Math.round(mine.bounds.h)} Einheiten, Platzhalter ${mine.placeholder}, Auswahl ${after.selectedIds.length}`
						: 'Text fehlt',
				)
				const remote = await waitFor(
					'leerer Text beim anderen Client',
					() => texts(actor.other),
					(list) => list.some((t) => t.id === id && t.placeholder),
				).catch((e: Error) => e)
				check.expect(
					`${label}: anderer Client sieht den leeren Text mit Platzhalter`,
					!(remote instanceof Error),
					remote instanceof Error ? remote.message : 'ja',
				)
				// Klick/Tipp mitten in den Platzhalter wählt ihn aus
				const c = await toScreen(page, center(mine?.bounds ?? { x: 0, y: 0, w: 0, h: 0 }))
				await pointAt(actor, c)
				const clicked = await uiState(page)
				check.expect(
					`${label}: per ${actor.touch ? 'Tipp' : 'Klick'} auswählbar`,
					clicked.selectedIds.length === 1 && clicked.selectedIds[0] === id,
					`Auswahl ${JSON.stringify(clicked.selectedIds)} bei ${fmt(c)} px, Zoom ${z}`,
				)
				if (!actor.touch && mine) {
					// Auswahlrahmen, der den Text nur anschneidet
					await pointAt(actor, spot.away)
					const tl = await toScreen(page, mine.bounds)
					await page.mouse.move(tl.x - 30, tl.y - 30)
					await page.mouse.down()
					await page.mouse.move(tl.x + 6, tl.y + 6, { steps: 6 })
					await page.mouse.up()
					const brushed = await uiState(page)
					check.expect(
						`${label}: per Auswahlrahmen auswählbar`,
						brushed.selectedIds.length === 1 && brushed.selectedIds[0] === id,
						`Auswahl ${JSON.stringify(brushed.selectedIds)}`,
					)
				}
				return id
			}

			/** Emoji wählen und an `spot.emoji` setzen; prüft Vorschau (Maus), Position, Auswahl, Sync. */
			async function placeEmoji(actor: Actor, spot: Spot, z: number, label: string, emoji: string) {
				const { page } = actor
				const before = new Set((await texts(page)).map((t) => t.id))
				await press(actor, '.board-emoji-fab')
				await pickEmoji(actor, emoji)
				const placing = await uiState(page)
				const panelGone = (await page.locator('.board-emoji-panel').count()) === 0
				check.expect(
					`${label}: Klick im Panel startet den Platzier-Modus (setzt noch nichts)`,
					placing.toolId === 'emoji' &&
						placing.emoji === emoji &&
						panelGone &&
						(await texts(page)).length === before.size,
					`Werkzeug ${placing.toolId}, Emoji ${placing.emoji}, Panel zu ${panelGone}`,
				)
				const preview = page.locator('[data-emoji-preview]')
				if (actor.touch) {
					const visible = await preview.evaluate((el) => getComputedStyle(el).visibility)
					check.expect(`${label}: keine Hover-Vorschau bei Touch`, visible === 'hidden', visible)
				} else {
					await page.mouse.move(spot.emoji.x - 60, spot.emoji.y + 40)
					await page.mouse.move(spot.emoji.x, spot.emoji.y, { steps: 4 })
					await page.waitForTimeout(80)
					const rect = await preview.boundingBox()
					const box = rect && { x: rect.x, y: rect.y, w: rect.width, h: rect.height }
					const visible = await preview.evaluate((el) => getComputedStyle(el).visibility)
					const ok =
						!!box &&
						visible === 'visible' &&
						near(center(box), spot.emoji, 1.5) &&
						Math.abs(box.w - FONT_XL * z) < 2 &&
						Math.abs(box.h - FONT_XL * LINE_HEIGHT * z) < 2
					check.expect(
						`${label}: Vorschau sitzt mittig am Zeiger in Endgröße`,
						ok,
						box
							? `Mitte ${fmt(center(box))} px (Zeiger ${fmt(spot.emoji)}), ${Math.round(box.w)} × ${Math.round(box.h)} px`
							: 'keine Vorschau',
					)
				}
				const target = await toPage(page, spot.emoji)
				await pointAt(actor, spot.emoji)
				const created = await waitFor(
					'Emoji gesetzt',
					() => texts(page),
					(list) => list.some((t) => !before.has(t.id) && t.content === emoji),
				).catch((e: Error) => e)
				if (created instanceof Error) {
					check.fail(`${label}: Emoji am Zeiger gesetzt`, created.message)
					return ''
				}
				const placed = created.find((t) => !before.has(t.id) && t.content === emoji)!
				const after = await uiState(page)
				const tol = 1 / z
				check.expect(
					`${label}: Mitte genau am Zeiger, danach Auswahl mit dem Emoji ausgewählt`,
					near(center(placed.bounds), target, tol) &&
						after.toolId === 'select' &&
						after.emoji === null &&
						after.selectedIds.length === 1 &&
						after.selectedIds[0] === placed.id,
					`Mitte ${fmt(center(placed.bounds))}, Ziel ${fmt(target)} (Toleranz ${tol.toFixed(1)} Einheiten), Werkzeug ${after.toolId}, Auswahl ${after.selectedIds.length}`,
				)
				const remote = await waitFor(
					'Emoji beim anderen Client',
					() => texts(actor.other),
					(list) => list.some((t) => t.id === placed.id),
				).catch((e: Error) => e)
				const remoteBounds =
					remote instanceof Error ? null : remote.find((t) => t.id === placed.id)!.bounds
				check.expect(
					`${label}: anderer Client sieht das Emoji an derselben Stelle`,
					!!remoteBounds && near(center(remoteBounds), center(placed.bounds), 0.01),
					remoteBounds ? fmt(center(remoteBounds)) : String(remote),
				)
				return placed.id
			}

			const actors = {
				aMouse: { name: 'Teilnehmer, Maus', page: aPage, other: tPage, touch: false },
				tMouse: { name: 'Trainer, Maus', page: tPage, other: aPage, touch: false },
				aTouch: { name: 'Teilnehmer, Touch', page: aTouch, other: tPage, touch: true },
				tTouch: { name: 'Trainer, Touch', page: tTouch, other: aPage, touch: true },
			} satisfies Record<string, Actor>

			// Spots: bei 100 % mittig, bei 35 % außen herum (dort liegen die 100-%-Shapes in der Mitte).
			const spots: Record<string, Record<number, Spot>> = {
				aMouse: {
					1: { text: { x: 420, y: 330 }, emoji: { x: 640, y: 330 }, away: { x: 640, y: 620 } },
					0.35: { text: { x: 200, y: 175 }, emoji: { x: 330, y: 175 }, away: { x: 560, y: 690 } },
				},
				tMouse: {
					1: { text: { x: 420, y: 470 }, emoji: { x: 640, y: 470 }, away: { x: 640, y: 620 } },
					0.35: { text: { x: 200, y: 640 }, emoji: { x: 330, y: 640 }, away: { x: 560, y: 690 } },
				},
				aTouch: {
					1: { text: { x: 800, y: 330 }, emoji: { x: 1040, y: 330 }, away: { x: 1040, y: 620 } },
					0.35: { text: { x: 880, y: 175 }, emoji: { x: 990, y: 175 }, away: { x: 560, y: 690 } },
				},
				tTouch: {
					1: { text: { x: 800, y: 470 }, emoji: { x: 1040, y: 470 }, away: { x: 1040, y: 620 } },
					0.35: { text: { x: 880, y: 640 }, emoji: { x: 990, y: 640 }, away: { x: 560, y: 690 } },
				},
			}

			// --- Einmalig: Teilnehmer, Maus, 100 % ---------------------------------------------
			console.log('1. Teilnehmer, Maus, Zoom 100 %: leerer Text')
			const a1 = actors.aMouse
			const s1 = spots.aMouse[1]
			for (const page of [aPage, tPage, aTouch, tTouch]) await setZoom(page, 1)
			const leer1 = await emptyText(a1, s1, 1, 'Teilnehmer, Maus, 100 %')
			await aPage.mouse.click(s1.away.x, s1.away.y)
			await shot(aPage, '1-leer-unausgewaehlt')
			const b1 = (await texts(aPage)).find((t) => t.id === leer1)!.bounds
			const c1 = await toScreen(aPage, center(b1))
			await aPage.mouse.click(c1.x, c1.y)
			await shot(aPage, '2-leer-ausgewaehlt')

			console.log('2. Teilnehmer, Maus, Zoom 100 %: Abbruch und Bedienelemente')
			const cancelled: string[] = []
			const stillNone = async () => (await texts(aPage)).filter((t) => t.content !== '').length
			const countBefore = await stillNone()
			// Esc
			await aPage.click('.board-emoji-fab')
			await pickEmoji(a1, '👍')
			await aPage.mouse.move(s1.emoji.x, s1.emoji.y)
			await aPage.keyboard.press('Escape')
			if ((await uiState(aPage)).toolId === 'select') cancelled.push('Esc')
			// Werkzeugwechsel über die Leiste
			await aPage.click('.board-emoji-fab')
			await pickEmoji(a1, '👍')
			await aPage.click('[data-tool="note"]')
			const afterSwitch = await uiState(aPage)
			if (afterSwitch.toolId === 'note' && afterSwitch.emoji === null) cancelled.push('Werkzeug')
			await aPage.keyboard.press('v')
			// Emoji-Knopf erneut
			await aPage.click('.board-emoji-fab')
			await pickEmoji(a1, '👍')
			await aPage.click('.board-emoji-fab')
			const afterFab = await uiState(aPage)
			const panelClosed = (await aPage.locator('.board-emoji-panel').count()) === 0
			if (afterFab.toolId === 'select' && panelClosed) cancelled.push('Emoji-Knopf')
			check.expect(
				'Abbruch per Esc, Werkzeugwechsel und Emoji-Knopf setzt nichts',
				cancelled.length === 3 && (await stillNone()) === countBefore,
				cancelled.join(', '),
			)
			// Klick auf Bedienelemente (Kopf-Panel, Leiste, Zoom-Leiste) setzt nichts; Vorschau nur über dem Board
			await aPage.click('.board-emoji-fab')
			await pickEmoji(a1, '👍')
			await aPage.mouse.move(s1.emoji.x, s1.emoji.y, { steps: 3 })
			await aPage.mouse.move(150, 37, { steps: 3 })
			await aPage.waitForTimeout(80)
			const hiddenOverUi = await aPage
				.locator('[data-emoji-preview]')
				.evaluate((el) => getComputedStyle(el).visibility)
			await aPage.click('.board-header-title')
			// Innenabstand der Panels (keine Knöpfe): Werkzeugleiste links, Zoom-Leiste unten rechts
			for (const selector of ['.board-tools', '.board-zoom']) {
				const box = (await aPage.locator(selector).boundingBox())!
				await aPage.mouse.click(box.x + 2, box.y + box.height / 2)
			}
			const afterUi = await uiState(aPage)
			check.expect(
				'Klicks auf Bedienelemente setzen nichts, Vorschau dort ausgeblendet',
				afterUi.toolId === 'emoji' &&
					(await stillNone()) === countBefore &&
					hiddenOverUi === 'hidden',
				`Werkzeug ${afterUi.toolId}, Vorschau über dem Kopf-Panel ${hiddenOverUi}`,
			)
			await aPage.keyboard.press('Escape')

			console.log('3. Teilnehmer, Maus, Zoom 100 %: Emoji setzen, Undo/Redo')
			await aPage.click('.board-emoji-fab')
			await pickEmoji(a1, '🚀')
			await aPage.mouse.move(s1.emoji.x - 60, s1.emoji.y + 40)
			await aPage.mouse.move(s1.emoji.x, s1.emoji.y, { steps: 4 })
			await aPage.waitForTimeout(80)
			await shot(aPage, '3-emoji-vorschau')
			await aPage.keyboard.press('Escape')
			const emoji1 = await placeEmoji(a1, s1, 1, 'Teilnehmer, Maus, 100 %', '🚀')
			await aPage.mouse.move(s1.away.x, s1.away.y)
			await shot(aPage, '4-emoji-gesetzt')
			await aPage.keyboard.press('ControlOrMeta+z')
			const undone = await waitFor(
				'Undo beim Trainer',
				() => texts(tPage),
				(list) => !list.some((t) => t.id === emoji1),
			).catch((e: Error) => e)
			await aPage.keyboard.press('ControlOrMeta+Shift+z')
			const redone = await waitFor(
				'Redo beim Trainer',
				() => texts(tPage),
				(list) => list.some((t) => t.id === emoji1),
			).catch((e: Error) => e)
			check.expect(
				'Undo nimmt das Platzieren in einem Schritt zurück (Redo stellt es wieder her)',
				!(undone instanceof Error) && !(redone instanceof Error),
				undone instanceof Error ? undone.message : redone instanceof Error ? redone.message : 'ja',
			)

			console.log(
				'4. Teilnehmer, Maus, Zoom 100 %: leerer Text mit Shift-Klick, Verschieben, Doppelklick, Entf',
			)
			const eb = (await texts(aPage)).find((t) => t.id === emoji1)!.bounds
			const ec = await toScreen(aPage, center(eb))
			await aPage.mouse.click(s1.away.x, s1.away.y)
			await aPage.mouse.click(ec.x, ec.y)
			await aPage.keyboard.down('Shift')
			await aPage.mouse.click(c1.x, c1.y)
			await aPage.keyboard.up('Shift')
			const both = await uiState(aPage)
			check.expect(
				'Shift-Klick nimmt den leeren Text zur Auswahl dazu',
				both.selectedIds.length === 2 && both.selectedIds.includes(leer1),
				JSON.stringify(both.selectedIds),
			)
			await aPage.mouse.click(s1.away.x, s1.away.y)
			await aPage.keyboard.down('ControlOrMeta')
			await aPage.mouse.move(c1.x, c1.y)
			await aPage.mouse.down()
			await aPage.mouse.move(c1.x, c1.y - 70, { steps: 6 })
			await aPage.mouse.up()
			await aPage.keyboard.up('ControlOrMeta')
			const movedRemote = await waitFor(
				'verschobener Text beim Trainer',
				() => texts(tPage),
				(list) => Math.abs((list.find((t) => t.id === leer1)?.bounds.y ?? 0) - (b1.y - 70)) < 0.5,
			).catch((e: Error) => e)
			check.expect(
				'Leerer Text lässt sich verschieben (Trainer sieht die neue Lage)',
				!(movedRemote instanceof Error),
				movedRemote instanceof Error
					? movedRemote.message
					: `y ${Math.round(b1.y)} → ${Math.round(b1.y - 70)}`,
			)
			await aPage.mouse.dblclick(c1.x, c1.y - 70)
			await aPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await aPage.keyboard.type('Neu')
			await aPage.keyboard.press('Escape')
			const typedRemote = await waitFor(
				'getippter Text beim Trainer',
				() => texts(tPage),
				(list) => list.find((t) => t.id === leer1)?.content === 'Neu',
			).catch((e: Error) => e)
			const typedLocal = (await texts(aPage)).find((t) => t.id === leer1)
			check.expect(
				'Doppelklick bearbeitet den leeren Text wieder (Platzhalter weg, Trainer sieht „Neu“)',
				!(typedRemote instanceof Error) && typedLocal?.placeholder === false,
				typedRemote instanceof Error ? typedRemote.message : 'Neu',
			)

			console.log('5. Trainer, Maus, Zoom 100 %')
			const leer2 = await emptyText(actors.tMouse, spots.tMouse[1], 1, 'Trainer, Maus, 100 %')
			await placeEmoji(actors.tMouse, spots.tMouse[1], 1, 'Trainer, Maus, 100 %', '✅')
			await shot(tPage, '5-trainer-100')
			// Leeren Text löschen: Auswahl per Klick, Entf
			const b2 = (await texts(tPage)).find((t) => t.id === leer2)!.bounds
			const c2 = await toScreen(tPage, center(b2))
			await tPage.mouse.click(c2.x, c2.y)
			await tPage.keyboard.press('Delete')
			const deleted = await waitFor(
				'gelöschter Text beim Teilnehmer',
				() => texts(aPage),
				(list) => !list.some((t) => t.id === leer2),
			).catch((e: Error) => e)
			check.expect(
				'Leerer Text lässt sich löschen (auch beim Teilnehmer weg)',
				!(deleted instanceof Error),
				deleted instanceof Error ? deleted.message : 'ja',
			)

			console.log('6. Touch, Zoom 100 %')
			await emptyText(actors.aTouch, spots.aTouch[1], 1, 'Teilnehmer, Touch, 100 %')
			await placeEmoji(actors.aTouch, spots.aTouch[1], 1, 'Teilnehmer, Touch, 100 %', '💡')
			await shot(aTouch, '6-touch-teilnehmer-100')
			await emptyText(actors.tTouch, spots.tTouch[1], 1, 'Trainer, Touch, 100 %')
			await placeEmoji(actors.tTouch, spots.tTouch[1], 1, 'Trainer, Touch, 100 %', '⭐')

			console.log('7. Zoom 35 %')
			for (const page of [aPage, tPage, aTouch, tTouch]) await setZoom(page, 0.35)
			await emptyText(actors.aMouse, spots.aMouse[0.35], 0.35, 'Teilnehmer, Maus, 35 %')
			await shot(aPage, '7-z35-leer-ausgewaehlt')
			await aPage.click('.board-emoji-fab')
			await pickEmoji(a1, '🎯')
			const p35 = spots.aMouse[0.35].emoji
			await aPage.mouse.move(p35.x - 60, p35.y + 40)
			await aPage.mouse.move(p35.x, p35.y, { steps: 4 })
			await aPage.waitForTimeout(80)
			await shot(aPage, '8-z35-emoji-vorschau')
			await aPage.keyboard.press('Escape')
			await placeEmoji(actors.aMouse, spots.aMouse[0.35], 0.35, 'Teilnehmer, Maus, 35 %', '🎯')
			await emptyText(actors.tMouse, spots.tMouse[0.35], 0.35, 'Trainer, Maus, 35 %')
			await placeEmoji(actors.tMouse, spots.tMouse[0.35], 0.35, 'Trainer, Maus, 35 %', '🔥')
			await emptyText(actors.aTouch, spots.aTouch[0.35], 0.35, 'Teilnehmer, Touch, 35 %')
			await placeEmoji(actors.aTouch, spots.aTouch[0.35], 0.35, 'Teilnehmer, Touch, 35 %', '❤️')
			await emptyText(actors.tTouch, spots.tTouch[0.35], 0.35, 'Trainer, Touch, 35 %')
			await placeEmoji(actors.tTouch, spots.tTouch[0.35], 0.35, 'Trainer, Touch, 35 %', '👏')
			await shot(tPage, '9-trainer-sieht-alles-35')

			// --- Druckansicht -------------------------------------------------------------------
			console.log('8. Druckansicht (Backup-PDF)')
			const leereImFrame = (await texts(tPage)).filter(
				(t) => t.content === '' && t.placeholder,
			).length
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
			const dom = await druck.evaluate((id) => {
				const section = document.querySelector(`[data-druck-frame="${id}"]`)
				const empty = [...(section?.querySelectorAll('.board-text[data-empty]') ?? [])]
				return {
					empty: empty.length,
					shownPlaceholders: empty.filter((el) => {
						const ph = el.querySelector('.board-text-placeholder')
						return ph && getComputedStyle(ph).display !== 'none'
					}).length,
				}
			}, frameId)
			const pdfNormal = await druck.pdf({ printBackground: true, preferCSSPageSize: true })
			await druck
				.locator(`[data-druck-frame="${frameId}"]`)
				.screenshot({ path: join(OUT_DIR, `${iso}-te-10-druck.png`) })
			console.log(`    Screenshot: ${join(OUT_DIR, `${iso}-te-10-druck.png`)}`)
			await druck.addStyleTag({
				content: '.druck-root .board-text-placeholder { display: inline !important; }',
			})
			const pdfForced = await druck.pdf({ printBackground: true, preferCSSPageSize: true })
			const count = (text: string, word: string) => text.split(word).length - 1
			const normalText = await pdfText(pdfNormal)
			const forcedText = await pdfText(pdfForced)
			const normal = count(normalText, 'Text')
			const forced = count(forcedText, 'Text')
			check.expect(
				'Druckansicht: leere Texte ohne Platzhalter, im PDF kein „Text“ dazu (Gegenprobe), „Neu“ steht drin',
				dom.empty === leereImFrame &&
					dom.empty > 0 &&
					dom.shownPlaceholders === 0 &&
					forced - normal === dom.empty &&
					normalText.includes('Neu'),
				`${status}; ${dom.empty} leere Texte im Frame (Board: ${leereImFrame}), sichtbare Platzhalter ${dom.shownPlaceholders}; „Text“ im PDF ${normal}, mit erzwungenem Platzhalter ${forced}`,
			)
			await druck.close()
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
