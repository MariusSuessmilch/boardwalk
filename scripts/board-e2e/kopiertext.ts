/**
 * Browser-Ende-zu-Ende-Test Kopier-Symbole (Kopiertexte als Box auf der Folie, `data-kopiertext`) des eigenen Boards:
 * drei Gäste und ein Trainer gleichzeitig im selben Kurs-Board des Testkurses `sample` (Folie 3 „Two copy texts“ mit
 * zwei Kopier-Symbolen), siehe tests/content/.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/kopiertext.ts [--port 5861] [--sync-port 3461] [--headed]
 *
 * Das Skript startet über scripts/board-e2e/lib/board.ts einen eigenen Sync-Server und Vite (temporäres Datenverzeichnis,
 * Testinhalt, nie Port 5173) und beendet sie am Ende. Jeder Client läuft in einem eigenen Chromium: eigene
 * Zwischenablage (Playwright grantPermissions clipboard-read/-write).
 *
 * Prüft in einem frischen Kurs-Board:
 *   1. Folienliste: „Two copy texts“ steht in der Gruppe „Basics“ (vor „Features“)
 *   2. Beispielfolie: zwei Kopier-Symbole im Folien-HTML, Trefferfläche ≥ 28 px
 *   3. Gleichzeitig verschiedene Symbole (A → 1, B → 2, C → 1 mit Notiz-Werkzeug, Trainer → 2): jede Zwischenablage hat
 *      genau den Kopiertext ihres Symbols; danach alle gleichzeitig dasselbe Symbol (2)
 *   4. Kein Sperren, kein Schreiben: keine Auswahl, kein Bearbeiten, kein Auswahlrahmen, Kamera unverändert, keine
 *      Shapes
 *   5. Rückmeldung „Kopiert“ am Symbol, nach ~1,5 s wieder das Kopier-Symbol
 *   6. Touch (hasTouch): Tippen kopiert; Trefferfläche ≥ 44 px unter pointer: coarse
 *   7. http-Fallback: über die Netzwerk-Adresse des Rechners (kein Secure Context, navigator.clipboard fehlt) kopiert
 *      execCommand; gelesen wird die Zwischenablage desselben Browsers über localhost
 *   8. Folie „Text blocks“ ohne markierte Box: kein Symbol. Eine Kopiertext-Karte, die der Test selbst in das
 *      eingefrorene Manifest dieses Boards einträgt (die Testkurse haben keine), öffnet das Panel, „Kopieren“ legt den
 *      Text in die Zwischenablage
 * Screenshots nach reports/board-e2e/<Zeit>-kt-*.png. Exit-Code 1 bei Fehlschlag.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import type { BoardContentManifest, ContentFrame } from '../../src/board/content/types'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import { withoutTitleLine } from '../../src/board/react/layout'
import {
	TEST_CONTENT_DIR,
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoardWith,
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
	const args: Args = { port: 5861, syncPort: 3461, headed: false }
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
const BEISPIEL = 'frame:sample-03-copy-texts'
const KURSFOLIE = 'frame:sample-02-text-blocks'
/** Kopiertext-Karte, die der Test in das eingefrorene Manifest der Folie „Text blocks“ einträgt. */
const KARTE_TITEL = 'Card prompt'
const KARTE_TEXT = '# Card prompt\n\nWrite three questions\nabout the notes on this board.\n'
const SYMBOL = 'button.kt-knopf'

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

