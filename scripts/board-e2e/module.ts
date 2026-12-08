/**
 * Browser end-to-end test, courses of the board: one board shows exactly one course, and the engine switches between
 * courses of different size and format. Runs on the test courses `sample` (14 slides, 1600 by 900, two rows) and
 * `sample-wide` (3 slides, 1920 by 1080), see tests/content/.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/module.ts [--port 5831] [--sync-port 3431] [--headed]
 *
 * It starts its own sync server and Vite dev server on a temporary data directory and the test content root
 * (scripts/board-e2e/lib/board.ts), and stops them at the end. Checks:
 *   1. Trainer on a course board of `sample`: header with the course name and the label "Kurs-Board", frames and
 *      navigation as in the manifest, slide list with the rows "Basics" and "Features", a slide with a guide note shows
 *      the guide with "Dauer", the slide without a note says so, slides render as sharp HTML in the course font
 *   2. Guest of that board (real group link): same course, no guide button, a note of the guest reaches the trainer
 *   3. Second course board, of `sample-wide`: other name, 3 slides in the row "Wide" of the other size, nothing of the
 *      first board (frames, notes) and the guide panel of a course without a guide says so
 *   4. Trainer switches the course in the template via the menu "Vorlagen": from `sample` to `sample-wide`
 * Screenshots to reports/board-e2e/<time>-mod-*.png. Exit code 1 on failure.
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
	const args: Args = { port: 5831, syncPort: 3431, headed: false }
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
const SAMPLE = 'sample'
const SAMPLE_NAME = 'Sample course'
const WIDE = 'sample-wide'
const WIDE_NAME = 'Sample course, wide'
const WITH_NOTE = 'Text blocks'
const WITHOUT_NOTE = 'A slide without a guide note'
const GUEST_NOTE = 'Hello from the guest'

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

function load<T>(path: string): T {
	return JSON.parse(readFileSync(join(TEST_CONTENT_DIR, path), 'utf8')) as T
}

async function goTo(page: Page, index: number) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), index)
	await page.waitForFunction((i) => (window as unknown as DevWindow).__board!.index === i, index, {
		timeout: 5000,
	})
}

const text = async (page: Page, selector: string) =>
	((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim()

const frameIds = (page: Page) =>
	page.evaluate(() => (window as unknown as DevWindow).__board!.frameIds)

/** Notes in the store of the page (through the dev handle). */
const notes = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as DevWindow)
			.__board!.editor.getPageShapes()
			.filter((s) => s.type === 'note')
			.map((s) => ({
				id: s.id,
				text:
					document.querySelector(`[data-shape-id="${s.id}"] .board-rich-text`)?.textContent ?? '',
			})),
	)

async function waitFor<T>(name: string, fn: () => Promise<T>, ok: (v: T) => boolean, ms = 10000) {
	const end = Date.now() + ms
	let last: T = await fn()
	while (!ok(last) && Date.now() < end) {
		await sleep(150)
		last = await fn()
	}
	if (!ok(last)) throw new Error(`${name}: timed out (last ${JSON.stringify(last)})`)
	return last
}

