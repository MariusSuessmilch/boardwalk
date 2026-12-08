/**
 * Browser end-to-end test, trainer guide: trainer and guest on the same course board of the test course `sample`
 * (staff only guide, notes mode, one slide without a note) and `sample-wide` (no guide), see tests/content/.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/leitfaden.ts [--port 5832] [--sync-port 3432] [--headed]
 *
 * It starts its own sync server and Vite dev server on a temporary data directory and the test content root
 * (scripts/board-e2e/lib/board.ts), and stops them at the end. Expectations come from
 * tests/content/built/server/board-content/sample/leitfaden.json. Checks:
 *   1. Guest: no guide button, no request to the route and no guide chunk; direct call 403, without sign-in 401
 *   2. Trainer: nothing loaded before opening; open the guide on slide 3: title and text of this slide
 *   3. The panel covers neither the panel at the top right nor the timer, the zoom bar or the slide navigation
 *      (1440 x 900 and 1280 x 800)
 *   4. Next (›) shows the next slide without a new request; collapsing leaves only the head; double click on a slide
 *      makes it the current one; the slide without a note reports "Für diese Folie gibt es keinen Leitfaden."
 *   5. "Im eigenen Fenster": the window shows the current slide, the panel in the board closes; the trainer
 *      navigates, the window follows
 *   6. The trainer switches to the course board of `sample-wide` (a course without a guide): the open window follows
 *      the course of the board and says so, and after the way back it shows the guide of the current slide again
 * Screenshots to reports/board-e2e/<time>-lf-*.png. Exit code 1 on failure.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import type { BoardContentManifest, LeitfadenDatei } from '../../src/board/content/types'
import {
	TEST_CONTENT_DIR,
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoard,
	startStack,
	stopStack,
	type Stack,
} from './lib/board'

/** Dev handle of the page (usable only inside page.evaluate). */
type DevWindow = { __board?: BoardDevHandle }

interface Args {
	port: number
	syncPort: number
	headed: boolean
}

function parseArgs(argv: string[]): Args {
	const args: Args = { port: 5832, syncPort: 3432, headed: false }
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--sync-port') args.syncPort = Number(argv[++i])
		else if (a === '--headed') args.headed = true
		else throw new Error(`Unknown argument ${a}`)
	}
	return args
}

const ROOT = resolve(import.meta.dirname, '../..')
const OUT_DIR = join(ROOT, 'reports/board-e2e')
const BIG = { width: 1440, height: 900 }
const SMALL = { width: 1280, height: 800 }
/** "Slide 3" = index 2 in the manifest */
const FRAME_INDEX = 2
const SAMPLE = 'sample'
const WIDE = 'sample-wide'
const ROUTE = `/board/leitfaden/${SAMPLE}`
const NO_NOTE = 'A slide without a guide note'
const NO_NOTE_HINT = 'Für diese Folie gibt es keinen Leitfaden.'
const NO_GUIDE_HINT = 'Für dieses Modul gibt es keinen Leitfaden.'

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

/** First sentence of running text from the HTML of a slide's note (without tags), shortened. */
function textProbe(html: string): string {
	const paragraph = /<(?:p|li)>([\s\S]*?)<\/(?:p|li)>/.exec(html)?.[1] ?? ''
	return paragraph
		.replace(/<[^>]+>/g, '')
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 40)
}

/**
 * Records the requests of a page that concern the guide: the route and the panel code. Only LeitfadenSlot is left out
 * (the switch in the start path, part of the BoardPage chunk in the build).
 */
function guideRequests(page: Page): string[] {
	const urls: string[] = []
	page.on('request', (r) => {
		const url = r.url()
		if (/leitfaden/i.test(url) && !/LeitfadenSlot/.test(url)) urls.push(url)
	})
	return urls
}

type Rect = { x: number; y: number; width: number; height: number }
const intersects = (a: Rect, b: Rect) =>
	a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Does the panel cover one of the fixed controls? Returns the names of those it hits. */
async function covers(page: Page): Promise<{ panel: Rect | null; hits: string[] }> {
	const panel = await page.locator('[data-leitfaden-panel]').boundingBox()
	if (!panel) return { panel: null, hits: ['panel missing'] }
	const hits: string[] = []
	for (const [name, selector] of [
		['panel at the top right', '.board-topright'],
		['timer', '.kurs-timer'],
		['zoom bar', '.board-zoom'],
		['slide navigation', '.board-nav'],
	] as const) {
		const box = await page.locator(selector).boundingBox()
		if (!box) hits.push(`${name} not visible`)
		else if (intersects(panel, box)) hits.push(name)
	}
	return { panel, hits }
}

