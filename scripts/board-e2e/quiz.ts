/**
 * Browser end-to-end test: the quiz on the board. A trainer and two guests (Anna, Carl) on a course board of the test
 * course `sample`, Anna additionally as a tablet.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/quiz.ts [--port 5871] [--sync-port 3471] [--headed]
 *
 * Runs on the helper (scripts/board-e2e/lib/board.ts): own sync server and Vite on the given ports with a temporary data
 * directory and the test content, stopped at the end. The slide is `frame:sample-08-quiz` (six questions, four answers
 * each, right answers B C A B D C).
 *
 * Checks:
 *   1. Card "bereit" with title and "6 Fragen"; the trainer has "Quiz starten", the guests have no buttons
 *   2. Start: Anna sees question 1 (right answer not marked), Carl on another slide sees the notice with "Zur Folie"
 *   3. Trainer: counter "0 von 2", after "Namen zeigen" Anna and Carl are missing
 *   4. Anna picks B, then C: trainer "1 von 2" and stays there
 *   5. Reload and a second tab: C stays picked
 *   6. Carl picks A: "Alle haben geantwortet."
 *   7. Resolve: right B, "Deine Antwort" C, bars 1/0/1/0, no "Carl" on Anna's card
 *   8. Late answer of Carl: `quiz-fehler` `nicht-offen`, nothing counted, buttons locked
 *   9. Restart of the sync server in the middle of question 2: Anna's answer and the counter come back
 *  10. Questions 2 to 6, results for Anna (4 of 6) and Carl (3 of 6), overview for the trainer
 *  11. Reset with a confirmation: all back to "bereit", quiz.json without answers
 *  12. Tablet: buttons at least 44 x 44 px, tapping picks, swiping moves the board, the note tool places nothing
 *  13. Print view without a quiz card
 *  15. Try-out: the trainer plays along in the template (question, resolution); a course board created afterwards
 *      starts fresh
 *  16. Local preview (?dev=1): a run in the tab without a server
 *  14. No page and console errors except the expected ones
 * Screenshots go to reports/board-e2e/<time>-quiz-*.png. Exit code 1 on failure.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	newBrowserContext,
	openBoard,
	printUrl,
	restartSync,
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
	headed: boolean
}

function parseArgs(argv: string[]): Args {
	const args: Args = { port: 5871, syncPort: 3471, headed: false }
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
const LARGE = { width: 1440, height: 900 }
const TABLET = { width: 1024, height: 768 }
const COURSE = 'sample'
const FRAME = 'frame:sample-08-quiz'
const KEY = `${FRAME}#1`
const RIGHT = [1, 2, 0, 1, 3, 2]
const ANNA_ANSWERS = [2, 2, 1, 1, 3, 2]
const CARL_ANSWERS = [0, 1, 0, 1, 0, 2]
const LETTER = ['A', 'B', 'C', 'D']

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

const cardSel = `[data-board-quiz="${KEY}"]`
const phaseSel = (p: string) => `${cardSel}[data-phase="${p}"]`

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

const frameIds = (page: Page) =>
	page.evaluate(() => (window as unknown as DevWindow).__board!.frameIds)

/** Go to the quiz slide and wait until the card is there. */
async function toQuizSlide(page: Page) {
	const ids = await frameIds(page)
	const index = ids.indexOf(FRAME)
	if (index < 0) throw new Error(`${FRAME} is not in the manifest`)
	await goTo(page, index)
	await page.waitForSelector(`[data-frame-id="${FRAME}"][data-ready="1"]`, { timeout: 15000 })
	await page.waitForSelector(cardSel, { timeout: 15000 })
	return index
}

const waitForPhase = (page: Page, phase: string, ms = 12000) =>
	page.waitForSelector(phaseSel(phase), { timeout: ms })

const action = (page: Page, name: string) =>
	page.locator(`${cardSel} button[data-quiz-aktion="${name}"]`)

/**
 * Press a button of the card as soon as it is no longer locked (the card locks buttons for 300 ms after a click).
 * Without the wait Playwright would look for the locked button with changing scroll alignments and move the view of the
 * board (the container is `overflow: hidden` but can be scrolled by script).
 */
async function press(page: Page, name: string) {
	await page.waitForSelector(`${cardSel} button[data-quiz-aktion="${name}"]:not([disabled])`, {
		timeout: 8000,
	})
	await action(page, name).click()
}

async function counter(page: Page) {
	return page.evaluate((sel) => {
		const z = document.querySelector<HTMLElement>(`${sel} [data-quiz-zaehler]`)
		if (!z) return null
		return {
			answers: z.dataset.antworten ? Number(z.dataset.antworten) : null,
			total: z.dataset.gesamt ? Number(z.dataset.gesamt) : null,
			text: (z.textContent ?? '').replace(/\s+/g, ' ').trim(),
		}
	}, cardSel)
}

const waitForCounter = (page: Page, answers: number, total: number, ms = 12000) =>
	waitFor(
		`counter ${answers} of ${total}`,
		() => counter(page),
		(z) => z?.answers === answers && z?.total === total,
		ms,
	)

const missingNames = (page: Page) =>
	page.evaluate(
		(sel) =>
			Array.from(document.querySelectorAll(`${sel} [data-quiz-fehlt] li`)).map((li) =>
				(li.textContent ?? '').trim(),
			),
		cardSel,
	)

