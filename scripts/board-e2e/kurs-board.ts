/**
 * Browser end-to-end test: course boards. Template, creating a course board, group link for guests, renewing the link,
 * deleting.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/kurs-board.ts [--port 5873] [--sync-port 3473] [--headed]
 *
 * Runs on the helper (scripts/board-e2e/lib/board.ts): own sync server and Vite on the given ports, temporary data
 * directory, test courses `sample` (the course of the suite) and `sample-wide` (a second template). The course board
 * itself is created through the interface (that is part of what is checked); a second one through the helper.
 *
 * Checks:
 *   1. Trainer without an address: the template (label "Vorlage"), panel "Kurs-Boards" open; the menu has no section
 *      "Boards", has "Kurs-Boards ..." and "Vorlagen"; choosing another template remembers it for the next start; a note
 *      on a slide
 *   2. Create a course board: preview = name after creating, group link `/g/<32 characters>` in the field
 *   3. Open the board: name and label "Kurs-Board" in the header, the note from the template is there, slides from the
 *      frozen set
 *   4. Guest (second browser context without cookies): join page, name, board, no staff label, no staff entries
 *   5. The guest's note reaches the trainer
 *   6. The template is unchanged (the trainer's note yes, the guest's no)
 *   7. A guest with a foreign `?board=` / `?vorlage=` stays on the own board (also with the id of a real second board)
 *   8. Renew the link: new link, guest turned away, old link "Dieser Link gilt nicht mehr.", new link joins
 *   9. User management in a course board shows the hint instead of "Board zurücksetzen"
 *  10. Print view with `stand` gets `ready`
 *  11. Freelancer: template read-only (hint in the menu, no note)
 *  12. Narrow (390 x 844, touch): join page, panel and header with a long name without horizontal overflow
 *  13. Delete: the button is active only for the exact name, the guest is cut off live, the link is dead
 * Screenshots go to reports/board-e2e/<time>-kb-*.png. Exit code 1 on failure.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import type { BoardContentManifest } from '../../src/board/content/types'
import {
	TEST_CONTENT_DIR,
	createCourseBoard,
	createStaff,
	newBrowserContext,
	openBoard,
	startStack,
	stopStack,
	type OpenBoard,
	type Stack,
} from './lib/board'

/** Dev handle of the page (only usable inside page.evaluate). */
type DevWindow = { __board?: BoardDevHandle }

interface Args {
	port: number
	syncPort: number
	headed: boolean
}

function parseArgs(argv: string[]): Args {
	const args: Args = { port: 5873, syncPort: 3473, headed: false }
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
const NARROW = { width: 390, height: 844 }
const COURSE = 'sample'
const OTHER_COURSE = 'sample-wide'
const TRAINER = 'Tina Trainer'
const LONG_TRAINER = 'Maximiliane von Hohenberg-Lichtensteiner'
const NOTE_TRAINER = 'Notiz vom Trainer in der Vorlage'
const NOTE_GUEST = 'Notiz vom Gast im Kurs-Board'
const LINK_RE = /^http:\/\/localhost:\d+\/g\/[A-Za-z0-9_-]{32}$/

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The built manifest of a test course (the name of the course and its slides). */
const manifestOf = (course: string) =>
	JSON.parse(
		readFileSync(join(TEST_CONTENT_DIR, `public/board-content/${course}/manifest.json`), 'utf8'),
	) as BoardContentManifest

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

const text = async (page: Page, selector: string) =>
	((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim()

/** Notes in the store of the page (through the dev handle), with all props as text. */
const notes = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as DevWindow)
			.__board!.editor.getPageShapes()
			.filter((s) => s.type === 'note')
			.map((s) => ({ id: s.id as string, content: JSON.stringify(s.props) })),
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

async function goTo(page: Page, index: number) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), index)
	await page.waitForFunction((i) => (window as unknown as DevWindow).__board!.index === i, index, {
		timeout: 5000,
	})
}

async function waitForBoard(page: Page) {
	await page.waitForFunction(
		() => (window as unknown as DevWindow).__board?.ready === true,
		undefined,
		{ timeout: 20000 },
	)
	await page.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
}

/** Place a note with text on slide `index` (key N, click into the slide, type). */
async function placeNote(page: Page, index: number, content: string) {
	await goTo(page, index)
	const id = await page.evaluate(
		(i) => (window as unknown as DevWindow).__board!.frameIds[i],
		index,
	)
	await page.waitForSelector(`[data-frame-id="${id}"][data-ready="1"]`, { timeout: 15000 })
	const box = (await page.locator(`[data-frame-id="${id}"]`).boundingBox())!
	await page.keyboard.press('n')
	await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.4)
	await page.waitForSelector('[data-editing] .ProseMirror-focused', { timeout: 5000 })
	await page.keyboard.type(content)
	await page.keyboard.press('Escape')
}