/** The slide list: names of the rows and number of entries. */
async function slideList(page: Page) {
	await page.locator('[data-nav-title]').click()
	await page.waitForSelector('.board-nav-list')
	const groups = (await page.locator('.board-nav-group').allTextContents()).map((g) => g.trim())
	const options = await page.locator('.board-nav-list [role="option"]').count()
	await page.keyboard.press('Escape')
	await page
		.waitForSelector('.board-nav-list', { state: 'detached', timeout: 3000 })
		.catch(async () => {
			await page.locator('[data-nav-title]').click()
		})
	return { groups: groups.join('|'), options }
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	const errors: string[] = []
	const manifest = load<BoardContentManifest>(`public/board-content/${SAMPLE}/manifest.json`)
	const wideManifest = load<BoardContentManifest>(`public/board-content/${WIDE}/manifest.json`)
	const guide = load<LeitfadenDatei>(`server/board-content/${SAMPLE}/leitfaden.json`)
	let stack: Stack | null = null

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
		const board = await createCourseBoard(stack, trainer, { course: SAMPLE })
		const wideBoard = await createCourseBoard(stack, trainer, { course: WIDE })
		console.log(`Boards ${board.id} (${SAMPLE}) and ${wideBoard.id} (${WIDE}), ${stack.base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-mod-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const indexOf = (m: BoardContentManifest, title: string) => {
				const i = m.frames.findIndex((f) => f.titel === title)
				if (i < 0) throw new Error(`Slide "${title}" is not in the manifest of ${m.modul}`)
				return i
			}

			// 1. Trainer on the course board of `sample`
			console.log('1. Trainer on a course board of sample')
			const t = await openBoard(browser, stack, trainer, { board: board.id })
			errors.push(...t.errors)
			const tPage = t.page
			const title = await text(tPage, '.board-header-title')
			const label = await text(tPage, '.board-header-marke[data-marke="kurs-board"]').catch(
				() => '',
			)
			check.expect(
				`Header names the course "${SAMPLE_NAME}" and carries the label "Kurs-Board"`,
				title.includes(SAMPLE_NAME) && label === 'Kurs-Board',
				`"${title}", label "${label}"`,
			)
			const ids = await frameIds(tPage)
			check.expect(
				`The board's frames are those of the manifest (${manifest.frames.length})`,
				ids.length === manifest.frames.length && ids.every((id, i) => id === manifest.frames[i].id),
				`${ids.length}`,
			)
			const withNoteIndex = indexOf(manifest, WITH_NOTE)
			await goTo(tPage, withNoteIndex)
			const nav = await text(tPage, '.board-nav-title small')
			check.expect(
				`Navigation counts ${manifest.frames.length} slides`,
				nav.startsWith(`${withNoteIndex + 1} / ${manifest.frames.length}`),
				nav,
			)
			const list = await slideList(tPage)
			check.expect(
				'Slide list has the rows "Basics" and "Features" with all slides',
				list.groups === 'Basics|Features' && list.options === manifest.frames.length,
				`${list.groups}, ${list.options} entries`,
			)
			await shot(tPage, 'sample-slide-list')

			// guide of a slide with a note
			const entry = guide.folien.find((f) => f.frameId === ids[withNoteIndex])
			if (!entry) throw new Error(`Guide entry for "${WITH_NOTE}" is missing`)
			await tPage.locator('[data-leitfaden]').click()
			await tPage
				.waitForFunction(
					(t) => document.querySelector('[data-leitfaden-titel]')?.textContent === t,
					entry.titel,
					{ timeout: 8000 },
				)
				.catch(() => {})
			const meta = await text(tPage, '.lf-meta')
			const place = await text(tPage, '.lf-ort')
			const duration = entry.angaben.find((a) => a.label === 'Dauer')
			check.expect(
				`"${WITH_NOTE}": guide in the panel with the entry "Dauer"`,
				(await text(tPage, '[data-leitfaden-titel]')) === entry.titel &&
					!!duration &&
					meta.includes(`Dauer ${duration.wert}`) &&
					place.startsWith('Leitfaden · Basics'),
				`"${await text(tPage, '[data-leitfaden-titel]')}", ${place}, ${meta}`,
			)
			await shot(tPage, 'sample-guide')

			// slide without a note
			const withoutNoteIndex = indexOf(manifest, WITHOUT_NOTE)
			await goTo(tPage, withoutNoteIndex)
			const hint = await tPage
				.waitForFunction(
					() =>
						document.querySelector('[data-leitfaden-panel] .lf-hinweis')?.textContent ===
						'Für diese Folie gibt es keinen Leitfaden.',
					undefined,
					{ timeout: 5000 },
				)
				.then(() => true)
				.catch(() => false)
			check.expect(
				`"${WITHOUT_NOTE}": "Für diese Folie gibt es keinen Leitfaden."`,
				hint,
				await text(tPage, '[data-leitfaden-panel] .lf-hinweis').catch(() => '–'),
			)

			// sharp as HTML (shadow root) when zoomed in
			const sharp = async (index: number) => {
				await goTo(tPage, index)
				await tPage.waitForSelector(`[data-frame-id="${ids[index]}"][data-ready="1"]`, {
					timeout: 15000,
				})
				return tPage.evaluate(async (frameId) => {
					await document.fonts.ready
					const host = document.querySelector(
						`[data-frame-id="${frameId}"] .board-slide-html`,
					) as HTMLElement | null
					const root = host?.shadowRoot
					const heading = root?.querySelector('h1, h2')
					return {
						children: root?.childElementCount ?? 0,
						visible: !!host && host.style.visibility !== 'hidden',
						heading: heading?.textContent?.trim() ?? '',
						family: heading ? getComputedStyle(heading).fontFamily : '',
						loaded: document.fonts.check('64px "Atkinson Hyperlegible Next"'),
					}
				}, ids[index])
			}
			const sharpNoNote = await sharp(withoutNoteIndex)
			await shot(tPage, 'sample-no-note-sharp')
			check.expect(
				`"${WITHOUT_NOTE}": sharp HTML in the shadow root (no image)`,
				sharpNoNote.children > 0 && sharpNoNote.visible,
				`${sharpNoNote.children} elements, "${sharpNoNote.heading}"`,
			)
			const sharpText = await sharp(withNoteIndex)
			check.expect(
				`"${WITH_NOTE}": sharp HTML in the course font Atkinson Hyperlegible Next (manifest "schriften")`,
				sharpText.children > 0 &&
					sharpText.visible &&
					sharpText.family.startsWith('"Atkinson Hyperlegible Next"') &&
					sharpText.loaded,
				`${sharpText.children} elements, ${sharpText.family}, loaded ${sharpText.loaded}`,
			)

			// 2. Guest of the same board
			console.log('2. Guest of the board (group link)')
			const guest = await joinAsGuest(stack, board, 'Gina Guest')
			const g = await openBoard(browser, stack, guest)
			errors.push(...g.errors)
			const gPage = g.page
			const gTitle = await text(gPage, '.board-header-title')
			const gIds = await frameIds(gPage)
			check.expect(
				`Guest sees the same course: "${SAMPLE_NAME}", ${manifest.frames.length} slides`,
				gTitle.includes(SAMPLE_NAME) &&
					gIds.length === manifest.frames.length &&
					gIds.every((id, i) => id === manifest.frames[i].id),
				`"${gTitle}", ${gIds.length}`,
			)
			const gGuide =
				(await gPage.locator('[data-leitfaden]').count()) +
				(await gPage.locator('[data-leitfaden-panel]').count())
			check.expect(
				'Guest gets no guide button and no panel (the guide of this course is staff only)',
				gGuide === 0,
				`${gGuide}`,
			)
			await goTo(gPage, withNoteIndex)
			await gPage.waitForSelector(`[data-frame-id="${gIds[withNoteIndex]}"][data-ready="1"]`, {
				timeout: 15000,
			})
			const frameBox = (await gPage
				.locator(`[data-frame-id="${gIds[withNoteIndex]}"]`)
				.boundingBox())!
			await gPage.keyboard.press('n')
			await gPage.mouse.click(frameBox.x + frameBox.width * 0.3, frameBox.y + frameBox.height * 0.4)
			await gPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await gPage.keyboard.type(GUEST_NOTE)
			await gPage.keyboard.press('Escape')
			const [own] = await waitFor(
				'Note at the guest',
				() => notes(gPage),
				(n) => n.length === 1 && n[0].text === GUEST_NOTE,
			)
			const [seen] = await waitFor(
				'Note at the trainer',
				() => notes(tPage),
				(n) => n.length === 1 && n[0].text === GUEST_NOTE,
			)
			check.expect('Note of the guest reaches the trainer', seen.id === own.id, `${seen.id}`)
			await shot(gPage, 'sample-guest-note')
			await goTo(tPage, withNoteIndex)
			await tPage.waitForTimeout(300)
			await shot(tPage, 'sample-trainer-sees-note')

			// 3. Second course board: sample-wide
			console.log('3. Trainer on a course board of sample-wide')
			const w = await openBoard(browser, stack, trainer, { board: wideBoard.id })
			errors.push(...w.errors)
			const wPage = w.page
			const wTitle = await text(wPage, '.board-header-title')
			const wIds = await frameIds(wPage)
			await goTo(wPage, 1)
			const wList = await slideList(wPage)
			const wNav = await text(wPage, '.board-nav-title small')
			check.expect(
				`Header "${WIDE_NAME}", ${wideManifest.frames.length} slides, row "Wide"`,
				wTitle.includes(WIDE_NAME) &&
					wIds.length === wideManifest.frames.length &&
					wIds.every((id, i) => id === wideManifest.frames[i].id) &&
					wNav.startsWith(`2 / ${wideManifest.frames.length}`) &&
					wList.groups === 'Wide' &&
					wList.options === wideManifest.frames.length,
				`"${wTitle}", ${wIds.length}, ${wList.groups}, ${wNav}`,
			)
			const sizes = wideManifest.frames.map((f) => `${f.slide.width}x${f.slide.height}`)
			const sampleSizes = new Set(manifest.frames.map((f) => `${f.slide.width}x${f.slide.height}`))
			check.expect(
				'The two courses use the two formats: 1920 by 1080 and 1600 by 900',
				sizes.every((s) => s === '1920x1080') && [...sampleSizes].join() === '1600x900',
				`${sizes[0]} and ${[...sampleSizes].join()}`,
			)
			await wPage.waitForSelector(`[data-frame-id="${wIds[1]}"][data-ready="1"]`, {
				timeout: 15000,
			})
			const wideFrame = await wPage.evaluate((id) => {
				const host = document.querySelector(
					`[data-frame-id="${id}"] .board-slide-html`,
				) as HTMLElement | null
				const heading = host?.shadowRoot?.querySelector('h1')
				return {
					children: host?.shadowRoot?.childElementCount ?? 0,
					heading: heading?.textContent?.trim() ?? '',
				}
			}, wIds[1])
			check.expect(
				'Wide slide renders as sharp HTML',
				wideFrame.children > 0 && wideFrame.heading === 'Wide text',
				`${wideFrame.children} elements, "${wideFrame.heading}"`,
			)
			const wNotes = await notes(wPage)
			const shared = wIds.filter((id) => new Set(ids).has(id))
			check.expect(
				'Nothing of the first board: no frames, no notes',
				wNotes.length === 0 && shared.length === 0,
				`${wNotes.length} notes, ${shared.length} shared slides`,
			)
			await wPage.locator('[data-leitfaden]').click()
			const noGuide = await wPage
				.waitForFunction(
					() =>
						document.querySelector('[data-leitfaden-panel] .lf-hinweis')?.textContent ===
						'Für dieses Modul gibt es keinen Leitfaden.',
					undefined,
					{ timeout: 5000 },
				)
				.then(() => true)
				.catch(() => false)
			check.expect(
				'A course without a guide: the panel says "Für dieses Modul gibt es keinen Leitfaden."',
				noGuide,
				await text(wPage, '[data-leitfaden-panel]').catch(() => '–'),
			)
			await shot(wPage, 'sample-wide-trainer')

			// 4. Switching courses in the template
			console.log('4. Trainer switches the course in the template')
			const v = await openBoard(browser, stack, trainer, { template: SAMPLE, who: 'Template' })
			errors.push(...v.errors)
			const vPage = v.page
			const vLabel = await text(vPage, '.board-header-marke[data-marke="vorlage"]').catch(() => '')
			await vPage.locator('[data-board-menu]').click()
			await vPage.waitForSelector('.board-header-menu')
			const entries = await vPage
				.locator('[data-menu="vorlage"]')
				.evaluateAll((els) => els.map((e) => e.getAttribute('data-vorlage-modul')))
			check.expect(
				`Template "${SAMPLE_NAME}" with label "Vorlage"; menu "Vorlagen" lists both courses`,
				vLabel === 'Vorlage' && entries.join('|') === `${SAMPLE}|${WIDE}`,
				`label "${vLabel}", entries ${entries.join('|')}`,
			)
			await Promise.all([
				vPage.waitForURL(/vorlage=sample-wide/),
				vPage.locator(`[data-menu="vorlage"][data-vorlage-modul="${WIDE}"]`).click(),
			])
			await vPage.waitForFunction(
				() => (window as unknown as DevWindow).__board?.ready === true,
				undefined,
				{ timeout: 30000 },
			)
			await vPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
			const vTitle = await text(vPage, '.board-header-title')
			const vIds = await frameIds(vPage)
			check.expect(
				`After switching: "${WIDE_NAME}", ${wideManifest.frames.length} slides`,
				vTitle === WIDE_NAME &&
					vIds.length === wideManifest.frames.length &&
					vIds.every((id, i) => id === wideManifest.frames[i].id),
				`"${vTitle}", ${vIds.length}`,
			)
			await shot(vPage, 'sample-template-switched')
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
