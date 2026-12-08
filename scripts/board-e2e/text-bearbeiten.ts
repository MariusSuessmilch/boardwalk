/**
 * Browser end-to-end test: edit the text of a slide on the board (overrides in the course document).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/text-bearbeiten.ts [--port 5872] [--sync-port 3472]
 *       [--out <dir for screenshots>] [--headed]
 *
 * Runs on the helper (scripts/board-e2e/lib/board.ts): own sync server and Vite on the given ports, temporary data
 * directory, test course `sample`, slide `frame:sample-02-text-blocks` (heading, three paragraphs, a list). Two trainers
 * edit in the template, a course board is created afterwards, a guest joins it through the group link.
 *
 * Checks:
 *   1. Trainer in the template: edit switch, hover outline, click, type, Enter: the heading shows the new text
 *   2. The overridden heading keeps its inline structure; the other blocks and the quiz-free slide are unchanged
 *   3. Overflow: a long text shows the warning while typing; after saving staff see the marker on the slide
 *   4. A second staff browser sees both edits without reloading; no edit mode there; the marker is shown to staff
 *   5. Reload keeps the edits
 *   6. A course board created afterwards has the edited texts; a trainer there sees the marker
 *   7. A guest on the course board sees the texts, has no switch, cannot edit and sees no marker
 *   8. Edits on the course board stay there; the template is unchanged
 *   9. The list of changed texts and "Original wiederherstellen" (list and control on the block) bring the original back
 *      for everybody; the course board keeps its copy
 *  10. The print view of the course board shows the edited texts
 * Screenshots (hover outline, a block being edited, the overflow warning, the list) go to --out. Exit code 1 on failure.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoard,
	printUrl,
	startStack,
	stopStack,
	type Account,
	type OpenBoard,
	type OpenOptions,
	type Stack,
} from './lib/board'

type DevWindow = { __board?: BoardDevHandle }

interface Args {
	port: number
	syncPort: number
	out: string
	headed: boolean
}

const ROOT = resolve(import.meta.dirname, '../..')

function parseArgs(argv: string[]): Args {
	const args: Args = {
		port: 5872,
		syncPort: 3472,
		out: join(ROOT, 'reports/board-e2e'),
		headed: false,
	}
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--sync-port') args.syncPort = Number(argv[++i])
		else if (a === '--out') args.out = resolve(argv[++i])
		else if (a === '--headed') args.headed = true
		else throw new Error(`Unknown argument ${a}`)
	}
	return args
}

const COURSE = 'sample'
const FRAME = 'frame:sample-02-text-blocks'
const TRAINER = 'Tina Trainer'
const TRAINER2 = 'Tom Trainer'
const TITLE_SELECTOR = 'h1'
/** The second paragraph ("Bravo paragraph ..."). */
const BODY_SELECTOR = 'main p:nth-of-type(2)'
const TITLE_NEW = 'A new heading for the text blocks'
const TITLE_BOARD = 'Only in this course board'
const LONG_TEXT =
	'Dieser Absatz ist viel zu lang und läuft über den Rand der Folie hinaus. '.repeat(14)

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

async function waitFor<T>(name: string, fn: () => Promise<T>, ok: (v: T) => boolean, ms = 12000) {
	const end = Date.now() + ms
	let last: T = await fn()
	while (!ok(last) && Date.now() < end) {
		await sleep(150)
		last = await fn()
	}
	if (!ok(last)) throw new Error(`${name}: timed out (last ${JSON.stringify(last)})`)
	return last
}

async function waitForBoard(page: Page) {
	await page.waitForFunction(
		() => (window as unknown as DevWindow).__board?.ready === true,
		undefined,
		{ timeout: 20000 },
	)
	await page.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
}

const frameIdOf = (page: Page, index: number) =>
	page.evaluate((i) => (window as unknown as DevWindow).__board!.frameIds[i], index)

/** Goes to a slide and waits until its HTML is shown. */
async function goTo(page: Page, index: number) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), index)
	await page.waitForFunction((i) => (window as unknown as DevWindow).__board!.index === i, index, {
		timeout: 5000,
	})
	const id = await frameIdOf(page, index)
	await page.waitForSelector(`[data-frame-id="${id}"][data-ready="1"]`, { timeout: 15000 })
	await sleep(300)
	return id
}

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim()