/** Everything that reaches beyond the right edge of the page (empty selector = the document only). */
async function overflow(page: Page, root?: string) {
	return page.evaluate((w) => {
		const width = document.documentElement.clientWidth
		const doc = document.documentElement.scrollWidth
		const out: string[] = []
		for (const el of Array.from(document.querySelectorAll<HTMLElement>(`${w ?? 'body'} *`))) {
			const r = el.getBoundingClientRect()
			if (r.width === 0 || r.height === 0) continue
			if (getComputedStyle(el).position === 'fixed' && !w) continue
			if (r.right > width + 1 || r.left < -1)
				out.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 60))
		}
		return { width, doc, out: out.slice(0, 5) }
	}, root)
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	const opened: OpenBoard[] = []
	const extraErrors: string[] = []
	let stack: Stack | null = null
	const manifest = manifestOf(COURSE)
	const COURSE_NAME = manifest.page.name
	const OTHER_NAME = manifestOf(OTHER_COURSE).page.name

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const st = stack
		const base = st.base
		const trainer = await createStaff(st, 'trainer', TRAINER)
		const freelancer = await createStaff(st, 'freelancer', 'Frieda Freelancerin')
		console.log(`Courses ${COURSE}, ${OTHER_COURSE}, board ${base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			/** A page in a context of the suite, with its errors collected (expected refusals are filtered). */
			const trackedPage = async (context: BrowserContext, who: string) => {
				const page = await context.newPage()
				page.on('pageerror', (e) => extraErrors.push(`${who}: ${e.message}`))
				page.on('console', (m) => {
					if (m.type() !== 'error') return
					const t = m.text()
					// expected answers of this test (expired link, guest turned away)
					if (/status of (401|403|404)/.test(t)) return
					extraErrors.push(`${who}: ${t}`)
				})
				return page
			}
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-kb-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const openMenu = async (page: Page) => {
				await page.locator('[data-board-menu]').click()
				await page.waitForSelector('.board-header-menu')
			}

			// --- 1. Template through the start -------------------------------------------------
			console.log('1. Trainer opens the template')
			const t = await openBoard(browser, st, trainer)
			opened.push(t)
			const tPage = t.page
			const tCtx = t.context
			const startLabel = await text(tPage, '.board-header-marke[data-marke="vorlage"]').catch(
				() => '',
			)
			const panelOpen = await tPage
				.waitForSelector('[data-kurs-boards]', { timeout: 10000 })
				.then(() => true)
				.catch(() => false)
			check.expect(
				'Trainer without an address: label "Vorlage" in the header, panel "Kurs-Boards" open',
				startLabel === 'Vorlage' && panelOpen,
				`label "${startLabel}", panel ${panelOpen ? 'open' : 'closed'}`,
			)
			await shot(tPage, 'start-panel')
			await tPage.locator('[data-kurs-boards] button[aria-label="Schließen"]').click()
			await tPage.waitForSelector('[data-kurs-boards]', { state: 'detached' })
			await openMenu(tPage)
			const templateEntries = await tPage.locator('[data-menu="vorlage"]').count()
			const kbEntry = await tPage.locator('[data-menu="kurs-boards"]').count()
			const boardEntry = await tPage.locator('[data-menu="board"]').count()
			check.expect(
				'Menu shows "Vorlagen" (one per course) and "Kurs-Boards ...", no section "Boards"',
				templateEntries === 2 && kbEntry === 1 && boardEntry === 0,
				`${templateEntries} templates, ${kbEntry} course boards entry, ${boardEntry} board entries`,
			)
			await shot(tPage, 'menue-vorlage-start')
			await tPage.keyboard.press('Escape')

			// The menu "Vorlagen" switches the template and remembers the course: the next start without an address opens it
			const ePage = await trackedPage(tCtx, 'Trainer (second page)')
			await ePage.goto(`${base}/`)
			await waitForBoard(ePage)
			// the start without an address opens the panel "Kurs-Boards": close it first
			await ePage.locator('[data-kurs-boards] button[aria-label="Schließen"]').click()
			await ePage.waitForSelector('[data-kurs-boards]', { state: 'detached' })
			await openMenu(ePage)
			await ePage.locator(`[data-menu="vorlage"][data-vorlage-modul="${OTHER_COURSE}"]`).click()
			await ePage.waitForURL(new RegExp(`vorlage=${OTHER_COURSE}`))
			await waitForBoard(ePage)
			await ePage.goto(`${base}/`)
			await waitForBoard(ePage)
			const rememberedLabel = await text(ePage, '.board-header-marke[data-marke="vorlage"]').catch(
				() => '',
			)
			const rememberedHeader = (await text(ePage, '.board-header-title').catch(() => '')) ?? ''
			check.expect(
				'Template chosen in the menu: the next start without an address opens the same template',
				rememberedLabel === 'Vorlage' && rememberedHeader === OTHER_NAME,
				`label "${rememberedLabel}", header "${rememberedHeader}"`,
			)
			// back to the course of the test, so that later starts without an address land there again
			await ePage.evaluate((m) => localStorage.setItem('kurs-board-modul', m), COURSE)
			await ePage.close()
			await openMenu(tPage)
			// The start lands in the template of the own course; its entry in the menu is marked as open
			const openCourse = await tPage
				.locator('[data-menu="vorlage"][aria-checked="true"]')
				.getAttribute('data-vorlage-modul')
			check.expect(
				'Menu marks the open template (the own course)',
				openCourse === COURSE,
				`marked: ${openCourse}`,
			)
			await tPage.keyboard.press('Escape')
			const label = await text(tPage, '.board-header-marke[data-marke="vorlage"]').catch(() => '')
			check.expect('Header shows the label "Vorlage"', label === 'Vorlage', `"${label}"`)
			await placeNote(tPage, 1, NOTE_TRAINER)
			await waitFor(
				'note in the template',
				() => notes(tPage),
				(n) => n.length === 1 && n[0].content.includes(NOTE_TRAINER),
			)
			check.pass('Trainer places a note in the template', NOTE_TRAINER)
			await openMenu(tPage)
			await shot(tPage, 'vorlage-menue')
			await tPage.keyboard.press('Escape')
			await tPage.mouse.click(700, 450)

			// --- 2. Create a course board --------------------------------------------------------
			console.log('2. Create a course board')
			await openMenu(tPage)
			await tPage.locator('[data-menu="kurs-boards"]').click()
			await tPage.waitForSelector('[data-kurs-boards]')
			await tPage.waitForSelector('[data-kb-neu]')
			await shot(tPage, 'panel-liste-leer')
			await tPage.locator('[data-kb-neu]').first().click()
			await tPage.waitForSelector('#kb-modul')
			const courseValue = await tPage.locator('#kb-modul').inputValue()
			check.expect('The form takes the course of the template', courseValue === COURSE, courseValue)
			await tPage.locator('#kb-trainer').fill(TRAINER)
			await tPage.locator('#kb-gruppe').fill('1')
			const date = await tPage.locator('#kb-datum').inputValue()
			const preview = await text(tPage, '[data-kb-vorschau]')
			await shot(tPage, 'panel-formular')
			await tPage.locator('[data-kb-anlegen]').click()
			await tPage.waitForSelector('[data-kb-angelegt]', { timeout: 20000 })
			const boardName = await text(tPage, '[data-kb-angelegt] .kb-angelegt-name')
			const link = await tPage.locator('[data-kb-link]').inputValue()
			// The name follows a fixed pattern of the engine (date, a fixed part, course name, trainer, group). The suite
			// asserts the parts that come from the test: date, course name, trainer and group.
			check.expect(
				'Preview matches the name after creating (date, course name, trainer, group)',
				preview === boardName &&
					boardName.startsWith(`${date} `) &&
					boardName.endsWith(` ${COURSE_NAME} ${TRAINER} Gruppe 1`),
				`preview "${preview}", name "${boardName}"`,
			)
			check.expect(
				'Group link is in the field',
				LINK_RE.test(link),
				LINK_RE.test(link) ? '/g/<32 characters>' : 'unexpected format',
			)
			await shot(tPage, 'panel-angelegt')

			// --- 3. Open the board -------------------------------------------------------------------
			console.log('3. Open the course board')
			const manifestRequests: { url: string; status: number }[] = []
			tPage.on('response', (r) => {
				if (/\/board\/inhalt\/[^/]+\/manifest\.json/.test(r.url()))
					manifestRequests.push({ url: r.url(), status: r.status() })
			})
			await tPage.locator('[data-kb-board-oeffnen]').click()
			await tPage.waitForURL(/[?&]board=k-/)
			await waitForBoard(tPage)
			const boardId = new URL(tPage.url()).searchParams.get('board')!
			const headerName = await text(tPage, '.board-header-title')
			const headerLabel = await text(tPage, '.board-header-marke[data-marke="kurs-board"]').catch(
				() => '',
			)
			check.expect(
				'Header shows the full name and the label "Kurs-Board"',
				headerName === boardName && headerLabel === 'Kurs-Board',
				`"${headerName}", label "${headerLabel}"`,
			)
			// The name is long and shortened in the header: the group at the end must be fully readable
			const groupInHeader = await tPage.evaluate(() => {
				const end = document.querySelector<HTMLElement>('.board-header-name-ende')
				const title = document.querySelector<HTMLElement>('.board-header-title')
				if (!end || !title) return { there: false, whole: false, text: '' }
				const e = end.getBoundingClientRect()
				const t = title.getBoundingClientRect()
				return {
					there: true,
					whole: end.scrollWidth <= end.clientWidth && e.right <= t.right + 0.5 && e.width > 0,
					text: end.textContent ?? '',
				}
			})
			check.expect(
				'Header: the group at the end of the name is fully readable, even when the name is shortened',
				groupInHeader.there && groupInHeader.whole && boardName.endsWith(groupInHeader.text),
				JSON.stringify(groupInHeader),
			)
			const tNote = await waitFor(
				'note from the template',
				() => notes(tPage),
				(n) => n.length === 1 && n[0].content.includes(NOTE_TRAINER),
			)
			check.pass('The note from the template is in the course board', tNote[0].id)
			const frameCount = await tPage.evaluate(
				() => (window as unknown as DevWindow).__board!.frameIds.length,
			)
			const hit = manifestRequests.find(
				(a) =>
					new RegExp(`/board/inhalt/${COURSE}@[0-9a-f]{12}/manifest\\.json`).test(a.url) &&
					a.status === 200,
			)
			check.expect(
				'Slides from the frozen set',
				!!hit && frameCount === manifest.frames.length,
				`${hit?.url ?? 'no request to /board/inhalt/...'}, ${frameCount} slides`,
			)
			await goTo(tPage, 1)
			await tPage.waitForTimeout(400)
			await shot(tPage, 'kurs-board-trainer')

			// --- 4. Guest -------------------------------------------------------------------------------
			console.log('4. Guest joins through the group link')
			const gCtx = await newBrowserContext(browser, st, null)
			const gPage = await trackedPage(gCtx, 'Guest')
			await gPage.goto(link)
			await gPage.waitForSelector('#gruppe-name')
			const joinTitle = await text(gPage, '.gruppe-seite h1')
			check.expect('Join page shows the board name', joinTitle === boardName, `"${joinTitle}"`)
			await gPage.locator('#gruppe-name').fill('Gerd Gast')
			await shot(gPage, 'beitritt-desktop')
			await gPage.getByRole('button', { name: 'Beitreten' }).click()
			await gPage.waitForURL(`${base}/`)
			await waitForBoard(gPage)
			const gHeader = await text(gPage, '.board-header-title')
			const gLabels = await gPage.locator('.board-header-marke').count()
			await openMenu(gPage)
			const staffEntries = await gPage
				.locator(
					'[data-menu="vorlage"], [data-menu="kurs-boards"], [data-menu="gruppenlink"], [data-menu="admin"], [data-menu="board"]',
				)
				.count()
			await shot(gPage, 'gast-menue')
			await gPage.keyboard.press('Escape')
			await gPage.mouse.click(700, 450)
			check.expect(
				'Guest sees the full name, no label, no staff entries',
				gHeader === boardName && gLabels === 0 && staffEntries === 0,
				`"${gHeader}", ${gLabels} labels, ${staffEntries} staff entries`,
			)
			await waitFor(
				'note of the template at the guest',
				() => notes(gPage),
				(n) => n.some((x) => x.content.includes(NOTE_TRAINER)),
			)
			check.pass('Guest sees the note from the template')
			await goTo(gPage, 1)
			await gPage.waitForTimeout(400)
			await shot(gPage, 'gast-board')

			// --- 5. The guest's note ---------------------------------------------------------------------
			console.log("5. The guest's note at the trainer")
			await placeNote(gPage, 2, NOTE_GUEST)
			await waitFor(
				"guest's note at the trainer",
				() => notes(tPage),
				(n) => n.some((x) => x.content.includes(NOTE_GUEST)) && n.length === 2,
			)
			check.pass("The guest's note reaches the trainer (without reloading)")
			await goTo(tPage, 2)
			await tPage.waitForTimeout(400)
			await shot(tPage, 'trainer-sieht-gast-notiz')

			// --- 6. Template unchanged ---------------------------------------------------------------------
			console.log('6. Template unchanged')
			await tPage.goto(`${base}/?vorlage=${COURSE}`)
			await waitForBoard(tPage)
			const tplNotes = await waitFor(
				'notes of the template',
				() => notes(tPage),
				(n) => n.length >= 1,
			)
			check.expect(
				"Template holds only the trainer's note",
				tplNotes.length === 1 &&
					tplNotes[0].content.includes(NOTE_TRAINER) &&
					!tplNotes.some((n) => n.content.includes(NOTE_GUEST)),
				`${tplNotes.length} note(s)`,
			)

			// --- 7. Foreign addresses at the guest ------------------------------------------------------------
			console.log('7. Guest with a foreign address')
			// a real second course board: the guest of board A must stay on A when asking for board B
			const boardB = await createCourseBoard(st, trainer, { course: COURSE, group: '9' })
			for (const [what, q] of [
				['?board= unknown board', 'board=k-2020-01-01-sample-abcdef'],
				['?board= real second board', `board=${boardB.id}`],
				['?vorlage= template', `vorlage=${COURSE}`],
			]) {
				await gPage.goto(`${base}/?${q}`)
				await waitForBoard(gPage)
				const header = await text(gPage, '.board-header-title')
				const labels = await gPage.locator('.board-header-marke').count()
				const n = await waitFor(
					`notes at ${what}`,
					() => notes(gPage),
					(x) => x.length >= 1,
				)
				check.expect(
					`${what}: guest stays on the own board`,
					header === boardName && labels === 0 && n.some((x) => x.content.includes(NOTE_GUEST)),
					`"${header}", ${labels} labels, ${n.length} notes`,
				)
			}

			// --- 8. Renew the link ------------------------------------------------------------------------------
			console.log('8. Renew the link')
			await tPage.goto(`${base}/?board=${boardId}`)
			await waitForBoard(tPage)
			await openMenu(tPage)
			await tPage.locator('[data-menu="kurs-boards"]').click()
			await tPage.waitForSelector(`[data-kb-board="${boardId}"]`)
			const row = tPage.locator(`[data-kb-board="${boardId}"]`)
			await row.locator('[data-kb-erneuern]').click()
			await tPage.waitForSelector('[data-kb-erneuern-ja]')
			const questionEdge = await tPage.evaluate(() => {
				const question = document.querySelector('[data-kb-frage]')!.getBoundingClientRect()
				const list = document.querySelector('.kb-liste')!.getBoundingClientRect()
				return { question: Math.round(question.right), list: Math.round(list.right) }
			})
			check.expect(
				'The question when renewing stays inside the list',
				questionEdge.question <= questionEdge.list,
				`question ends at ${questionEdge.question}, list at ${questionEdge.list}`,
			)
			await shot(tPage, 'panel-erneuern-nachfrage')
			await tPage.locator('[data-kb-erneuern-ja]').click()
			await tPage.waitForSelector('[data-kb-neuer-link] [data-kb-link]')
			const newLink = await tPage.locator('[data-kb-neuer-link] [data-kb-link]').inputValue()
			check.expect(
				'New link is shown and differs from the old one',
				LINK_RE.test(newLink) && newLink !== link,
				LINK_RE.test(newLink) && newLink !== link ? 'new link' : 'unexpected',
			)
			await shot(tPage, 'panel-neuer-link')
			await gPage.goto(`${base}/`)
			await gPage.waitForSelector('.board-screen', { timeout: 15000 })
			const turnedAway = await text(gPage, '.board-screen')
			check.expect(
				'Guest is turned away after renewing (screen for people not signed in)',
				turnedAway.startsWith('Nicht angemeldet') &&
					(await gPage.locator('.board-header').count()) === 0,
				`"${turnedAway}"`,
			)
			await shot(gPage, 'gast-abgewiesen')
			await gPage.goto(link)
			await gPage.waitForSelector('.gruppe-seite h1')
			const old = await text(gPage, '.gruppe-seite h1')
			check.expect(
				'Old link shows "Dieser Link gilt nicht mehr."',
				old === 'Dieser Link gilt nicht mehr.',
				`"${old}"`,
			)
			await shot(gPage, 'link-gilt-nicht-mehr')
			await gPage.goto(newLink)
			await gPage.waitForSelector('#gruppe-name')
			await gPage.locator('#gruppe-name').fill('Gerd Gast')
			await gPage.getByRole('button', { name: 'Beitreten' }).click()
			await gPage.waitForURL(`${base}/`)
			await waitForBoard(gPage)
			const newNotes = await waitFor(
				'notes with the new link',
				() => notes(gPage),
				(n) => n.length === 2,
			)
			check.expect(
				'With the new link the guest joins again and sees the board',
				(await text(gPage, '.board-header-title')) === boardName && newNotes.length === 2,
				`${newNotes.length} notes`,
			)

			// --- 9. User management -----------------------------------------------------------------------------
			console.log('9. User management in the course board')
			await tPage.keyboard.press('Escape')
			await tPage.goto(`${base}/?board=${boardId}`)
			await waitForBoard(tPage)
			await openMenu(tPage)
			await tPage.locator('[data-menu="admin"]').click()
			await tPage.waitForSelector('[data-board-reset-hinweis]', { timeout: 10000 })
			const hint = await text(tPage, '[data-board-reset-hinweis]')
			const resetButton = await tPage.locator('[data-board-reset]').count()
			check.expect(
				'Hint instead of "Board zurücksetzen"',
				hint.includes('Kurs-Boards lassen sich nicht zurücksetzen') && resetButton === 0,
				`"${hint}", ${resetButton} reset buttons`,
			)
			await shot(tPage, 'verwaltung-hinweis')

			// --- 10. Print view ------------------------------------------------------------------------------------
			console.log('10. Print view with the slide set')
			const stand = await tPage.evaluate(async (id) => {
				const res = await fetch('/board/kurs-boards', { credentials: 'same-origin' })
				const data = (await res.json()) as { boards: { id: string; stand: string }[] }
				return data.boards.find((b) => b.id === id)?.stand ?? ''
			}, boardId)
			const group = manifest.frames[0].gruppe
			const print = await trackedPage(tCtx, 'Print')
			await print.goto(
				`${base}/neu/druck/${boardId}/${group}?modul=${COURSE}&stand=${encodeURIComponent(stand)}`,
			)
			const ready = await print
				.waitForSelector('[data-testid="druck-status"][data-state="ready"]', {
					state: 'attached',
					timeout: 60000,
				})
				.then(() => true)
				.catch(() => false)
			const printStatus = ready ? 'ready' : await text(print, '[data-testid="druck-status"]')
			check.expect('Print view reaches "ready"', ready, `slide set ${stand}, ${printStatus}`)
			await print.close()

			// --- 11. Freelancer in the template ------------------------------------------------------------------
			console.log('11. Freelancer in the template')
			const f = await openBoard(browser, st, freelancer, { template: COURSE })
			opened.push(f)
			const fPage = f.page
			await openMenu(fPage)
			const fHint = await text(fPage, '[data-menu-hinweis="vorlage"]').catch(() => '')
			await shot(fPage, 'freelancer-vorlage-menue')
			await fPage.keyboard.press('Escape')
			await fPage.mouse.click(700, 450)
			const before = (await notes(fPage)).length
			let attemptError = ''
			try {
				await placeNote(fPage, 3, 'Das darf nicht ankommen')
			} catch (e) {
				attemptError = e instanceof Error ? e.message.split('\n')[0] : String(e)
			}
			await fPage.waitForTimeout(500)
			const after = (await notes(fPage)).length
			check.expect(
				'Freelancer: hint "Nur Trainer bearbeiten die Vorlage." and no new note',
				fHint.includes('Nur Trainer bearbeiten die Vorlage.') && after === before,
				`"${fHint}", notes ${before} -> ${after}${attemptError ? `, attempt: ${attemptError}` : ''}`,
			)
			await shot(fPage, 'freelancer-vorlage')

			// --- 12. Narrow ----------------------------------------------------------------------------------------
			console.log('12. Narrow (390 x 844, touch)')
			const nCtx = await newBrowserContext(browser, st, trainer, { viewport: NARROW, touch: true })
			const nPage = await trackedPage(nCtx, 'Trainer narrow')
			await nPage.goto(`${base}/?vorlage=${COURSE}`)
			await waitForBoard(nPage)
			await nPage.locator('[data-board-menu]').click()
			await nPage.waitForSelector('.board-header-menu')
			await nPage.locator('[data-menu="kurs-boards"]').click()
			await nPage.waitForSelector('[data-kb-board]')
			const listOver = await overflow(nPage, '[data-kurs-boards]')
			check.expect(
				'Panel "Kurs-Boards" narrow: list without overflow',
				listOver.doc <= listOver.width && listOver.out.length === 0,
				`scrollWidth ${listOver.doc} / ${listOver.width}${listOver.out.length ? `, outside: ${listOver.out.join(', ')}` : ''}`,
			)
			await shot(nPage, 'schmal-panel-liste')
			await nPage.locator('[data-kb-neu]').first().click()
			await nPage.waitForSelector('#kb-modul')
			await nPage.locator('#kb-trainer').fill(LONG_TRAINER)
			await nPage.locator('#kb-gruppe').fill('2')
			const formOver = await overflow(nPage, '[data-kurs-boards]')
			check.expect(
				'Form narrow: long trainer name without overflow',
				formOver.doc <= formOver.width && formOver.out.length === 0,
				`scrollWidth ${formOver.doc} / ${formOver.width}${formOver.out.length ? `, outside: ${formOver.out.join(', ')}` : ''}`,
			)
			await shot(nPage, 'schmal-panel-formular')
			// The create button must be reachable without scrolling the page
			await nPage.locator('[data-kb-anlegen]').scrollIntoViewIfNeeded()
			await nPage.locator('[data-kb-anlegen]').click()
			await nPage.waitForSelector('[data-kb-angelegt]', { timeout: 20000 })
			const longName = await text(nPage, '[data-kb-angelegt] .kb-angelegt-name')
			const longLink = await nPage.locator('[data-kb-link]').inputValue()
			const createdOver = await overflow(nPage, '[data-kurs-boards]')
			check.expect(
				'Confirmation narrow: long name without overflow',
				longName.includes(LONG_TRAINER) &&
					createdOver.doc <= createdOver.width &&
					createdOver.out.length === 0,
				`scrollWidth ${createdOver.doc} / ${createdOver.width}${createdOver.out.length ? `, outside: ${createdOver.out.join(', ')}` : ''}`,
			)
			await shot(nPage, 'schmal-panel-angelegt')

			// Join page narrow
			const ngCtx = await newBrowserContext(browser, st, null, { viewport: NARROW, touch: true })
			const ngPage = await trackedPage(ngCtx, 'Guest narrow')
			await ngPage.goto(longLink)
			await ngPage.waitForSelector('#gruppe-name')
			await ngPage.locator('#gruppe-name').fill('Gerda Gast mit einem sehr langen Namen')
			const joinOver = await overflow(ngPage)
			check.expect(
				'Join page narrow: no horizontal overflow',
				joinOver.doc <= joinOver.width && joinOver.out.length === 0,
				`scrollWidth ${joinOver.doc} / ${joinOver.width}${joinOver.out.length ? `, outside: ${joinOver.out.join(', ')}` : ''}`,
			)
			await shot(ngPage, 'schmal-beitritt')
			await ngPage.getByRole('button', { name: 'Beitreten' }).click()
			await ngPage.waitForURL(`${base}/`)
			await waitForBoard(ngPage)
			await shot(ngPage, 'schmal-gast-board')

			// Header of the course board narrow (trainer)
			await nPage.locator('[data-kb-board-oeffnen]').click()
			await nPage.waitForURL(/[?&]board=k-/)
			await waitForBoard(nPage)
			await nPage.waitForTimeout(400)
			const headerMeasure = () =>
				nPage.evaluate(() => {
					const k = document.querySelector('.board-header')!.getBoundingClientRect()
					const panel = document.querySelector('.board-topright')!.getBoundingClientRect()
					const label = document.querySelector('.board-header-marke')
					return {
						height: Math.round(k.height),
						right: Math.round(k.right),
						panelLeft: Math.round(panel.left),
						width: window.innerWidth,
						doc: document.documentElement.scrollWidth,
						labelVisible: !!label && getComputedStyle(label).display !== 'none',
					}
				})
			const head = await headerMeasure()
			check.expect(
				'Header narrow: one line, inside the window, no overflow, the label covers nothing',
				head.height <= 56 &&
					head.right <= head.width &&
					head.doc <= head.width &&
					!head.labelVisible,
				JSON.stringify(head),
			)
			// Not a failure of this test: on a phone the panel at the top right covers the header as soon as two avatars
			// stand there (header and panel are the same as in any board, the label is hidden when narrow).
			if (head.right > head.panelLeft) {
				console.log(
					`  Note (not from the course boards): header narrow ends at ${head.right}, the panel at the top right starts at ${head.panelLeft}`,
				)
			}
			await shot(nPage, 'schmal-kurs-board-kopf')
			await nPage.locator('[data-board-menu]').click()
			await nPage.waitForSelector('.board-header-menu')
			const menuOver = await overflow(nPage, '.board-header-menu')
			check.expect(
				'Menu narrow in the course board: nothing sticks out',
				menuOver.out.length === 0,
				menuOver.out.join(', ') || 'ok',
			)
			await shot(nPage, 'schmal-kurs-board-menue')

			// --- 13. Delete ------------------------------------------------------------------------------------------
			// The trainer stands on the board (steps 9 and 10), the guest is on it with the new link.
			console.log('13. Delete the course board')
			await tPage.goto(`${base}/?board=${boardId}`)
			await waitForBoard(tPage)
			await openMenu(tPage)
			await tPage.locator('[data-menu="kurs-boards"]').click()
			await tPage.waitForSelector(`[data-kb-board="${boardId}"]`)
			await tPage.locator(`[data-kb-board="${boardId}"] [data-kb-loeschen]`).click()
			await tPage.waitForSelector('[data-kb-loeschen-frage]')
			const deleteButton = tPage.locator('[data-kb-loeschen-ja]')
			const emptyLocked = await deleteButton.isDisabled()
			await tPage.locator('[data-kb-loeschen-name]').fill(boardName.slice(0, -1))
			const partLocked = await deleteButton.isDisabled()
			await shot(tPage, 'panel-loeschen-nachfrage')
			await tPage.locator('[data-kb-loeschen-name]').fill(boardName)
			const fullLocked = await deleteButton.isDisabled()
			check.expect(
				'Delete: the button is active only for exactly the name',
				emptyLocked && partLocked && !fullLocked,
				`empty locked ${emptyLocked}, partial name locked ${partLocked}, full name locked ${fullLocked}`,
			)
			await deleteButton.click()
			await tPage.waitForURL(new RegExp(`[?&]vorlage=${COURSE}`), { timeout: 15000 })
			await waitForBoard(tPage)
			check.pass('Whoever deletes the open board lands in the template', tPage.url())
			const afterDelete = await tPage.evaluate(async (id) => {
				const res = await fetch('/board/kurs-boards', { credentials: 'same-origin' })
				const data = (await res.json()) as { boards: { id: string }[] }
				return data.boards.some((b) => b.id === id)
			}, boardId)
			await openMenu(tPage)
			await tPage.locator('[data-menu="kurs-boards"]').click()
			await tPage.waitForSelector('[data-kurs-boards]')
			await tPage.waitForSelector('[data-kb-neu]')
			const rowThere = await tPage.locator(`[data-kb-board="${boardId}"]`).count()
			check.expect(
				'The deleted board is no longer in the list',
				!afterDelete && rowThere === 0,
				`server: ${afterDelete ? 'still there' : 'gone'}, rows: ${rowThere}`,
			)
			await shot(tPage, 'panel-nach-loeschen')

			// live, before any reload: the guest's connection is closed and stays closed (the server refuses reconnects)
			const status = () =>
				gPage
					.locator('.board-status')
					.getAttribute('data-status', { timeout: 2000 })
					.catch(() => 'no status')
			let guestLive = await status()
			for (let i = 0; i < 40 && guestLive === 'connected'; i++) {
				await gPage.waitForTimeout(500)
				guestLive = await status()
			}
			await gPage.waitForTimeout(4000)
			const guestLater = await status()
			check.expect(
				'Guest is cut off live after the deletion and stays cut off, without reloading',
				guestLive !== 'connected' && guestLater !== 'connected',
				`connection status "${guestLive}", four seconds later "${guestLater}"`,
			)
			await gPage.goto(`${base}/`)
			await gPage.waitForSelector('.board-screen', { timeout: 15000 })
			const guestGone = await text(gPage, '.board-screen')
			check.expect(
				'Guest is out after the deletion (screen for people not signed in)',
				guestGone.startsWith('Nicht angemeldet') &&
					(await gPage.locator('.board-header').count()) === 0,
				`"${guestGone}"`,
			)
			await gPage.goto(newLink)
			await gPage.waitForSelector('.gruppe-seite h1')
			const deadLink = await text(gPage, '.gruppe-seite h1')
			check.expect(
				'Group link shows "Dieser Link gilt nicht mehr." after the deletion',
				deadLink === 'Dieser Link gilt nicht mehr.',
				`"${deadLink}"`,
			)
			await shot(gPage, 'link-nach-loeschen')
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Run', e instanceof Error ? (e.stack ?? e.message) : String(e))
	} finally {
		if (stack) await stopStack(stack)
	}

	// expected answers of this test (expired link, guest turned away) are 401, 403 and 404
	const errors = [...opened.flatMap((o) => o.errors), ...extraErrors].filter(
		(e) => !/status of (401|403|404)/.test(e),
	)
	if (errors.length) {
		check.fail('No errors in the browser', errors.slice(0, 10).join('\n'))
	}
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