/** Switch "Namen zeigen" on or off (the state applies to this browser). */
async function setNames(page: Page, on: boolean) {
	const button = action(page, 'namen')
	if ((await button.count()) === 0) return
	const text = ((await button.textContent()) ?? '').toLowerCase()
	const isOn = text.includes('ausblenden')
	if (isOn !== on) await press(page, 'namen')
}

async function pick(page: Page, index: number) {
	await page.locator(`${cardSel} button[data-quiz-antwort="${index}"]`).click()
	await page.waitForSelector(
		`${cardSel} button[data-quiz-antwort="${index}"][aria-checked="true"]`,
		{ timeout: 8000 },
	)
	await page.waitForSelector(`${cardSel} [data-quiz-status="gesendet"]`, { timeout: 8000 })
}

const control = (page: Page) =>
	page.evaluate((k) => (window as unknown as DevWindow).__board!.kurs!.getQuiz(k), KEY)

const noteCount = (page: Page) =>
	page.evaluate(
		() =>
			(window as unknown as DevWindow)
				.__board!.editor.getPageShapes()
				.filter((s) => s.type === 'note').length,
	)

const camera = (page: Page) =>
	page.evaluate(() => ({ ...(window as unknown as DevWindow).__board!.controller.camera }))

/** How many slide px the content of the card reaches beyond its edge (0 = nothing cut off). */
const clipped = (page: Page) =>
	page.evaluate((sel) => {
		const k = document.querySelector<HTMLElement>(`${sel} .quiz-karte`)
		if (!k) return -1
		const r = k.getBoundingClientRect()
		const foot = k.querySelector<HTMLElement>('.quiz-fuss')?.getBoundingClientRect()
		const bottom = Math.max(k.scrollHeight - k.clientHeight, foot ? foot.bottom - r.bottom : 0)
		return Math.round(bottom)
	}, cardSel)