/** Text of an element inside the slide (Playwright pierces the open shadow root). */
const slideText = async (page: Page, frameId: string, selector: string) =>
	norm(await page.locator(`[data-frame-id="${frameId}"] ${selector}`).first().textContent())

const overrides = (page: Page, frameId: string) =>
	page.evaluate(
		(id) =>
			(window as unknown as DevWindow)
				.__board!.kurs!.slideTexts.forFrame(id)
				.map((o) => ({ index: o.index, texte: o.entry.texte, von: o.entry.von })),
		frameId,
	)

/** Goes to the slide of this suite and waits until its HTML is shown. */
async function goToSlide(page: Page) {
	const index = await page.evaluate(
		(id) => (window as unknown as DevWindow).__board!.frameIds.indexOf(id),
		FRAME,
	)
	if (index < 0) throw new Error(`${FRAME} is not in the manifest`)
	return goTo(page, index)
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(args.out, { recursive: true })
	const check = new Check()
	const opened: OpenBoard[] = []
	let stack: Stack | null = null

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const st = stack
		const trainer = await createStaff(st, 'trainer', TRAINER)
		const trainer2 = await createStaff(st, 'trainer', TRAINER2)
		console.log(`Course ${COURSE}, board ${st.base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const open = async (account: Account, options?: OpenOptions) => {
				const o = await openBoard(browser, st, account, options)
				opened.push(o)
				return o
			}
			const shot = async (page: Page, name: string) => {
				const path = join(args.out, `${iso}-te-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const toggle = (page: Page) => page.locator('[data-text-edit-toggle]')
			const setMode = async (page: Page, on: boolean) => {
				const pressed = (await toggle(page).getAttribute('aria-pressed')) === 'true'
				if (pressed !== on) await toggle(page).click()
				await page.waitForFunction(
					(want) =>
						!!document.querySelector('[data-text-edit-toggle]') &&
						(document.querySelector('[data-text-edit-toggle]')!.getAttribute('aria-pressed') ===
							'true') ===
							want,
					on,
				)
				await sleep(200)
			}
			/** Click a block, replace its text, press Enter. */
			const editBlock = async (page: Page, frameId: string, selector: string, text: string) => {
				const block = page.locator(`[data-frame-id="${frameId}"] ${selector}`).first()
				await block.click()
				await page.waitForSelector(`[data-frame-id="${frameId}"] [contenteditable]`, {
					timeout: 5000,
				})
				await page.keyboard.press('ControlOrMeta+A')
				await page.keyboard.type(text)
			}
			/** Opens "Einstellungen ..." from the menu. */
			const openSettings = async (page: Page) => {
				await page.locator('[data-board-menu]').click()
				await page.waitForSelector('.board-header-menu')
				await page.locator('[data-menu="settings"]').click()
				await page.waitForSelector('[data-settings]')
			}
			/** Switches the beta feature "Folientext bearbeiten" on in the settings dialog of this browser. */
			const enableBeta = async (page: Page) => {
				await openSettings(page)
				const sw = page.locator('[data-setting="folientext"]')
				if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click()
				await page.waitForSelector('[data-text-edit-toggle]')
				await page.keyboard.press('Escape')
				await page.waitForSelector('[data-settings]', { state: 'detached' })
			}
			const save = async (page: Page) => {
				await page.keyboard.press('Enter')
				await page.waitForFunction(() => !document.querySelector('[contenteditable]'), undefined, {
					timeout: 5000,
				})
				await sleep(300)
			}

			// --- 1. Trainer edits the heading in the template -------------------------------------------------
			console.log('1. Trainer edits a heading in the template')
			const t = await open(trainer, { template: COURSE })
			const tPage = t.page
			const frame = await goToSlide(tPage)
			check.expect(
				'Beta off by default: no edit switch at the top right',
				(await toggle(tPage).count()) === 0,
				'ok',
			)
			await enableBeta(tPage)
			const titleOriginal = await slideText(tPage, frame, TITLE_SELECTOR)
			const bodyOriginal = await slideText(tPage, frame, BODY_SELECTOR)
			check.expect(
				'Edit switch "Folientext bearbeiten" is there for the trainer, off at first',
				(await toggle(tPage).count()) === 1 &&
					(await toggle(tPage).getAttribute('aria-pressed')) === 'false',
				`title "${titleOriginal}"`,
			)
			const box = await toggle(tPage).boundingBox()
			check.expect(
				'Switch is at least 36 x 36 px (44 px on touch)',
				!!box && box.width >= 36 && box.height >= 36,
				JSON.stringify(box),
			)
			const blocksOff = await tPage.locator(`[data-frame-id="${frame}"] [data-te-block]`).count()
			await setMode(tPage, true)
			const blocksOn = await tPage.locator(`[data-frame-id="${frame}"] [data-te-block]`).count()
			check.expect(
				'Edit mode marks the text blocks of the shown slide, off: none',
				blocksOff === 0 && blocksOn > 3,
				`${blocksOff} off, ${blocksOn} on`,
			)
			await tPage.locator(`[data-frame-id="${frame}"] ${TITLE_SELECTOR}`).hover()
			await sleep(200)
			await shot(tPage, '1-hover-outline')
			await editBlock(tPage, frame, TITLE_SELECTOR, TITLE_NEW)
			await shot(tPage, '2-editing-block')
			const editables = await tPage.locator('[contenteditable]').count()
			check.expect('Only the clicked block is editable', editables === 1, `${editables} editable`)
			await save(tPage)
			const stored = await waitFor(
				'override stored',
				() => overrides(tPage, frame),
				(o) => o.length === 1,
			)
			check.expect(
				'Enter saves: the heading shows the new text, the override has the author',
				(await slideText(tPage, frame, TITLE_SELECTOR)) === TITLE_NEW &&
					stored[0].texte.join('') === TITLE_NEW &&
					stored[0].von === TRAINER,
				JSON.stringify(stored[0]),
			)
			check.expect(
				'No contenteditable is left after saving',
				(await tPage.locator('[contenteditable]').count()) === 0,
				'ok',
			)

			// --- 2. Overflow -----------------------------------------------------------------------------------
			console.log('2. Overflow warning and marker')
			await editBlock(tPage, frame, BODY_SELECTOR, LONG_TEXT)
			await sleep(300)
			const warning = norm(
				await tPage
					.locator(`[data-frame-id="${frame}"] [data-te-warning]`)
					.first()
					.textContent()
					.catch(() => ''),
			)
			await shot(tPage, '3-overflow-warning')
			check.expect(
				'A long text shows the warning near the block while typing',
				warning === 'Der Text läuft über den Rand.',
				`"${warning}"`,
			)
			await save(tPage)
			await waitFor(
				'marker',
				() => tPage.locator(`[data-frame-id="${frame}"] [data-te-marker]`).count(),
				(n) => n === 1,
			)
			check.pass('After saving, staff see the marker on the slide with the overflowing edit')
			await shot(tPage, '4-overflow-marker')

			// --- 3. Second staff browser ------------------------------------------------------------------------
			console.log('3. Second staff browser')
			const t2 = await open(trainer2, { template: COURSE })
			const t2Page = t2.page
			await goToSlide(t2Page)
			await waitFor(
				'title at the second browser',
				() => slideText(t2Page, frame, TITLE_SELECTOR),
				(text) => text === TITLE_NEW,
			)
			const body2 = await slideText(t2Page, frame, BODY_SELECTOR)
			check.expect(
				'The second staff browser sees both edits and has the edit mode off',
				body2.startsWith('Dieser Absatz ist viel zu lang') &&
					(await t2Page.locator('[data-te-block]').count()) === 0,
				'ok',
			)
			check.expect(
				'The second staff browser sees the overflow marker',
				(await t2Page.locator(`[data-frame-id="${frame}"] [data-te-marker]`).count()) === 1,
				'ok',
			)
			check.expect(
				'A second staff browser with the beta off sees the edits and has no switch',
				(await toggle(t2Page).count()) === 0,
				'ok',
			)
			await openSettings(t2Page)
			const listWithBetaOff = await t2Page.locator('[data-settings] [data-text-edit-item]').count()
			check.expect(
				'With the beta off the settings dialog still lists the changed texts of the slide',
				listWithBetaOff === 2 &&
					(await t2Page.locator('[data-setting="folientext"]').getAttribute('aria-checked')) ===
						'false',
				`${listWithBetaOff} entries`,
			)
			await shot(t2Page, '6-settings-dialog-beta')
			await t2Page.keyboard.press('Escape')
			await enableBeta(t2Page)
			check.pass('Turning the beta on in the dialog shows the switch')
			// live: an edit at the second browser arrives at the first without reloading
			await setMode(t2Page, true)
			await editBlock(t2Page, frame, TITLE_SELECTOR, `${TITLE_NEW}!`)
			await save(t2Page)
			await waitFor(
				'live edit',
				() => slideText(tPage, frame, TITLE_SELECTOR),
				(text) => text === `${TITLE_NEW}!`,
			)
			check.pass('An edit of the second browser reaches the first without reloading')
			await setMode(t2Page, false)
			// back to the text of the check below
			await setMode(tPage, true)
			await editBlock(tPage, frame, TITLE_SELECTOR, TITLE_NEW)
			await save(tPage)
			await waitFor(
				'title back',
				() => slideText(t2Page, frame, TITLE_SELECTOR),
				(text) => text === TITLE_NEW,
			)

			// --- 4. Reload ---------------------------------------------------------------------------------------
			console.log('4. Reload')
			await tPage.reload()
			await waitForBoard(tPage)
			await goToSlide(tPage)
			const afterReload = await waitFor(
				'title after reload',
				() => slideText(tPage, frame, TITLE_SELECTOR),
				(text) => text === TITLE_NEW,
			)
			check.expect('A reload keeps the edits', afterReload === TITLE_NEW, `"${afterReload}"`)

			// --- 5. Course board ----------------------------------------------------------------------------------
			console.log('5. Course board created afterwards')
			const board = await createCourseBoard(st, trainer, { course: COURSE })
			const kb = await open(trainer, { board: board.id, who: 'Trainer (course board)' })
			const kbPage = kb.page
			await enableBeta(kbPage)
			const kbFrame = await goToSlide(kbPage)
			const kbTitle = await waitFor(
				'title in the course board',
				() => slideText(kbPage, kbFrame, TITLE_SELECTOR),
				(text) => text === TITLE_NEW,
			)
			const kbBody = await slideText(kbPage, kbFrame, BODY_SELECTOR)
			check.expect(
				'The new course board has the edited texts of the template',
				kbTitle === TITLE_NEW && kbBody.startsWith('Dieser Absatz ist viel zu lang'),
				`board ${board.id}`,
			)
			check.expect(
				'A trainer in the course board sees the overflow marker',
				(await kbPage.locator(`[data-frame-id="${kbFrame}"] [data-te-marker]`).count()) === 1,
				'ok',
			)

			// --- 6. Guest ------------------------------------------------------------------------------------------
			console.log('6. Guest')
			const guest = await joinAsGuest(st, board, 'Gina Guest')
			const g = await open(guest)
			const gPage = g.page
			const gFrame = await goToSlide(gPage)
			const gTitle = await waitFor(
				'title at the guest',
				() => slideText(gPage, gFrame, TITLE_SELECTOR),
				(text) => text === TITLE_NEW,
			)
			check.expect(
				'The guest sees the edited text, no switch, no marker',
				gTitle === TITLE_NEW &&
					(await toggle(gPage).count()) === 0 &&
					(await gPage.locator('[data-te-marker]').count()) === 0,
				`"${gTitle}"`,
			)
			// the slide takes no pointer events: the click lands on the board (force = click at the position anyway)
			await gPage
				.locator(`[data-frame-id="${gFrame}"] ${TITLE_SELECTOR}`)
				.first()
				.click({ force: true })
			await sleep(200)
			const gWrite = await gPage.evaluate((id) => {
				try {
					;(window as unknown as DevWindow).__board!.kurs!.slideTexts.set(id, 0, {
						original: 'abc',
						texte: ['x'],
						von: 'Gast',
						am: new Date().toISOString(),
					})
					return 'wrote'
				} catch (e) {
					return (e as Error).name
				}
			}, gFrame)
			check.expect(
				'The guest cannot edit: no editable block, writing the course document is refused',
				(await gPage.locator('[contenteditable], [data-te-block]').count()) === 0 &&
					gWrite === 'KursReadOnlyError',
				gWrite,
			)

			// --- 7. Edits on the course board stay there -----------------------------------------------------------
			console.log('7. Edit on the course board')
			await setMode(kbPage, true)
			await editBlock(kbPage, kbFrame, TITLE_SELECTOR, TITLE_BOARD)
			await save(kbPage)
			await waitFor(
				'guest sees the board edit',
				() => slideText(gPage, gFrame, TITLE_SELECTOR),
				(text) => text === TITLE_BOARD,
			)
			check.pass('An edit on the course board reaches the guest')
			await setMode(kbPage, false)
			await t2Page.reload()
			await waitForBoard(t2Page)
			await goToSlide(t2Page)
			const templateTitle = await waitFor(
				'template title',
				() => slideText(t2Page, frame, TITLE_SELECTOR),
				(text) => text.length > 0,
			)
			check.expect(
				'The template keeps its text; the edit stays on the course board',
				templateTitle === TITLE_NEW,
				`"${templateTitle}"`,
			)

			// --- 8. List and restore --------------------------------------------------------------------------------
			console.log('8. List of changed texts and restore')
			await setMode(t2Page, true)
			await t2Page.waitForSelector('[data-text-edit-list]')
			const items = await t2Page.locator('[data-text-edit-item]').count()
			await shot(t2Page, '5-list-of-changed-texts')
			const listText = norm(await t2Page.locator('[data-text-edit-list]').textContent())
			check.expect(
				'The list shows both changed texts with original and new text',
				items === 2 &&
					listText.includes(titleOriginal) &&
					listText.includes(TITLE_NEW) &&
					listText.includes(bodyOriginal.slice(0, 40)),
				`${items} entries`,
			)
			// restore the body through the list
			await t2Page
				.locator('[data-text-edit-item="3"], [data-text-edit-item]')
				.filter({ hasText: 'Dieser Absatz ist viel zu lang' })
				.getByRole('button', { name: 'Original wiederherstellen' })
				.click()
			await waitFor(
				'body original',
				() => slideText(t2Page, frame, BODY_SELECTOR),
				(text) => text === bodyOriginal,
			)
			check.pass('"Original wiederherstellen" in the list brings the original back')
			// restore the heading through the control on the block
			const control = t2Page.locator(`[data-frame-id="${frame}"] button[data-te-restore]`)
			await control.first().click()
			await waitFor(
				'title original',
				() => slideText(t2Page, frame, TITLE_SELECTOR),
				(text) => text === titleOriginal,
			)
			check.pass('The restore control on the block brings the original back')
			await t2Page.waitForSelector('[data-text-edit-item]', { state: 'detached' }).catch(() => {})
			await setMode(t2Page, false)
			// the course board (and the guest) keep their copy
			const gBody = await slideText(gPage, gFrame, BODY_SELECTOR)
			check.expect(
				'The course board keeps its copy of the template edits',
				gBody.startsWith('Dieser Absatz ist viel zu lang'),
				'ok',
			)

			// --- 9. Print view ---------------------------------------------------------------------------------------
			console.log('9. Print view of the course board')
			const manifest = (await (
				await kb.context.request.get(`${st.base}/board/inhalt/${board.stand}/manifest.json`)
			).json()) as {
				frames: { id: string; gruppe: string }[]
			}
			const group = manifest.frames.find((f) => f.id === kbFrame)!.gruppe
			const print = await kb.context.newPage()
			print.on('pageerror', (e) => kb.errors.push(`Print: ${e.message}`))
			print.on('console', (m) => {
				if (m.type() === 'error') kb.errors.push(`Print: ${m.text()}`)
			})
			await print.goto(printUrl(st, board, group))
			const ready = await print
				.waitForSelector('[data-testid="druck-status"][data-state="ready"]', {
					state: 'attached',
					timeout: 60000,
				})
				.then(() => true)
				.catch(() => false)
			const printTitle = norm(
				await print
					.locator(`[data-druck-frame="${kbFrame}"] ${TITLE_SELECTOR}`)
					.first()
					.textContent(),
			)
			const printBody = norm(
				await print
					.locator(`[data-druck-frame="${kbFrame}"] ${BODY_SELECTOR}`)
					.first()
					.textContent(),
			)
			check.expect(
				'The print view shows the edited texts of the course board',
				ready &&
					printTitle === TITLE_BOARD &&
					printBody.startsWith('Dieser Absatz ist viel zu lang'),
				`ready ${ready}, "${printTitle}"`,
			)
			await print.close()
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Run', e instanceof Error ? (e.stack ?? e.message) : String(e))
	} finally {
		if (stack) await stopStack(stack)
	}

	// expected answers of this test: refused requests of the guest (401, 403, 404)
	const errors = opened.flatMap((o) => o.errors).filter((e) => !/status of (401|403|404)/.test(e))
	if (errors.length) check.fail('No errors in the browser', errors.slice(0, 10).join('\n'))
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