/** Erste IPv4-Adresse des Rechners im Netz (für den http-Fallback ohne Secure Context), sonst null. */
function netzAdresse(): string | null {
	for (const liste of Object.values(networkInterfaces())) {
		for (const a of liste ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
	}
	return null
}

const kurz = (text: string) => JSON.stringify(text.length > 60 ? `${text.slice(0, 57)}…` : text)

/** Zustand eines Clients, der sich durchs Kopieren nicht ändern darf. */
async function zustand(page: Page) {
	return page.evaluate(() => {
		const board = (window as unknown as DevWindow).__board!
		const { state } = board.editor
		const { x, y, z } = board.controller.camera
		return {
			selected: state.selectedIds.length,
			editing: state.editingId,
			brush: state.brush,
			tool: state.toolId,
			shapes: board.editor.getPageShapes().length,
			version: board.editor.getShapesVersion(),
			camera: `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(5)}`,
			textauswahl: window.getSelection()?.toString() ?? '',
		}
	})
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	let stack: Stack | null = null
	const check = new Check()
	const errors: string[] = []
	const browsers: Browser[] = []
	const opened: OpenBoard[] = []

	const manifest = JSON.parse(
		readFileSync(join(TEST_CONTENT_DIR, 'public/board-content/sample/manifest.json'), 'utf8'),
	) as BoardContentManifest
	const beispiel = manifest.frames.find((f) => f.id === BEISPIEL)
	if (!beispiel || !manifest.frames.some((f) => f.id === KURSFOLIE)) {
		throw new Error('Beispielfolie oder Kursfolie fehlt im Manifest')
	}
	const datei = (url: string) =>
		readFileSync(join(TEST_CONTENT_DIR, 'public', url.replace(/^\//, '')), 'utf8')
	const texte = beispiel.kopiertexte.map((d) => datei(d.url))

	try {
		// --- Server, Trainer, Kurs-Board, Gäste ----------------------------------------------
		stack = await startStack({ port: args.port, syncPort: args.syncPort, network: true })
		const base = stack.base
		const trainer = await createStaff(stack, 'trainer', 'Tina')
		const board = await createCourseBoard(stack, trainer, { course: 'sample' })
		const anna = await joinAsGuest(stack, board, 'Anna')
		const ben = await joinAsGuest(stack, board, 'Ben')
		const cora = await joinAsGuest(stack, board, 'Cora')
		const dora = await joinAsGuest(stack, board, 'Dora')
		console.log(`Kurs-Board ${board.id}, ${base}/`)

		// Die Testkurse haben keine Kopiertext-Karte (nur Kopier-Symbole auf der Folie). Das Board zeigt den eingefrorenen
		// Folienstand unter <AUTH_DATA_DIR>/inhalte/<Stand>/; der Test trägt dort vor dem ersten Öffnen eine Karte in
		// die Folie „Text blocks“ ein (Manifest und Textdatei), so wie der Import sie für einen Kopiertext aus einer
		// Datei schreibt.
		const eingefroren = join(stack.tempDir, 'auth', 'inhalte', board.stand)
		const frozenManifest = JSON.parse(
			readFileSync(join(eingefroren, 'manifest.json'), 'utf8'),
		) as BoardContentManifest
		const kursfolie = frozenManifest.frames.find((f) => f.id === KURSFOLIE)!
		kursfolie.kopiertexte.push({
			titel: KARTE_TITEL,
			url: `/board/inhalt/${board.stand}/docs/card-prompt.txt`,
			herkunft: 'quelle',
			format: 'markdown',
		})
		mkdirSync(join(eingefroren, 'docs'), { recursive: true })
		writeFileSync(join(eingefroren, 'docs', 'card-prompt.txt'), KARTE_TEXT)
		writeFileSync(join(eingefroren, 'manifest.json'), JSON.stringify(frozenManifest))

		// --- Browser: je Client ein eigenes Chromium (eigene Zwischenablage) ----------------
		const launch = async () => {
			const browser = await chromium.launch({ headless: !args.headed })
			browsers.push(browser)
			return browser
		}
		const permissions = ['clipboard-read', 'clipboard-write']
		const openPage = async (
			account: typeof anna,
			who: string,
			extra: Parameters<typeof openBoardWith>[3] = {},
		) => {
			const o = await openBoardWith(await launch(), stack!, account, {
				board: account.role === 'guest' ? undefined : board.id,
				viewport: VIEWPORT,
				who,
				permissions,
				...extra,
			})
			opened.push(o)
			return o.page
		}
		/** Zur Folie und warten, bis ihr HTML steht (bei der Beispielfolie: mit zwei Symbolen). */
		const zeige = async (page: Page, frame: ContentFrame, symbole: number) => {
			await page.evaluate(
				({ id }) => {
					const b = (window as unknown as DevWindow).__board!
					return b.goTo(b.frameIds.indexOf(id), false)
				},
				{ id: frame.id },
			)
			await page.waitForSelector(`[data-frame-id="${frame.id}"][data-ready="1"]`, {
				timeout: 15000,
			})
			if (symbole)
				await waitFor(
					`${symbole} Symbole`,
					() => page.locator(`[data-frame-id="${frame.id}"] ${SYMBOL}`).count(),
					(n) => n === symbole,
				)
		}
		const symbol = (page: Page, n: number) =>
			page.locator(`[data-frame-id="${BEISPIEL}"] ${SYMBOL}[data-kopier-symbol="${n}"]`)
		const zwischenablage = async (page: Page) => {
			await page.bringToFront()
			return page.evaluate(() => navigator.clipboard.readText())
		}
		const kopiert = (page: Page, n: number) =>
			waitFor(
				`Symbol ${n} zeigt „Kopiert“`,
				() => symbol(page, n).getAttribute('data-state'),
				(s) => s === 'ok',
			)
		const shot = async (page: Page, name: string) => {
			const path = join(OUT_DIR, `${iso}-kt-${name}.png`)
			await page.screenshot({ path })
			console.log(`    Screenshot: ${path}`)
		}

		const namen = ['Anna', 'Ben', 'Cora', 'Tina']
		const pages = [] as Page[]
		for (const [account, name] of [
			[anna, 'Anna'],
			[ben, 'Ben'],
			[cora, 'Cora'],
			[trainer, 'Tina'],
		] as const)
			pages.push(await openPage(account, name))
		const [annaPage, benPage, coraPage, tina] = pages

		// 1. Folienliste
		console.log('1. Folienliste: Beispielfolie in der Gruppe Basics')
		await annaPage.locator('[data-nav-title]').click()
		const liste = await annaPage.evaluate((titel) => {
			const items = [...document.querySelectorAll('.board-nav-list > *')]
			const i = items.findIndex((el) => el.textContent?.includes(titel))
			const gruppeVor = items
				.slice(0, i)
				.reverse()
				.find((el) => el.classList.contains('board-nav-group'))?.textContent
			const gruppeNach = items
				.slice(i + 1)
				.find((el) => el.classList.contains('board-nav-group'))?.textContent
			return { i, gruppeVor, gruppeNach, eintrag: items[i]?.textContent ?? '' }
		}, beispiel.titel)
		check.expect(
			'Folienliste zeigt „Two copy texts“ in der Gruppe Basics, vor Features',
			liste.i >= 0 && liste.gruppeVor === 'Basics' && liste.gruppeNach === 'Features',
			`${liste.eintrag} · Gruppe davor ${liste.gruppeVor}, danach ${liste.gruppeNach}`,
		)
		await annaPage
			.locator('.board-nav-list button', { hasText: beispiel.titel })
			.scrollIntoViewIfNeeded()
		await shot(annaPage, '1-folienliste')
		await annaPage.locator('.board-nav-list button', { hasText: beispiel.titel }).click()

		// 2. Beispielfolie mit Symbolen
		console.log('2. Beispielfolie: Symbole')
		for (const page of pages) await zeige(page, beispiel, 2)
		const masse = await symbol(annaPage, 1).boundingBox()
		check.expect(
			'Zwei Kopier-Symbole im Folien-HTML, Trefferfläche ≥ 28 px',
			!!masse && masse.width >= 28 && masse.height >= 28,
			masse ? `${masse.width.toFixed(1)} × ${masse.height.toFixed(1)} px` : 'kein Symbol',
		)
		await shot(annaPage, '2-beispielfolie')

		// 3./4. Gleichzeitig kopieren, ohne Sperren und ohne Schreiben
		console.log('3. Gleichzeitig verschiedene und gleiche Symbole')
		await coraPage.keyboard.press('n') // Notiz-Werkzeug: ein Klick aufs Symbol darf keine Notiz setzen
		await sleep(800)
		const vorher = await Promise.all(pages.map(zustand))
		const runde = async (wahl: number[], label: string) => {
			await Promise.all(pages.map((page, i) => symbol(page, wahl[i]).click()))
			await Promise.all(pages.map((page, i) => kopiert(page, wahl[i])))
			const inhalt = []
			for (const page of pages) inhalt.push(await zwischenablage(page))
			const ok = inhalt.every((t, i) => t === texte[wahl[i] - 1])
			check.expect(
				`${label}: jede Zwischenablage hat den Text ihres Symbols`,
				ok,
				inhalt
					.map((t, i) => `${namen[i]}→${wahl[i]} ${ok ? kurz(t) : JSON.stringify(t)}`)
					.join(', '),
			)
		}
		await runde([1, 2, 1, 2], 'Verschiedene Symbole (A 1, B 2, C 1, Trainer 2)')
		await shot(annaPage, '3-kopiert')
		await runde([2, 2, 2, 2], 'Alle dasselbe Symbol (2)')

		// Zurück zum Kopier-Symbol nach ~1,5 s
		const zurueck = await waitFor(
			'Symbol wieder neutral',
			() => symbol(annaPage, 2).getAttribute('data-state'),
			(s) => s === null,
			4000,
		).catch((e: Error) => e)
		check.expect(
			'Rückmeldung „Kopiert“ verschwindet nach ~1,5 s',
			!(zurueck instanceof Error),
			zurueck instanceof Error ? zurueck.message : 'wieder Kopier-Symbol',
		)

		await sleep(1500)
		const nachher = await Promise.all(pages.map(zustand))
		const unveraendert = vorher.every((v, i) => JSON.stringify(v) === JSON.stringify(nachher[i]))
		check.expect(
			'Keine Auswahl, kein Bearbeiten, kein Auswahlrahmen, keine Shapes, Kamera unverändert (auch mit Notiz-Werkzeug)',
			unveraendert &&
				nachher.every((z) => z.selected === 0 && !z.editing && !z.brush && z.shapes === 0) &&
				nachher[2].tool === 'note',
			nachher
				.map(
					(z, i) => `${namen[i]}: ${z.selected} ausgewählt, ${z.shapes} Shapes, Werkzeug ${z.tool}`,
				)
				.join('; '),
		)

		// 6. Touch
		console.log('6. Touch: Tippen')
		const doraPage = await openPage(dora, 'Dora', {
			contextOptions: { hasTouch: true, isMobile: false },
		})
		await zeige(doraPage, beispiel, 2)
		const grob = await doraPage.evaluate(() => matchMedia('(pointer: coarse)').matches)
		const touchMasse = await symbol(doraPage, 2).boundingBox()
		await symbol(doraPage, 2).tap()
		await kopiert(doraPage, 2)
		const doraText = await zwischenablage(doraPage)
		const doraZustand = await zustand(doraPage)
		check.expect(
			'Tippen kopiert, ohne Auswahl oder Shape',
			doraText === texte[1] && doraZustand.selected === 0 && doraZustand.shapes === 0,
			`${kurz(doraText)}, ${doraZustand.selected} ausgewählt`,
		)
		check.expect(
			`Trefferfläche bei Touch ≥ ${grob ? 44 : 28} px (pointer: coarse ${grob ? 'ja' : 'nein'})`,
			!!touchMasse &&
				touchMasse.height >= (grob ? 43.5 : 28) &&
				touchMasse.width >= (grob ? 43.5 : 28),
			touchMasse ? `${touchMasse.width.toFixed(1)} × ${touchMasse.height.toFixed(1)} px` : '–',
		)
		await shot(doraPage, '4-touch')

		// 7. http-Fallback (kein Secure Context)
		console.log('7. http ohne Secure Context')
		const ip = netzAdresse()
		if (!ip) check.fail('http-Fallback', 'keine Netzwerk-Adresse gefunden')
		else {
			const origin = `http://${ip}:${args.port}`
			const fallback = await openBoardWith(browsers[0], stack, anna, {
				viewport: VIEWPORT,
				who: 'Anna (http)',
				origin,
				permissions,
			})
			opened.push(fallback)
			const http = fallback.page
			const umgebung = await http.evaluate(() => ({
				secure: window.isSecureContext,
				clipboard: 'clipboard' in navigator && !!navigator.clipboard,
			}))
			await zeige(http, beispiel, 2)
			await symbol(http, 1).click()
			await kopiert(http, 1)
			const gelesen = await zwischenablage(annaPage)
			check.expect(
				'http: execCommand-Fallback kopiert in die Zwischenablage',
				!umgebung.secure && !umgebung.clipboard && gelesen === texte[0],
				`${origin}, isSecureContext ${umgebung.secure}, navigator.clipboard ${umgebung.clipboard ? 'da' : 'fehlt'}, gelesen ${kurz(gelesen)}`,
			)
			await http.close()
		}

		// 8. Folie ohne markierte Box, dazu eine Karte mit Panel
		console.log(`8. Folie ${KURSFOLIE} mit Karte`)
		await zeige(benPage, kursfolie, 0)
		const ohneSymbol = await benPage.locator(`[data-frame-id="${kursfolie.id}"] ${SYMBOL}`).count()
		const anker = kursfolie.kopiertexte.filter((d) => d.anker !== undefined).length
		check.expect(
			`${KURSFOLIE}: kein Kopier-Symbol, weil die Quelle dort keine Box markiert`,
			ohneSymbol === 0 && anker === 0,
			`${ohneSymbol} Symbole, ${anker} verankerte Kopiertexte, ${kursfolie.kopiertexte.length} Karte(n)`,
		)
		// Frame samt Karte darunter einpassen, Karte öffnen, im Panel kopieren
		await benPage.evaluate((box) => (window as unknown as DevWindow).__board!.fitBox(box, false), {
			x: kursfolie.x,
			y: kursfolie.y,
			w: kursfolie.w,
			h: kursfolie.h + 600,
		})
		await benPage.locator(`[data-frame-id="${kursfolie.id}"] .board-doc`).first().click()
		await benPage.locator('.board-panel-copy:not([disabled])').click()
		await waitFor(
			'Panel meldet „Kopiert“',
			() => benPage.locator('.board-panel-copy').textContent(),
			(t) => t === 'Kopiert',
		)
		const doc = kursfolie.kopiertexte[0]
		const erwartet = withoutTitleLine(KARTE_TEXT, doc.titel)
		const panelText = await zwischenablage(benPage)
		check.expect(
			`${KURSFOLIE}: Karte → Panel → „Kopieren“ kopiert den Kopiertext (gemeinsame Hilfsfunktion)`,
			panelText === erwartet,
			kurz(panelText),
		)
		await shot(benPage, '5-kursfolie-karte')
		await benPage.keyboard.press('Escape')

		// Übersicht: Beispielfolie in der Zeile „Basics“
		const reihe = manifest.frames.filter((f) => f.gruppe === 'basics')
		const x0 = Math.min(...reihe.map((f) => f.x))
		const y0 = Math.min(...reihe.map((f) => f.y))
		const x1 = Math.max(...reihe.map((f) => f.x + f.w))
		const y1 = Math.max(...reihe.map((f) => f.y + f.h))
		await tina.evaluate((box) => (window as unknown as DevWindow).__board!.fitBox(box, false), {
			x: x0 - 500,
			y: y0 - 500,
			w: x1 - x0 + 1000,
			h: y1 - y0 + 1000,
		})
		await sleep(600)
		await shot(tina, '6-uebersicht-basics')
		await tina.evaluate(() => (window as unknown as DevWindow).__board!.showAll(false))
		await sleep(600)
		await shot(tina, '7-uebersicht-alles')
		for (const o of opened) errors.push(...o.errors)
	} catch (e) {
		check.fail('Ablauf', e instanceof Error ? (e.stack ?? e.message) : String(e))
	} finally {
		for (const browser of browsers) await browser.close().catch(() => {})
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