/** `quiz.json` of a course board: `<board>/<course>/quiz.json` (a course without the root folder) or `<board>/quiz.json`. */
function quizJsonPath(stack: Stack, boardId: string): string | null {
	for (const rel of [`${boardId}/${COURSE}/quiz.json`, `${boardId}/quiz.json`]) {
		const path = join(stack.tempDir, 'server/data/board', rel)
		if (existsSync(path)) return path
	}
	return null
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	const opened: OpenBoard[] = []
	const extraErrors: string[] = []
	/** Index ranges of an `errors` array in which connection errors are expected (sync server restart). */
	const restartWindows: { errors: string[]; from: number; to: number }[] = []
	let stack: Stack | null = null

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const st = stack
		const base = st.base
		const trainer = await createStaff(st, 'trainer', 'Tina Trainer')
		const board = await createCourseBoard(st, trainer, { course: COURSE })
		const anna = await joinAsGuest(st, board, 'Anna Guest')
		const carl = await joinAsGuest(st, board, 'Carl Guest')
		console.log(`Course board ${board.id} (${COURSE}), board ${base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const open = async (account: Account, options?: OpenOptions) => {
				const o = await openBoard(browser, st, account, options)
				opened.push(o)
				return o
			}
			/** A page in a context of the suite, with its errors collected. */
			const trackedPage = async (context: BrowserContext, who: string) => {
				const page = await context.newPage()
				page.on('pageerror', (e) => extraErrors.push(`${who}: ${e.message}`))
				page.on('console', (m) => {
					if (m.type() === 'error') extraErrors.push(`${who}: ${m.text()}`)
				})
				return page
			}
			const shot = async (page: Page, name: string) => {
				await sleep(350)
				const path = join(OUT_DIR, `${iso}-quiz-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}

			// --- 1. Everybody opens the quiz slide ------------------------------------------------
			console.log('1. Card "bereit"')
			const t = await open(trainer, { board: board.id })
			const a = await open(anna)
			const c = await open(carl)
			const tPage = t.page
			const aPage = a.page
			const cPage = c.page
			const aCtx = a.context
			const tCtx = t.context
			const quizIndex = await toQuizSlide(tPage)
			await toQuizSlide(aPage)
			await toQuizSlide(cPage)
			for (const p of [tPage, aPage, cPage]) await waitForPhase(p, 'bereit')
			const cardText = async (p: Page) =>
				((await p.locator(cardSel).textContent()) ?? '').replace(/\s+/g, ' ')
			const tText = await cardText(tPage)
			const aText = await cardText(aPage)
			check.expect(
				'Card "bereit" shows the title and "6 Fragen" (all three)',
				/Sample quiz/.test(tText) &&
					/6 fragen/i.test(tText) &&
					/6 fragen/i.test(aText) &&
					/Sample quiz/.test(await cardText(cPage)),
				`Trainer: "${tText.slice(0, 90)}"`,
			)
			const roles = await Promise.all(
				[tPage, aPage, cPage].map((p) => p.locator(cardSel).getAttribute('data-rolle')),
			)
			const tButtons = await tPage.locator(`${cardSel} button[data-quiz-aktion="starten"]`).count()
			const aButtons = await aPage.locator(`${cardSel} button`).count()
			const cButtons = await cPage.locator(`${cardSel} button`).count()
			check.expect(
				'Trainer has "Quiz starten", the guests have no buttons',
				tButtons === 1 &&
					aButtons === 0 &&
					cButtons === 0 &&
					roles.join() === 'staff,teilnehmer,teilnehmer',
				`Trainer ${tButtons}, Anna ${aButtons}, Carl ${cButtons}, roles ${roles.join()}`,
			)
			await shot(tPage, 'trainer-1-bereit')
			await shot(aPage, 'anna-1-bereit')

			// --- 2. Start, notice at Carl -------------------------------------------------------------
			console.log('2. Start the quiz, notice at Carl')
			await goTo(cPage, 0)
			await tPage.locator(`${cardSel} button[data-quiz-aktion="starten"]`).click()
			await waitForPhase(aPage, 'frage')
			await waitForPhase(tPage, 'frage')
			const aAnswers = await aPage.locator(`${cardSel} button[data-quiz-antwort]`).count()
			const aMarked = await aPage.locator(`${cardSel} [data-richtig]`).count()
			const aAbove = ((await aPage.locator(`${cardSel} .quiz-ueber`).textContent()) ?? '').trim()
			check.expect(
				'Anna sees question 1 with four answers, the right one is not marked',
				aAnswers === 4 && aMarked === 0 && /FRAGE 1 VON 6/.test(aAbove),
				`${aAnswers} answers, ${aMarked} marks, "${aAbove}"`,
			)
			await cPage.waitForSelector('[data-quiz-hinweis]', { timeout: 8000 })
			const noticeText = ((await cPage.locator('[data-quiz-hinweis]').textContent()) ?? '')
				.replace(/\s+/g, ' ')
				.trim()
			check.expect(
				'Carl on another slide sees "Quiz läuft: Frage 1 von 6"',
				noticeText.includes('Quiz läuft: Frage 1 von 6'),
				`"${noticeText}"`,
			)
			await shot(cPage, 'carl-hinweis')
			await cPage.locator('[data-quiz-zur-folie]').click()
			await cPage.waitForFunction(
				(i) => (window as unknown as DevWindow).__board!.index === i,
				quizIndex,
				{ timeout: 8000 },
			)
			await waitForPhase(cPage, 'frage')
			const noticeGone = await cPage
				.waitForSelector('[data-quiz-hinweis]', { state: 'detached', timeout: 5000 })
				.then(() => true)
				.catch(() => false)
			check.expect(
				'"Zur Folie" takes Carl to the quiz slide, the notice disappears',
				noticeGone,
				noticeGone ? 'question visible' : 'notice still there',
			)

			// --- 3. Counter and missing names at the trainer ----------------------------------------------
			console.log('3. Counter at the trainer')
			await setNames(tPage, false)
			const z0 = await waitForCounter(tPage, 0, 2)
			check.expect('Counter "0 von 2"', /0 von 2/.test(z0!.text), `"${z0!.text}"`)
			await shot(tPage, 'trainer-2-frage')
			await setNames(tPage, true)
			const missing0 = await waitFor(
				'missing names',
				() => missingNames(tPage),
				(n) => n.length === 2,
			)
			check.expect(
				'After "Namen zeigen" Anna and Carl are missing',
				missing0.some((n) => n.includes('Anna')) && missing0.some((n) => n.includes('Carl')),
				missing0.join(' | '),
			)

			// --- 4. Anna picks B, then C -------------------------------------------------------------------
			console.log('4. Anna answers')
			await pick(aPage, 1)
			const z1 = await waitForCounter(tPage, 1, 2)
			const missing1 = await waitFor(
				'only Carl missing',
				() => missingNames(tPage),
				(n) => n.length === 1,
			)
			check.expect(
				'Anna picks B: "Antwort gesendet", trainer "1 von 2", only Carl is missing',
				missing1[0].includes('Carl') && z1!.answers === 1,
				`"${z1!.text}", missing: ${missing1.join(' | ')}`,
			)
			await pick(aPage, 2)
			await waitFor(
				'staff state: Anna C',
				() =>
					tPage.evaluate((k) => {
						const s = (window as unknown as DevWindow).__board!.quiz!.staff(k)
						return s?.personen.find((p) => p.anzeige.startsWith('Anna'))?.antworten[0] ?? null
					}, KEY),
				(v) => v === 2,
			)
			const z1b = await counter(tPage)
			check.expect(
				'Anna changes to C: the trainer stays at "1 von 2"',
				z1b!.answers === 1 && z1b!.total === 2,
				`"${z1b!.text}"`,
			)
			await shot(tPage, 'trainer-3-frage-namen')
			await shot(aPage, 'anna-2-frage-gewaehlt')

			// --- 5. Reload and a second tab ----------------------------------------------------------------
			console.log('5. Reload, second tab')
			await aPage.reload()
			await waitForBoard(aPage)
			await toQuizSlide(aPage)
			await waitForPhase(aPage, 'frage')
			await aPage.waitForSelector(`${cardSel} button[data-quiz-antwort="2"][aria-checked="true"]`, {
				timeout: 10000,
			})
			const a2Page = await aCtx.newPage()
			a2Page.on('pageerror', (e) => extraErrors.push(`Anna (2nd tab): ${e.message}`))
			a2Page.on('console', (m) => {
				if (m.type() === 'error') extraErrors.push(`Anna (2nd tab): ${m.text()}`)
			})
			await a2Page.goto(`${base}/`)
			await waitForBoard(a2Page)
			await toQuizSlide(a2Page)
			await waitForPhase(a2Page, 'frage')
			await a2Page.waitForSelector(
				`${cardSel} button[data-quiz-antwort="2"][aria-checked="true"]`,
				{ timeout: 10000 },
			)
			check.pass('After a reload and in a second tab C stays picked')
			await a2Page.close()

			// --- 6. Carl picks A ----------------------------------------------------------------------------
			console.log('6. Carl answers')
			await pick(cPage, 0)
			const z2 = await waitForCounter(tPage, 2, 2)
			check.expect(
				'Carl picks A: "2 von 2", "Alle haben geantwortet."',
				z2!.text.includes('Alle haben geantwortet.'),
				`"${z2!.text}"`,
			)

			// --- 7. Resolve -----------------------------------------------------------------------------------
			console.log('7. Resolve')
			await press(tPage, 'aufloesen')
			await waitForPhase(aPage, 'aufgeloest')
			await waitForPhase(cPage, 'aufgeloest')
			await waitForPhase(tPage, 'aufgeloest')
			const barValues = async (p: Page) =>
				waitFor(
					'bars',
					() =>
						p.evaluate(
							(sel) =>
								[0, 1, 2, 3].map((i) =>
									document
										.querySelector(`${sel} [data-quiz-balken="${i}"]`)
										?.getAttribute('data-anzahl'),
								),
							cardSel,
						),
					(w) => w.every((x) => x !== null && x !== undefined),
				)
			const bA = await barValues(aPage)
			const rightA = await aPage.evaluate(
				(sel) =>
					Array.from(document.querySelectorAll(`${sel} div[data-quiz-antwort][data-richtig]`)).map(
						(e) => e.getAttribute('data-quiz-antwort'),
					),
				cardSel,
			)
			const ownA = await aPage.evaluate(
				(sel) =>
					Array.from(document.querySelectorAll(`${sel} div[data-quiz-antwort][data-eigene]`)).map(
						(e) => e.getAttribute('data-quiz-antwort'),
					),
				cardSel,
			)
			const aHtml = await aPage.locator(cardSel).innerHTML()
			const aBody = ((await aPage.locator(cardSel).textContent()) ?? '').replace(/\s+/g, ' ')
			check.expect(
				'Anna: right B, "Deine Antwort" at C, bars 1/0/1/0, no "Carl" in the DOM of the card',
				rightA.join() === '1' &&
					ownA.join() === '2' &&
					bA.join() === '1,0,1,0' &&
					!/Carl/.test(aHtml) &&
					!/Guest/.test(aHtml) &&
					/Deine Antwort/.test(aBody) &&
					/Nicht richtig\. Richtig ist B\./.test(aBody),
				`right ${rightA}, own ${ownA}, bars ${bA.join('/')}`,
			)
			await shot(aPage, 'anna-3-aufgeloest')
			await shot(tPage, 'trainer-4-aufgeloest-namen')
			await shot(cPage, 'carl-aufgeloest')

			// --- 8. Late answer ---------------------------------------------------------------------------------
			console.log('8. Late answer')
			const run = (await control(cPage))!
			await cPage.evaluate(
				({ k, s }) => {
					;(window as unknown as DevWindow).__board!.quiz!.antworten({
						quiz: k,
						lauf: s.lauf,
						hash: s.hash,
						frage: 0,
						antwort: 3,
					})
				},
				{ k: KEY, s: run },
			)
			const failure = await waitFor(
				'quiz-fehler',
				() => cPage.evaluate((k) => (window as unknown as DevWindow).__board!.quiz!.fehler(k), KEY),
				(f) => f !== null,
			)
			await sleep(400)
			const openButtons = await cPage
				.locator(`${cardSel} button[data-quiz-antwort]:not([disabled])`)
				.count()
			const bT = await barValues(tPage)
			check.expect(
				'Late answer of Carl: nicht-offen, nothing counted, no clickable answers',
				failure!.grund === 'nicht-offen' && openButtons === 0 && bT.join() === '1,0,1,0',
				`reason ${failure!.grund}, clickable ${openButtons}, bars ${bT.join('/')}`,
			)

			// --- 9. Restart of the sync server in the middle of question 2 ----------------------------------------
			console.log('9. Restart of the sync server')
			await press(tPage, 'weiter')
			await waitForPhase(aPage, 'frage')
			await waitForPhase(tPage, 'frage')
			await pick(aPage, ANNA_ANSWERS[1])
			await waitForCounter(tPage, 1, 2)
			// wait until the answer is in the store (at most 5 s), then restart
			await waitFor(
				"quiz.json with Anna's answer",
				async () => {
					const path = quizJsonPath(st, board.id)
					return path ? readFileSync(path, 'utf8') : ''
				},
				(text) => /\[\s*2,\s*2,/.test(text),
				9000,
			).catch(() => '')
			for (const o of [t, a, c]) {
				restartWindows.push({ errors: o.errors, from: o.errors.length, to: Infinity })
			}
			await restartSync(st)
			await aPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 40000 })
			await tPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 40000 })
			await cPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 40000 })
			const zAfter = await waitForCounter(tPage, 1, 2, 30000)
			await aPage.waitForSelector(
				`${cardSel} button[data-quiz-antwort="${ANNA_ANSWERS[1]}"][aria-checked="true"]`,
				{ timeout: 20000 },
			)
			await aPage.waitForSelector(`${cardSel} [data-quiz-status="gesendet"]`, { timeout: 20000 })
			for (const w of restartWindows) w.to = w.errors.length
			check.expect(
				"After the restart Anna's answer and the trainer's counter come back",
				zAfter!.answers === 1 && zAfter!.total === 2,
				`"${zAfter!.text}", phase ${await tPage.locator(cardSel).getAttribute('data-phase')}`,
			)

			// --- 10. Questions 2 to 6, results -----------------------------------------------------------------------
			console.log('10. Questions 2 to 6, results')
			const answerQuestion = async (question: number) => {
				if (question !== 1) await pick(aPage, ANNA_ANSWERS[question])
				await pick(cPage, CARL_ANSWERS[question])
				await waitForCounter(tPage, 2, 2)
			}
			let resolvedError = ''
			const cutOff: string[] = []
			const measureCutOff = async (where: string) => {
				for (const [name, p] of [
					['Trainer', tPage],
					['Anna', aPage],
					['Carl', cPage],
				] as const) {
					const px = await clipped(p)
					if (px > 1) cutOff.push(`${where} (${name}): ${px} px`)
				}
			}
			for (let f = 1; f < 6; f++) {
				await answerQuestion(f)
				await measureCutOff(`question ${f + 1} running`)
				await press(tPage, 'aufloesen')
				await waitForPhase(aPage, 'aufgeloest')
				await waitForPhase(tPage, 'aufgeloest')
				await measureCutOff(`question ${f + 1} resolved`)
				await barValues(aPage)
				const right = await aPage.evaluate(
					(sel) =>
						document
							.querySelector(`${sel} div[data-quiz-antwort][data-richtig]`)
							?.getAttribute('data-quiz-antwort'),
					cardSel,
				)
				if (Number(right) !== RIGHT[f])
					resolvedError += ` question ${f + 1}: right ${right}, expected ${LETTER[RIGHT[f]]}`
				if (f < 5) {
					await press(tPage, 'weiter')
					await waitForPhase(aPage, 'frage')
					await waitForPhase(tPage, 'frage')
				}
			}
			check.expect(
				'Questions 2 to 6 run through, the resolution marks the right answer each time',
				resolvedError === '',
				resolvedError || `right: ${RIGHT.map((r) => LETTER[r]).join(' ')}`,
			)
			check.expect(
				'During the questions nothing reaches beyond the edge of the card (trainer, Anna, Carl)',
				cutOff.length === 0,
				cutOff.join(' | ') || 'everything inside the card',
			)
			await setNames(tPage, false)
			await press(tPage, 'beenden')
			for (const p of [aPage, cPage, tPage]) await waitForPhase(p, 'beendet')
			const result = (p: Page) =>
				waitFor(
					'result',
					() =>
						p.evaluate((sel) => {
							const e = document.querySelector<HTMLElement>(`${sel} [data-quiz-ergebnis]`)
							return e
								? {
										right: e.dataset.richtig,
										total: e.dataset.gesamt,
										text: (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
									}
								: null
						}, cardSel),
					(e) => e !== null,
				)
			const eA = await result(aPage)
			const eC = await result(cPage)
			check.expect(
				'Anna sees "4 von 6 richtig", Carl "3 von 6 richtig"',
				eA!.right === '4' &&
					eA!.total === '6' &&
					eC!.right === '3' &&
					eC!.total === '6' &&
					eA!.text.includes('4 von 6 richtig') &&
					eC!.text.includes('3 von 6 richtig'),
				`Anna "${eA!.text.slice(0, 40)}", Carl "${eC!.text.slice(0, 40)}"`,
			)
			await shot(aPage, 'anna-4-beendet')
			await shot(cPage, 'carl-beendet')
			const perQuestion = await waitFor(
				'overview per question',
				() =>
					tPage.evaluate(
						(sel) =>
							Array.from(
								document.querySelectorAll(`${sel} [data-quiz-uebersicht] .quiz-je-text`),
							).map((e) => (e.textContent ?? '').trim()),
						cardSel,
					),
				(l) => l.length === 6,
			)
			const offset = await tPage.evaluate(() =>
				Array.from(document.querySelectorAll<HTMLElement>('*'))
					.filter((e) => e.scrollTop !== 0 || e.scrollLeft !== 0)
					.map((e) => `${e.tagName.toLowerCase()}.${e.className} ${e.scrollLeft},${e.scrollTop}`),
			)
			check.expect(
				'Trainer: after ending nothing has slipped (no scroll offset in the document)',
				offset.length === 0,
				offset.join(' | ') || 'no offset',
			)
			await shot(tPage, 'trainer-5-beendet')
			await setNames(tPage, true)
			const people = await waitFor(
				'rows per person',
				() =>
					tPage.evaluate(
						(sel) =>
							Array.from(document.querySelectorAll(`${sel} [data-person]`)).map((r) =>
								(r.textContent ?? '').replace(/\s+/g, ' ').trim(),
							),
						cardSel,
					),
				(l) => l.length === 2,
			)
			check.expect(
				'Trainer: percentage per question and both people with their result',
				perQuestion.join(',') === '0 %,50 %,50 %,100 %,50 %,100 %' &&
					/Anna Guest.*4$/.test(people[0]) &&
					/Carl Guest.*3$/.test(people[1]),
				`${perQuestion.join(' ')} | ${people.join(' | ')}`,
			)
			await shot(tPage, 'trainer-6-beendet-personen')

			// --- 11. Reset ---------------------------------------------------------------------------------------------
			console.log('11. Reset')
			await press(tPage, 'zuruecksetzen')
			await tPage.waitForSelector(`${cardSel} button[data-quiz-aktion="bestaetigen"]`, {
				timeout: 5000,
			})
			const confirmation = ((await tPage.locator(cardSel).textContent()) ?? '').replace(/\s+/g, ' ')
			await shot(tPage, 'trainer-7-rueckfrage')
			await press(tPage, 'bestaetigen')
			for (const p of [aPage, cPage, tPage]) await waitForPhase(p, 'bereit')
			const stored = await waitFor(
				'quiz.json without answers',
				async () => {
					const path = quizJsonPath(st, board.id)
					return path ? JSON.parse(readFileSync(path, 'utf8')) : null
				},
				(j) =>
					j === null ||
					Object.values(j.quizze ?? {}).every((q) =>
						Object.values(
							(q as { personen: Record<string, { antworten: unknown[] }> }).personen,
						).every((p) => p.antworten.every((x) => x === null)),
					),
				9000,
			).catch(() => 'ERROR')
			const storeOk = stored !== 'ERROR'
			const storeText = !storeOk
				? 'quiz.json still holds answers'
				: stored === null
					? 'file deleted'
					: 'without answers'
			check.expect(
				'Reset with a confirmation: all back to "bereit", quiz.json without answers',
				/löschen und neu beginnen/.test(confirmation) && storeOk,
				`confirmation "${confirmation.slice(-70)}", ${storeText}`,
			)

			// --- 12. Tablet ----------------------------------------------------------------------------------------------
			console.log('12. Tablet')
			const tabCtx = await newBrowserContext(browser, st, anna, { viewport: TABLET, touch: true })
			const tabPage = await trackedPage(tabCtx, 'Anna (tablet)')
			await tabPage.goto(`${base}/`)
			await waitForBoard(tabPage)
			await goTo(tabPage, 0)
			await press(tPage, 'starten')
			await waitForPhase(tPage, 'frage')
			await tabPage.waitForSelector('[data-quiz-zur-folie]', { timeout: 8000 })
			const sizes = async (p: Page, sel: string) =>
				p.locator(sel).evaluateAll((els) =>
					els.map((e) => {
						const r = e.getBoundingClientRect()
						return { w: Math.round(r.width), h: Math.round(r.height) }
					}),
				)
			const noticeBox = await sizes(tabPage, '[data-quiz-zur-folie]')
			await shot(tabPage, 'tablet-1-hinweis')
			await tabPage.locator('[data-quiz-zur-folie]').tap()
			await tabPage.waitForFunction(
				(i) => (window as unknown as DevWindow).__board!.index === i,
				quizIndex,
				{ timeout: 8000 },
			)
			await tabPage.waitForSelector(`[data-frame-id="${FRAME}"][data-ready="1"]`, {
				timeout: 15000,
			})
			await waitForPhase(tabPage, 'frage')
			await sleep(400)
			const buttonBoxes = await sizes(tabPage, `${cardSel} button[data-quiz-antwort]`)
			const small = [...noticeBox, ...buttonBoxes].filter((b) => b.w < 44 || b.h < 44)
			check.expect(
				'Tablet: "Zur Folie" and all answer buttons at least 44 x 44 px',
				noticeBox.length === 1 && buttonBoxes.length === 4 && small.length === 0,
				`notice ${noticeBox.map((b) => `${b.w}x${b.h}`)}, answers ${buttonBoxes.map((b) => `${b.w}x${b.h}`).join(' ')}`,
			)
			await tabPage.locator(`${cardSel} button[data-quiz-antwort="3"]`).tap()
			const tapped = await tabPage
				.waitForSelector(`${cardSel} button[data-quiz-antwort="3"][aria-checked="true"]`, {
					timeout: 8000,
				})
				.then(() => true)
				.catch(() => false)
			await tabPage
				.waitForSelector(`${cardSel} [data-quiz-status="gesendet"]`, { timeout: 8000 })
				.catch(() => undefined)
			check.expect('Tablet: tapping picks the answer', tapped, tapped ? 'D picked' : 'not picked')
			await shot(tabPage, 'tablet-2-frage')

			// Swiping with a finger on the card (not on a button) moves the board
			const camBefore = await camera(tabPage)
			const questionBox = (await tabPage.locator(`${cardSel} .quiz-frage`).boundingBox())!
			const cdp = await tabCtx.newCDPSession(tabPage)
			const x0 = questionBox.x + questionBox.width / 2
			const y0 = questionBox.y + questionBox.height / 2
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [{ x: x0, y: y0 }],
			})
			for (let i = 1; i <= 10; i++) {
				await cdp.send('Input.dispatchTouchEvent', {
					type: 'touchMove',
					touchPoints: [{ x: x0 - i * 12, y: y0 - i * 4 }],
				})
				await sleep(16)
			}
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
			await sleep(300)
			const camAfter = await camera(tabPage)
			const moved = Math.abs(camAfter.x - camBefore.x) > 1 || Math.abs(camAfter.y - camBefore.y) > 1
			const still = await tabPage
				.locator(`${cardSel} button[data-quiz-antwort="3"][aria-checked="true"]`)
				.count()
			check.expect(
				'Tablet: swiping on the card moves the board without picking anything',
				moved && still === 1,
				`camera ${camBefore.x.toFixed(0)},${camBefore.y.toFixed(0)} -> ${camAfter.x.toFixed(0)},${camAfter.y.toFixed(0)}`,
			)

			// The note tool places nothing on the card (Anna at the computer)
			const notesBefore = await noteCount(aPage)
			await aPage.keyboard.press('n')
			const fb = (await aPage.locator(`${cardSel} .quiz-frage`).boundingBox())!
			await aPage.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2)
			await sleep(600)
			await aPage.keyboard.press('Escape')
			const notesAfter = await noteCount(aPage)
			check.expect(
				'Note tool: a click on the card places no note',
				notesBefore === notesAfter,
				`notes ${notesBefore} -> ${notesAfter}`,
			)

			// The wheel over the card still moves the board (Ctrl + wheel zooms)
			const camW0 = await camera(aPage)
			await aPage.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2)
			await aPage.keyboard.down('Control')
			await aPage.mouse.wheel(0, -300)
			await aPage.keyboard.up('Control')
			await sleep(400)
			const camW1 = await camera(aPage)
			check.expect(
				'The wheel over the card still moves the board',
				Math.abs(camW1.z - camW0.z) > 1e-6,
				`zoom ${camW0.z.toFixed(4)} -> ${camW1.z.toFixed(4)}`,
			)

			// --- 13. Print view -----------------------------------------------------------------------------------------------
			console.log('13. Print view')
			const print = await trackedPage(tCtx, 'Print')
			await print.goto(printUrl(st, board, 'features'))
			await print.waitForSelector('[data-testid="druck-status"][data-state="ready"]', {
				state: 'attached',
				timeout: 90000,
			})
			const cardsInPrint = await print.locator('[data-board-quiz]').count()
			const pages = await print.locator('[data-testid="druck-status"]').textContent()
			check.expect(
				'Print view gets ready, without a quiz card',
				cardsInPrint === 0,
				`${cardsInPrint} cards, status "${(pages ?? '').trim()}"`,
			)
			await print.close()

			// --- 15. Try-out in the template -----------------------------------------------------------------------------
			console.log('15. The trainer plays along in the template, a new course board starts fresh')
			const v = await open(trainer, { template: COURSE, who: 'Trainer (template)' })
			const vPage = v.page
			await toQuizSlide(vPage)
			await waitForPhase(vPage, 'bereit')
			const tryNote = `${cardSel} .quiz-dev`
			check.expect(
				'Template: card "bereit" carries the try-out line',
				/Probelauf in der Vorlage\. Kurs-Boards starten ohne diese Antworten\./.test(
					(await vPage.locator(tryNote).textContent()) ?? '',
				),
				'line there',
			)
			await press(vPage, 'starten')
			await waitForPhase(vPage, 'frage')
			await pick(vPage, 2)
			// in the try-out only the number of answers: no "von n", because nobody has to play along in the template
			const vCounter = await waitFor(
				'counter "1 hat geantwortet"',
				() => counter(vPage),
				(z) => z?.text === '1 hat geantwortet',
			)
			const vClipped = await clipped(vPage)
			check.expect(
				'Template: trainer picks C, counter "1 hat geantwortet" without "von n", control buttons there, nothing cut off',
				(await action(vPage, 'aufloesen').count()) === 1 && vClipped <= 0,
				`"${vCounter?.text}", clipped ${vClipped}`,
			)
			await shot(vPage, 'vorlage-1-frage')
			await press(vPage, 'aufloesen')
			await waitForPhase(vPage, 'aufgeloest')
			const vDistribution = await waitFor(
				'distribution in the template',
				() =>
					vPage.evaluate(
						(sel) =>
							Array.from(document.querySelectorAll(`${sel} [data-quiz-balken]`)).map((b) =>
								Number((b as HTMLElement).dataset.anzahl),
							),
						cardSel,
					),
				(d) => d.length === 4 && d.some((n) => n === 1),
			)
			const vOwn = await vPage
				.locator(`${cardSel} [data-eigene], ${cardSel} [data-richtig]`)
				.count()
			check.expect(
				'Template: after resolving distribution 0/0/1/0 and own answer marked',
				vDistribution.join(',') === '0,0,1,0' && vOwn >= 1,
				`distribution ${vDistribution.join(',')}, marked ${vOwn}`,
			)
			await shot(vPage, 'vorlage-2-aufgeloest')
			check.expect(
				'Template: also resolved the try-out line stays, nothing cut off',
				((await vPage.locator(tryNote).textContent()) ?? '').includes('Probelauf') &&
					(await clipped(vPage)) <= 0,
				`clipped ${await clipped(vPage)}`,
			)

			// Create a course board from the template while question 1 is resolved there
			const board2 = await createCourseBoard(st, trainer, { course: COURSE, group: '7' })
			check.pass(
				'Course board created from the template (template with a resolved question)',
				board2.id,
			)
			const k = await open(trainer, { board: board2.id, who: 'Trainer (course board 2)' })
			const kPage = k.page
			await toQuizSlide(kPage)
			await waitForPhase(kPage, 'bereit')
			const kLocked = await kPage.locator(`${cardSel} button[data-quiz-antwort]`).count()
			const kState = await kPage.evaluate(
				(key) => ({
					control: (window as unknown as DevWindow).__board!.kurs!.getQuiz(key),
					state: (window as unknown as DevWindow).__board!.kurs!.getQuizStand(key),
				}),
				KEY,
			)
			check.expect(
				'Course board: quiz not started, without totals, without the try-out line',
				kState.control === null &&
					(kState.state === null || kState.state.antworten === 0) &&
					kLocked === 0 &&
					(await kPage.locator(tryNote).count()) === 0,
				JSON.stringify(kState),
			)
			await press(kPage, 'starten')
			await waitForPhase(kPage, 'frage')
			const kButtons = await kPage
				.locator(`${cardSel} button[data-quiz-antwort]:not([disabled])`)
				.count()
			await kPage.locator(`${cardSel} button[data-quiz-antwort]`).first().click({ force: true })
			await sleep(500)
			const kCounter = await counter(kPage)
			check.expect(
				'Course board: the trainer controls but does not answer (answers locked, counter 0)',
				kButtons === 0 && (kCounter?.answers ?? 0) === 0,
				`clickable ${kButtons}, counter ${JSON.stringify(kCounter)}`,
			)
			const kQuizJson = quizJsonPath(st, board2.id)
			const leftover = kQuizJson
				? Object.values(JSON.parse(readFileSync(kQuizJson, 'utf8')).quizze ?? {}).flatMap((q) =>
						Object.keys((q as { personen: object }).personen),
					)
				: []
			check.expect(
				'Course board: no answers from the template in quiz.json',
				leftover.length === 0,
				`${leftover.length} people, file ${kQuizJson ? 'there' : 'not written yet'}`,
			)

			// --- 16. Local preview (?dev=1, no login, no sync) --------------------------------------------------------------
			console.log('16. Local preview in dev mode')
			const devCtx = await newBrowserContext(browser, st, null, { viewport: LARGE })
			const dPage = await trackedPage(devCtx, 'Dev')
			await dPage.goto(`${base}/?dev=1&modul=${COURSE}`)
			await dPage.waitForFunction(
				() => (window as unknown as DevWindow).__board?.ready === true,
				undefined,
				{ timeout: 20000 },
			)
			await toQuizSlide(dPage)
			await waitForPhase(dPage, 'bereit')
			await press(dPage, 'starten')
			await waitForPhase(dPage, 'frage')
			await pick(dPage, 1)
			const dNote = (await dPage.locator(tryNote).textContent()) ?? ''
			check.expect(
				'Dev: the answer is sent and confirmed, line "Lokale Vorschau", counter "1 hat geantwortet"',
				dNote === 'Lokale Vorschau. Antworten bleiben nur in diesem Browser-Tab.' &&
					(await counter(dPage))?.text === '1 hat geantwortet',
				dNote,
			)
			check.expect(
				'Dev: nothing cut off',
				(await clipped(dPage)) <= 0,
				`clipped ${await clipped(dPage)}`,
			)
			await shot(dPage, 'dev-1-frage')
			await press(dPage, 'aufloesen')
			await waitForPhase(dPage, 'aufgeloest')
			const dDistribution = await dPage.evaluate(
				(sel) =>
					Array.from(document.querySelectorAll(`${sel} [data-quiz-balken]`)).map((b) =>
						Number((b as HTMLElement).dataset.anzahl),
					),
				cardSel,
			)
			check.expect(
				'Dev: resolved, distribution with one answer',
				dDistribution.join(',') === '0,1,0,0',
				dDistribution.join(','),
			)
			await press(dPage, 'weiter')
			await waitForPhase(dPage, 'frage')
			await press(dPage, 'zuruecksetzen')
			await press(dPage, 'bestaetigen')
			await waitForPhase(dPage, 'bereit')
			await devCtx.close()
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Run', e instanceof Error ? e.message : String(e))
	} finally {
		if (stack) await stopStack(stack)
	}

	// --- 14. Browser errors ------------------------------------------------------------------------------------------------
	console.log('14. Browser errors')
	// While the sync server restarts, connections break: those errors are expected
	const expectedAtRestart = /WebSocket|ERR_CONNECTION|Failed to load resource|ECONNREFUSED/i
	const errors = [
		...opened.flatMap((o) =>
			o.errors.filter((text, i) => {
				const inWindow = restartWindows.some(
					(w) => w.errors === o.errors && i >= w.from && i < w.to,
				)
				return !(inWindow && expectedAtRestart.test(text))
			}),
		),
		...extraErrors,
	]
	check.expect(
		'No page and console errors except the expected ones',
		errors.length === 0,
		errors.length ? errors.slice(0, 10).join('\n') : 'none',
	)
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