/** Go to a slide of the board and wait until the panel shows its title. */
async function toSlide(page: Page, index: number, title: string) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), index)
	await page
		.waitForFunction(
			(t) => document.querySelector('[data-leitfaden-titel]')?.textContent === t,
			title,
			{ timeout: 5000 },
		)
		.catch(() => {})
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	const errors: string[] = []
	const file = JSON.parse(
		readFileSync(join(TEST_CONTENT_DIR, `server/board-content/${SAMPLE}/leitfaden.json`), 'utf8'),
	) as LeitfadenDatei
	const manifest = JSON.parse(
		readFileSync(join(TEST_CONTENT_DIR, `public/board-content/${SAMPLE}/manifest.json`), 'utf8'),
	) as BoardContentManifest
	let stack: Stack | null = null

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const base = stack.base
		const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
		const board = await createCourseBoard(stack, trainer, { course: SAMPLE })
		const wideBoard = await createCourseBoard(stack, trainer, { course: WIDE })
		const guest = await joinAsGuest(stack, board, 'Gina Guest')
		console.log(`Board ${board.id}, ${base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-lf-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameIds = (page: Page) =>
				page.evaluate(() => (window as unknown as DevWindow).__board!.frameIds)
			const title = (page: Page) =>
				page
					.locator('[data-leitfaden-titel]')
					.textContent()
					.then((t) => t ?? '')
			const settle = async (page: Page) => {
				await page.evaluate(
					(i) => (window as unknown as DevWindow).__board!.goTo(i, false),
					FRAME_INDEX,
				)
				await page.waitForTimeout(400)
			}

			// 1. Guest
			console.log('1. Guest')
			const g = await openBoard(browser, stack, guest)
			errors.push(...g.errors)
			const gRequests = guideRequests(g.page)
			await settle(g.page)
			const ids = await frameIds(g.page)
			const expected = ids.map((id) => file.folien.find((f) => f.frameId === id))
			const withoutNote = manifest.frames.filter((f) => f.titel === NO_NOTE).map((f) => f.id)
			check.expect(
				'The guide covers every slide of the course except the one without a note',
				expected.every((f, i) => !!f === !withoutNote.includes(ids[i])) &&
					file.folien.length === ids.length - withoutNote.length,
				`${expected.filter(Boolean).length} of ${ids.length}, without note ${withoutNote.length}`,
			)
			const button = await g.page.locator('[data-leitfaden]').count()
			const panel = await g.page.locator('[data-leitfaden-panel]').count()
			check.expect('Guest: no guide button, no panel', button + panel === 0, `${button}/${panel}`)
			check.expect(
				'Guest: no request to the route, no guide chunk',
				gRequests.length === 0,
				gRequests.length ? gRequests.join(', ') : 'none',
			)
			const direct = await g.page.request.get(`${base}${ROUTE}`)
			const anonymous = await fetch(`${base}${ROUTE}`)
			check.expect(
				'Direct call: guest 403, without sign-in 401',
				direct.status() === 403 && anonymous.status === 401,
				`${direct.status()} / ${anonymous.status}`,
			)
			await shot(g.page, 'guest-1440')
			await g.page.setViewportSize(SMALL)
			await g.page.waitForTimeout(300)
			await shot(g.page, 'guest-1280')

			// 2. Trainer opens the guide on slide 3
			console.log('2. Trainer opens the guide on slide 3')
			const t = await openBoard(browser, stack, trainer, { board: board.id })
			errors.push(...t.errors)
			const tPage = t.page
			const tRequests = guideRequests(tPage)
			await settle(tPage)
			const routeCalls = () => tRequests.filter((u) => u.includes(ROUTE)).length
			await tPage.waitForSelector('[data-leitfaden]')
			check.expect(
				'Trainer: no guide data loaded before opening',
				routeCalls() === 0,
				`${routeCalls()}`,
			)
			// presenting is off (praesentieren.ts): staff sees no button, hiding stays
			const presenting = await tPage.locator('[data-kurs-follow-all]').count()
			check.expect(
				'Trainer: no presenting button (switch off)',
				presenting === 0 && (await tPage.locator('[data-kurs-hide]').count()) === 1,
				`${presenting}`,
			)
			const third = expected[FRAME_INDEX]!
			await tPage.locator('[data-leitfaden]').click()
			await tPage
				.waitForFunction(
					(x) => document.querySelector('[data-leitfaden-titel]')?.textContent === x,
					third.titel,
					{ timeout: 8000 },
				)
				.catch(() => {})
			const text3 = (await tPage.locator('[data-leitfaden-text]').textContent()) ?? ''
			const probe3 = textProbe(third.html)
			check.expect(
				'Slide 3: title and text of the matching note',
				(await title(tPage)) === third.titel && probe3.length > 10 && text3.includes(probe3),
				`"${await title(tPage)}", text contains "${probe3}"`,
			)
			const place = (await tPage.locator('.lf-ort').textContent()) ?? ''
			check.expect(
				'Head names the row and the slide',
				place === `Leitfaden · Basics · Folie ${third.nr}`,
				place,
			)
			check.expect('Exactly one request to the route', routeCalls() === 1, `${routeCalls()}`)

			// 3. Geometry at 1440 x 900 and 1280 x 800
			console.log('3. The panel covers no controls')
			for (const [name, size] of [
				['1440', BIG],
				['1280', SMALL],
			] as const) {
				await tPage.setViewportSize(size)
				await tPage.waitForTimeout(300)
				const { panel: box, hits } = await covers(tPage)
				check.expect(
					`${size.width} x ${size.height}: panel clear of the panel at the top right, timer, zoom, navigation`,
					hits.length === 0,
					hits.length
						? hits.join(', ')
						: `panel ${Math.round(box!.width)} x ${Math.round(box!.height)} at x ${Math.round(box!.x)}, y ${Math.round(box!.y)}`,
				)
				await shot(tPage, `trainer-panel-${name}`)
			}
			await tPage.setViewportSize(BIG)
			await tPage.waitForTimeout(300)

			// 4. Next, collapse, double click, slide without a note
			console.log('4. Navigate and collapse')
			const fourth = expected[FRAME_INDEX + 1]!
			await tPage.locator('[data-nav-next]').click()
			await tPage
				.waitForFunction(
					(x) => document.querySelector('[data-leitfaden-titel]')?.textContent === x,
					fourth.titel,
					{ timeout: 5000 },
				)
				.catch(() => {})
			const index = await tPage.evaluate(() => (window as unknown as DevWindow).__board!.index)
			const text4 = (await tPage.locator('[data-leitfaden-text]').textContent()) ?? ''
			check.expect(
				'Next (›): content changes to the next slide, without a new request',
				index === FRAME_INDEX + 1 &&
					(await title(tPage)) === fourth.titel &&
					text4.includes(textProbe(fourth.html)) &&
					routeCalls() === 1,
				`slide ${index + 1}: "${await title(tPage)}", requests ${routeCalls()}`,
			)
			await tPage.locator('[data-leitfaden-einklappen]').click()
			const collapsed = {
				text: await tPage.locator('[data-leitfaden-text]').count(),
				height: (await tPage.locator('[data-leitfaden-panel]').boundingBox())?.height ?? 0,
			}
			check.expect(
				'Collapsed, only the head remains',
				collapsed.text === 0 && collapsed.height > 30 && collapsed.height < 120,
				`${Math.round(collapsed.height)} px high`,
			)
			await shot(tPage, 'trainer-collapsed')
			await tPage.locator('[data-leitfaden-einklappen]').click()

			console.log('4a. Double click on a slide')
			for (let i = 0; i < 3; i++) await tPage.locator('[data-zoom-out]').click()
			await tPage.waitForTimeout(600)
			const target = expected[FRAME_INDEX]!
			const targetBox = await tPage
				.locator(`.board-frame[data-frame-id="${ids[FRAME_INDEX]}"]`)
				.boundingBox()
			if (targetBox) {
				// a point in the slide, clear of the toolbar on the left and the guide panel on the right
				const x = Math.min(Math.max(targetBox.x + targetBox.width / 2, 140), 1000)
				const y = Math.min(Math.max(targetBox.y + targetBox.height * 0.3, 140), 700)
				await tPage.mouse.dblclick(x, y)
				await tPage
					.waitForFunction(
						(x) => document.querySelector('[data-leitfaden-titel]')?.textContent === x,
						target.titel,
						{ timeout: 5000 },
					)
					.catch(() => {})
			}
			const indexAfter = await tPage.evaluate(() => (window as unknown as DevWindow).__board!.index)
			check.expect(
				'Double click on a slide makes it the current one, the guide follows',
				!!targetBox && indexAfter === FRAME_INDEX && (await title(tPage)) === target.titel,
				`slide ${indexAfter + 1}: "${await title(tPage)}"`,
			)
			await shot(tPage, 'trainer-double-click')

			console.log('4b. Slide without a note')
			const noNoteIndex = ids.findIndex((id) => withoutNote.includes(id))
			await tPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.goTo(i, false),
				noNoteIndex,
			)
			const hint = await tPage
				.waitForFunction(
					(x) => document.querySelector('[data-leitfaden-panel] .lf-hinweis')?.textContent === x,
					NO_NOTE_HINT,
					{ timeout: 5000 },
				)
				.then(() => true)
				.catch(() => false)
			check.expect(
				`"${NO_NOTE}": the panel says "${NO_NOTE_HINT}"`,
				hint,
				(await tPage.locator('[data-leitfaden-panel] .lf-hinweis').textContent()) ?? '–',
			)
			await tPage
				.waitForSelector(`[data-frame-id="${ids[noNoteIndex]}"][data-ready="1"]`, { timeout: 8000 })
				.catch(() => {})
			await shot(tPage, 'trainer-no-note')
			await toSlide(tPage, FRAME_INDEX + 1, fourth.titel)

			// 5. Own window
			console.log('5. Guide in its own window')
			const [win] = await Promise.all([
				t.context.waitForEvent('page'),
				tPage.locator('[data-leitfaden-fenster]').click(),
			])
			win.on('pageerror', (e) => errors.push(`Window: ${e.message}`))
			await win.waitForLoadState()
			await win
				.waitForFunction(
					(x) => document.querySelector('[data-leitfaden-titel]')?.textContent === x,
					fourth.titel,
					{ timeout: 8000 },
				)
				.catch(() => {})
			check.expect(
				'Window shows the current slide, the panel in the board is closed',
				(await title(win)) === fourth.titel &&
					(await tPage.locator('[data-leitfaden-panel]').count()) === 0,
				`"${await title(win)}"`,
			)
			const fifth = expected[FRAME_INDEX + 2]!
			await tPage.locator('[data-nav-next]').click()
			await win
				.waitForFunction(
					(x) => document.querySelector('[data-leitfaden-titel]')?.textContent === x,
					fifth.titel,
					{ timeout: 5000 },
				)
				.catch(() => {})
			check.expect(
				'Trainer navigates, the window follows',
				(await title(win)) === fifth.titel,
				`"${await title(win)}"`,
			)
			await shot(win, 'window')

			// 6. Switch the board: the window follows the course of the board
			console.log('6. Switch to the board of sample-wide, the window follows')
			await tPage.goto(`${base}/?board=${encodeURIComponent(wideBoard.id)}`)
			await tPage.waitForFunction(() => (window as unknown as DevWindow).__board?.ready === true)
			await tPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
			await tPage.evaluate(() => (window as unknown as DevWindow).__board!.goTo(1, false))
			const noGuide = await win
				.waitForFunction((x) => document.body.textContent?.includes(x) === true, NO_GUIDE_HINT, {
					timeout: 8000,
				})
				.then(() => true)
				.catch(() => false)
			check.expect(
				'Window follows the board switch: the course has no guide and says so',
				noGuide,
				((await win.locator('body').textContent()) ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
			)
			await shot(win, 'window-wide')
			await tPage.goto(`${base}/?board=${encodeURIComponent(board.id)}`)
			await tPage.waitForFunction(() => (window as unknown as DevWindow).__board?.ready === true)
			await tPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
			await tPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.goTo(i, false),
				FRAME_INDEX,
			)
			const back = await win
				.waitForFunction(
					(x) => document.querySelector('[data-leitfaden-titel]')?.textContent === x,
					third.titel,
					{ timeout: 8000 },
				)
				.then(() => true)
				.catch(() => false)
			check.expect(
				'Back on the first board the window shows the guide of the current slide again',
				back,
				`"${await title(win).catch(() => '–')}", expected "${third.titel}"`,
			)
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Run', e instanceof Error ? e.message : String(e))
	} finally {
		if (stack) await stopStack(stack)
	}

	if (errors.length) check.fail('No errors in the browser', errors.slice(0, 10).join('\n'))
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
