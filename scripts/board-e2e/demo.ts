/**
 * Browser end-to-end test of the Boardwalk demo board (module `demo`, source in content-quellen/demo/).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/demo.ts [--port 5697] [--sync-port 3297] [--auth-dir <path>] [--headed]
 *
 * Servers as in quiz.ts: if a sync server already runs on --sync-port it is used (then --auth-dir must be its
 * AUTH_DATA_DIR); otherwise the script starts its own, with a temporary folder as working directory (board data and
 * quiz.json go there), and Vite on --port (--strictPort, never 5173). It stops only the processes it started.
 *
 * Checks, with a fresh trainer (room E2E-DEMO-<time>, module demo) and a guest:
 *   1. Trainer opens the demo template (?vorlage=demo): header "Boardwalk demo", all slides of the manifest, the slide
 *      list has the rows "Tour" and "Build with your agent"; a slide renders as HTML with Atkinson Hyperlegible Next loaded
 *   2. Trainer creates a course board from the template, a guest joins through the group link: both see all slides
 *   3. Slide 5: the copy button copies the prompt, the download card below the slide delivers the CSV file
 *   4. Slide 7: the trainer starts the quiz, the guest answers question 1, the trainer sees "1 of 1" and resolves, the
 *      guest sees the correct answer; then the trainer resets the quiz
 *   5. Slide 8 (guest): the interactive example starts with the module font, one round of the guess, "Done" ends it
 *   6. Slide 9 (guest): the play button of the video slide puts a player on it that loads the MP4
 *      Extra slide (guest): the Doom area starts and shows a rendered game frame; skipped with a message if the engine
 *      files are missing (they are not in Git, see content-quellen/demo/tour/09-doom/LICENSES.md), then the slide is not
 *      on the board
 *   7. Trainer guide (public in this course): the trainer sees the notes of a slide in each row, with the row name in
 *      the location line; a guest on the course board opens it too, loads it from the frozen slide set (not from the
 *      staff route), sees the note of the current slide and the line "for everyone"
 *   8. No page or console errors except expected ones
 * Screenshots go to reports/board-e2e/<time>-demo-*.png. Exit code 1 on failure.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type BrowserContext, type Frame, type Page } from 'playwright'
import sharp from 'sharp'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import type { BoardContentManifest, LeitfadenDatei } from '../../src/board/content/types'

type DevWindow = { __board?: BoardDevHandle }

interface Args {
	port: number
	syncPort: number
	authDir: string | undefined
	headed: boolean
}

function parseArgs(argv: string[]): Args {
	const args: Args = { port: 5697, syncPort: 3297, authDir: undefined, headed: false }
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--sync-port') args.syncPort = Number(argv[++i])
		else if (a === '--auth-dir') args.authDir = resolve(argv[++i])
		else if (a === '--headed') args.headed = true
		else throw new Error(`Unknown argument ${a}`)
	}
	return args
}

const ROOT = resolve(import.meta.dirname, '../..')
const OUT_DIR = join(ROOT, 'reports/board-e2e')
const SIZE = { width: 1440, height: 900 }
const MODULE = 'demo'
const BOARD_NAME = 'Boardwalk demo'
const ROWS = ['Tour', 'Build with your agent']
const QUIZ_KEY = 'frame:demo-07-quiz#1'
const DOOM_FILES = join(ROOT, 'public/board-content/demo/interaktiv/tour-09-doom-1')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function reachable(url: string): Promise<boolean> {
	try {
		const res = await fetch(url)
		return res.status < 500
	} catch {
		return false
	}
}

async function waitReachable(url: string, proc: ChildProcess, log: () => string) {
	for (let i = 0; i < 150; i++) {
		if (await reachable(url)) return
		if (proc.exitCode !== null) throw new Error(`Process ended:\n${log()}`)
		await sleep(200)
	}
	throw new Error(`${url} not reachable:\n${log()}`)
}

function start(cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd = ROOT) {
	const proc = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
	let log = ''
	proc.stdout?.on('data', (d) => (log += d))
	proc.stderr?.on('data', (d) => (log += d))
	return { proc, log: () => log.slice(-4000) }
}

async function stop(proc: ChildProcess | null) {
	if (!proc || proc.exitCode !== null) return
	proc.kill('SIGTERM')
	for (let i = 0; i < 80 && proc.exitCode === null; i++) await sleep(100)
	if (proc.exitCode === null) proc.kill('SIGKILL')
}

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

/** Go to a slide and wait until its HTML is shown. */
async function goTo(page: Page, index: number) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), index)
	await page.waitForFunction((i) => (window as unknown as DevWindow).__board!.index === i, index, {
		timeout: 5000,
	})
	const id = (await frameIds(page))[index]
	await page.waitForSelector(`[data-frame-id="${id}"][data-ready="1"]`, { timeout: 15000 })
	return id
}

const text = async (page: Page, selector: string) =>
	((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim()

/** Row names in the slide list (opens and closes the list). */
async function rowNames(page: Page): Promise<{ rows: string[]; options: number }> {
	await page.locator('[data-nav-title]').click()
	await page.waitForSelector('.board-nav-list')
	const rows = (await page.locator('.board-nav-group').allTextContents()).map((g) => g.trim())
	const options = await page.locator('.board-nav-list [role="option"]').count()
	await page.keyboard.press('Escape')
	await page
		.waitForSelector('.board-nav-list', { state: 'detached', timeout: 3000 })
		.catch(() => page.locator('[data-nav-title]').click())
	return { rows, options }
}

/** The iframe of a running interactive area as a Playwright frame. */
async function areaFrame(page: Page): Promise<Frame> {
	const handle = await page.waitForSelector('iframe.ia-rahmen', { timeout: 10000 })
	const frame = await handle.contentFrame()
	if (!frame) throw new Error('iframe of the interactive area has no frame')
	return frame
}

/** Share of pixels that are not near black in a PNG (the rendered picture of the engine). */
async function nonBlackShare(png: Buffer): Promise<number> {
	const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
	let lit = 0
	for (let i = 0; i < data.length; i += info.channels) {
		if (data[i] + data[i + 1] + data[i + 2] > 60) lit++
	}
	return lit / (data.length / info.channels)
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const base = `http://localhost:${args.port}`
	const stamp = Date.now()
	const room = `E2E-DEMO-${stamp}`
	let sync: ChildProcess | null = null
	let vite: ChildProcess | null = null
	let tempAuth: string | null = null
	let tempCwd: string | null = null
	const check = new Check()
	const errors: string[] = []
	const manifest = JSON.parse(
		readFileSync(join(ROOT, `public/board-content/${MODULE}/manifest.json`), 'utf8'),
	) as BoardContentManifest
	const guide = JSON.parse(
		readFileSync(join(ROOT, `public/board-content/${MODULE}/leitfaden-oeffentlich.json`), 'utf8'),
	) as LeitfadenDatei
	const indexOf = (folder: string) => {
		const i = manifest.frames.findIndex((f) => f.folie === folder)
		if (i < 0) throw new Error(`Slide ${folder} is missing in the demo manifest`)
		return i
	}

	try {
		// --- Servers ---------------------------------------------------------------------
		const syncRunning = await reachable(`http://localhost:${args.syncPort}/auth/status`)
		if (syncRunning && !args.authDir) {
			throw new Error(
				`A sync server already runs on port ${args.syncPort}: pass --auth-dir <its AUTH_DATA_DIR> or choose another --sync-port`,
			)
		}
		const authDir = args.authDir ?? (tempAuth = mkdtempSync(join(tmpdir(), 'board-e2e-demo-auth-')))
		mkdirSync(authDir, { recursive: true })
		process.env.AUTH_DATA_DIR = authDir
		if (!syncRunning) {
			tempCwd = mkdtempSync(join(tmpdir(), 'board-e2e-demo-cwd-'))
			const s = start(
				join(ROOT, 'node_modules/.bin/tsx'),
				[join(ROOT, 'server/sync.ts')],
				{
					...process.env,
					SYNC_PORT: String(args.syncPort),
					AUTH_DATA_DIR: authDir,
					TSX_TSCONFIG_PATH: join(ROOT, 'tsconfig.json'),
				},
				tempCwd,
			)
			sync = s.proc
			await waitReachable(`http://localhost:${args.syncPort}/auth/status`, s.proc, s.log)
		}
		if (!(await reachable(`${base}/`))) {
			const v = start(
				join(ROOT, 'node_modules/.bin/vite'),
				['--port', String(args.port), '--strictPort', '--bypass-lock'],
				{ ...process.env, SYNC_PORT: String(args.syncPort) },
			)
			vite = v.proc
			await waitReachable(`${base}/`, v.proc, v.log)
		}
		console.log(`PIDs: sync ${sync?.pid ?? 'external'}, vite ${vite?.pid ?? 'external'}`)

		// server/auth.ts reads AUTH_DATA_DIR when it loads, so import it only now.
		const auth = await import('../../server/auth.js')
		const trainer = auth.createUser(
			`trainer-${stamp}@e2e.local`,
			'Tina Trainer',
			'trainer',
			room,
			MODULE,
		)
		const token = auth.createSessionToken(trainer.user.email, trainer.user.role, trainer.user.name)
		console.log(`Room ${room} (${MODULE}), board ${base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const contextFor = async (sessionToken: string | null) => {
				const context: BrowserContext = await browser.newContext({
					viewport: SIZE,
					deviceScaleFactor: 1,
				})
				await context.addInitScript('globalThis.__name = (f) => f')
				await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
				if (sessionToken)
					await context.addCookies([
						{
							name: 'session',
							value: encodeURIComponent(sessionToken),
							url: base,
							// as the server sets it (auth-routes.ts): page scripts cannot read it
							httpOnly: true,
							sameSite: 'Lax',
						},
					])
				return context
			}
			const newPage = async (context: BrowserContext, who: string) => {
				const page = await context.newPage()
				page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`))
				page.on('console', (m) => {
					if (m.type() === 'error') errors.push(`${who}: ${m.text()}`)
				})
				return page
			}
			const shot = async (page: Page, name: string) => {
				await sleep(300)
				const path = join(OUT_DIR, `${iso}-demo-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}

			// --- 1. Template ---------------------------------------------------------------------
			console.log('1. Trainer opens the demo template')
			const tPage = await newPage(await contextFor(token), 'Trainer')
			await tPage.goto(`${base}/?vorlage=${MODULE}`)
			await waitForBoard(tPage)
			const tIds = await frameIds(tPage)
			const tRows = await rowNames(tPage)
			check.expect(
				`Template: header "${BOARD_NAME}", ${manifest.frames.length} slides, rows ${ROWS.join(' and ')}`,
				(await text(tPage, '.board-header-title')) === BOARD_NAME &&
					tIds.length === manifest.frames.length &&
					tIds.every((id, i) => id === manifest.frames[i].id) &&
					tRows.rows.join('|') === ROWS.join('|') &&
					tRows.options === manifest.frames.length,
				`"${await text(tPage, '.board-header-title')}", ${tIds.length} slides, rows ${tRows.rows.join('|')}, ${tRows.options} entries`,
			)
			await goTo(tPage, 0)
			const font = await tPage.evaluate(async () => {
				await document.fonts.ready
				return [...document.fonts].some(
					(f) =>
						f.family.replace(/["']/g, '') === 'Atkinson Hyperlegible Next' && f.status === 'loaded',
				)
			})
			const cover = await tPage.evaluate(() => {
				const host = document.querySelector(
					'[data-frame-id="frame:demo-01-cover"] .board-slide-html',
				)
				const claim = host?.shadowRoot?.querySelector('.cover__claim')
				return claim ? getComputedStyle(claim).fontFamily : ''
			})
			check.expect(
				'Cover renders as HTML in the module font Atkinson Hyperlegible Next (loaded by the page)',
				font && cover.startsWith('"Atkinson Hyperlegible Next"'),
				`loaded ${font}, font-family ${cover}`,
			)
			await shot(tPage, '1-template-cover')

			// --- 2. Course board and guest ---------------------------------------------------------
			console.log('2. Course board from the template, guest through the group link')
			const created = await tPage.evaluate(async (modul) => {
				const res = await fetch('/board/kurs-boards', {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						modul,
						datum: new Date().toISOString().slice(0, 10),
						trainer: 'Tina',
						gruppe: '1',
					}),
				})
				return { status: res.status, body: (await res.json()) as Record<string, unknown> }
			}, MODULE)
			const board = created.body.board as { id: string; name: string } | undefined
			const link = created.body.link as { token: string } | undefined
			if (created.status !== 201 || !board || !link) {
				throw new Error(
					`Creating the course board failed: ${created.status} ${JSON.stringify(created.body)}`,
				)
			}
			check.pass('Course board created from the demo template', board.name)
			await tPage.goto(`${base}/?board=${encodeURIComponent(board.id)}`)
			await waitForBoard(tPage)

			const gPage = await newPage(await contextFor(null), 'Guest')
			await gPage.goto(`${base}/g/${link.token}`)
			await gPage.waitForSelector('#gruppe-name')
			await gPage.locator('#gruppe-name').fill('Gina Guest')
			await gPage.getByRole('button', { name: 'Join' }).click()
			await gPage.waitForURL(`${base}/`)
			await waitForBoard(gPage)
			for (const [who, page] of [
				['Trainer', tPage],
				['Guest', gPage],
			] as const) {
				const ids = await frameIds(page)
				const { rows, options } = await rowNames(page)
				check.expect(
					`${who} in the course board: all ${manifest.frames.length} slides in both rows`,
					ids.length === manifest.frames.length &&
						ids.every((id, i) => id === manifest.frames[i].id) &&
						rows.join('|') === ROWS.join('|') &&
						options === manifest.frames.length,
					`${ids.length} slides, rows ${rows.join('|')}, ${options} entries`,
				)
			}

			// --- 3. Copy and download ----------------------------------------------------------------
			console.log('3. Slide 5: copy button and download')
			const copyIndex = indexOf('tour/05-copy-and-download')
			const copyFrame = manifest.frames[copyIndex]
			const copyId = await goTo(gPage, copyIndex)
			// The download comes first in the head, so the prompt on the slide has the next number
			const prompt = copyFrame.kopiertexte.find((d) => d.anker !== undefined)!
			const expectedPrompt = readFileSync(join(ROOT, 'public', prompt.url), 'utf8')
			const symbol = gPage.locator(
				`[data-frame-id="${copyId}"] button.kt-knopf[data-kopier-symbol="${prompt.anker}"]`,
			)
			await symbol.click()
			await waitFor(
				'copy button shows "copied"',
				() => symbol.getAttribute('data-state'),
				(s) => s === 'ok',
			)
			await gPage.bringToFront()
			const clipboard = await gPage.evaluate(() => navigator.clipboard.readText())
			check.expect(
				'Copy button copies the prompt of slide 5',
				clipboard.trimEnd() === expectedPrompt.trimEnd() &&
					clipboard.startsWith('You help me run a workshop.'),
				`${clipboard.length} characters`,
			)
			const file = copyFrame.kopiertexte.find((d) => d.art === 'datei')!
			const [download] = await Promise.all([
				gPage.waitForEvent('download', { timeout: 10000 }),
				gPage.locator(`a.board-doc-datei[download="${file.dateiname}"]`).click(),
			])
			const downloaded = readFileSync((await download.path())!, 'utf8')
			const source = readFileSync(
				join(ROOT, 'content-quellen/demo/tour/05-copy-and-download', file.dateiname!),
				'utf8',
			)
			check.expect(
				'Download card below slide 5 delivers the CSV file unchanged',
				download.suggestedFilename() === 'workshop-plan.csv' && downloaded === source,
				`${download.suggestedFilename()}, ${downloaded.length} bytes`,
			)
			await shot(gPage, '3-copy-and-download')

			// --- 4. Quiz -------------------------------------------------------------------------------
			console.log('4. Slide 7: quiz with a guest answering')
			const card = `[data-board-quiz="${QUIZ_KEY}"]`
			const quizIndex = indexOf('tour/07-quiz')
			await goTo(tPage, quizIndex)
			await goTo(gPage, quizIndex)
			await tPage.waitForSelector(`${card}[data-phase="bereit"]`, { timeout: 15000 })
			await gPage.waitForSelector(`${card}[data-phase="bereit"]`, { timeout: 15000 })
			const click = async (page: Page, action: string) => {
				await page.waitForSelector(`${card} button[data-quiz-aktion="${action}"]:not([disabled])`, {
					timeout: 8000,
				})
				await page.locator(`${card} button[data-quiz-aktion="${action}"]`).click()
			}
			await click(tPage, 'starten')
			await gPage.waitForSelector(`${card}[data-phase="frage"]`, { timeout: 12000 })
			await gPage.locator(`${card} button[data-quiz-antwort="2"]`).click()
			await gPage.waitForSelector(`${card} button[data-quiz-antwort="2"][aria-checked="true"]`, {
				timeout: 8000,
			})
			const counter = await waitFor(
				'counter 1 of 1',
				() =>
					tPage.evaluate((sel) => {
						const z = document.querySelector<HTMLElement>(`${sel} [data-quiz-zaehler]`)
						return z ? { a: z.dataset.antworten, g: z.dataset.gesamt } : null
					}, card),
				(z) => z?.a === '1' && z?.g === '1',
				12000,
			)
			check.expect(
				'Quiz: the guest answers question 1, the trainer sees "1 of 1"',
				!!counter,
				JSON.stringify(counter),
			)
			await shot(tPage, '4-quiz-trainer')
			await shot(gPage, '4-quiz-guest')
			await click(tPage, 'aufloesen')
			await gPage.waitForSelector(`${card}[data-phase="aufgeloest"]`, { timeout: 12000 })
			const right = await gPage.locator(`${card} [data-richtig]`).count()
			check.expect(
				'Quiz: after resolving, the guest sees the correct answer',
				right > 0,
				`${right} marked`,
			)
			await shot(gPage, '4-quiz-resolved')
			await click(tPage, 'zuruecksetzen')
			await click(tPage, 'bestaetigen')
			await tPage.waitForSelector(`${card}[data-phase="bereit"]`, { timeout: 12000 })

			// --- 5. Interactive example ------------------------------------------------------------------
			console.log('5. Slide 8: interactive example (guest)')
			const guessId = await goTo(gPage, indexOf('tour/08-interactive'))
			await gPage.locator(`[data-frame-id="${guessId}"] [data-interaktiv-start]`).click()
			const guess = await areaFrame(gPage)
			await guess.waitForSelector('#go', { timeout: 10000 })
			const guessFont = await guess.evaluate(async () => {
				await document.fonts.ready
				return document.fonts.check('20px "Atkinson Hyperlegible Next"')
			})
			await guess.locator('#go').click()
			await sleep(700)
			await guess.locator('#go').click()
			const verdict = ((await guess.locator('#verdict').textContent()) ?? '').trim()
			const tries = await guess.locator('#tries li').count()
			await shot(gPage, '5-interactive-running')
			check.expect(
				'Interactive example starts in the module font, one round gives a verdict',
				guessFont && /too early|too late|Exactly/.test(verdict) && tries === 1,
				`font ${guessFont}, "${verdict}", ${tries} try`,
			)
			await gPage.locator(`[data-frame-id="${guessId}"] .ia-fertig`).click()
			const ended = await gPage
				.waitForSelector('iframe.ia-rahmen', { state: 'detached', timeout: 5000 })
				.then(() => true)
				.catch(() => false)
			check.expect(
				'"Done" ends the interactive example',
				ended,
				ended ? 'iframe removed' : 'iframe still there',
			)

			// --- 6. Video --------------------------------------------------------------------------------
			console.log('6. Slide 9: video (guest)')
			const videoId = await goTo(gPage, indexOf('tour/09-video'))
			const videoArea = `[data-frame-id="${videoId}"] .board-slide-video`
			await gPage.locator(`${videoArea} .board-slide-video-start`).click()
			const readyState = await waitFor(
				'video loads',
				() => gPage.locator(`${videoArea} video`).evaluate((v: HTMLVideoElement) => v.readyState),
				(s) => s >= 2,
			)
			check.expect('Video slide: the play button starts the MP4', readyState >= 2, `${readyState}`)
			await shot(gPage, '6-video')
			await gPage.locator(`${videoArea} .board-slide-video-close`).click()

			// --- Doom (only where the engine files were built) --------------------------------------------
			console.log('Extra slide: Doom (guest)')
			const hasDoom = manifest.frames.some((f) => f.folie === 'tour/09-doom')
			if (!hasDoom || !existsSync(join(DOOM_FILES, 'doom.wasm'))) {
				check.pass(
					'Doom skipped: engine files are missing',
					`${DOOM_FILES} does not exist; build them with content-quellen/demo/tools/doom/build.sh and import again`,
				)
			} else {
				const doomId = await goTo(gPage, indexOf('tour/09-doom'))
				await gPage.locator(`[data-frame-id="${doomId}"] [data-interaktiv-start]`).click()
				const doom = await areaFrame(gPage)
				await doom.waitForFunction(
					() => document.getElementById('state')?.hidden === true,
					undefined,
					{
						timeout: 90000,
					},
				)
				await sleep(4000)
				const box = (await gPage.locator('iframe.ia-rahmen').boundingBox())!
				const picture = await gPage.screenshot({
					clip: {
						x: box.x,
						y: box.y + box.height * 0.15,
						width: box.width,
						height: box.height * 0.8,
					},
				})
				const share = await nonBlackShare(picture)
				await shot(gPage, '6-doom-running')
				check.expect(
					'Doom starts and shows a rendered game frame',
					share > 0.2,
					`${(share * 100).toFixed(0)} % lit pixels`,
				)
				await gPage.locator(`[data-frame-id="${doomId}"] .ia-fertig`).click()
				await gPage.waitForSelector('iframe.ia-rahmen', { state: 'detached', timeout: 5000 })
			}

			// --- 7. Trainer guide -------------------------------------------------------------------------
			console.log('7. Trainer guide')
			await tPage.locator('[data-leitfaden]').click()
			for (const [folder, row] of [
				['tour/02-slide-and-canvas', 'Tour'],
				['create/13-ask-for-these', 'Build with your agent'],
			] as const) {
				const index = indexOf(folder)
				const id = await goTo(tPage, index)
				const entry = guide.folien.find((f) => f.frameId === id)
				if (!entry) throw new Error(`No guide entry for ${folder}`)
				await tPage.waitForFunction(
					(t) => document.querySelector('[data-leitfaden-titel]')?.textContent === t,
					entry.titel,
					{ timeout: 8000 },
				)
				const where = await text(tPage, '.lf-ort')
				const body = await text(tPage, '[data-leitfaden-text]')
				const firstItem = (entry.html.match(/<li>(.*?)<\/li>/)?.[1] ?? '').replace(/<[^>]+>/g, '')
				check.expect(
					`Trainer guide shows the notes of "${entry.titel}" with the row "${row}"`,
					where === `Trainer guide · ${row} · Slide ${entry.nr}` &&
						body.includes(firstItem) &&
						firstItem.length > 0,
					`"${where}", "${firstItem.slice(0, 50)}"`,
				)
				await shot(tPage, `7-guide-${index + 1}`)
			}
			await tPage.locator('[data-leitfaden]').click()

			// The guest opens the guide too: the file comes from the frozen slide set of the course board
			const guideRequests: string[] = []
			gPage.on('request', (r) => {
				if (/leitfaden/.test(r.url())) guideRequests.push(new URL(r.url()).pathname)
			})
			await goTo(gPage, indexOf('tour/03-tools'))
			check.expect(
				'Guest sees the guide button',
				(await gPage.locator('[data-leitfaden]').count()) === 1,
			)
			await gPage.locator('[data-leitfaden]').click()
			for (const folder of ['tour/03-tools', 'tour/09-video']) {
				const id = await goTo(gPage, indexOf(folder))
				const entry = guide.folien.find((f) => f.frameId === id)
				if (!entry) throw new Error(`No guide entry for ${folder}`)
				await gPage.waitForFunction(
					(t) => document.querySelector('[data-leitfaden-titel]')?.textContent === t,
					entry.titel,
					{ timeout: 8000 },
				)
				const body = await text(gPage, '[data-leitfaden-text]')
				const firstItem = (entry.html.match(/<li>(.*?)<\/li>/)?.[1] ?? '').replace(/<[^>]+>/g, '')
				const line = await text(gPage, '[data-leitfaden-fuer-alle]')
				check.expect(
					`Guest sees the note of "${entry.titel}" in the guide and the line for everyone`,
					firstItem.length > 0 &&
						body.includes(firstItem) &&
						line.startsWith('In this course, everyone can see the trainer guide.'),
					`"${firstItem.slice(0, 50)}"`,
				)
				await shot(gPage, `7-guide-guest-${indexOf(folder) + 1}`)
			}
			check.expect(
				'The guide file is the one of the frozen slide set, not the staff route',
				guideRequests.length > 0 &&
					guideRequests.every((p) =>
						/^\/board\/inhalt\/demo@[0-9a-f]{12}\/leitfaden-oeffentlich\.json$/.test(p),
					),
				guideRequests.join(', '),
			)
			await gPage.locator('[data-leitfaden]').click()

			// The panels on a phone (upright and sideways) and in low windows: nothing lies on top of anything else
			for (const viewport of [
				{ width: 390, height: 844 },
				{ width: 844, height: 390 },
				{ width: 960, height: 540 },
				{ width: 1280, height: 620 },
			]) {
				await tPage.setViewportSize(viewport)
				await sleep(600)
				const over = await tPage.evaluate(() => {
					const panels = [
						...document.querySelectorAll(
							'.board-header, .board-topright, .board-tools, .board-nav, .board-zoom',
						),
					].map((e) => ({ name: e.className.split(' ')[0], box: e.getBoundingClientRect() }))
					return panels.flatMap((a, i) => [
						...(a.box.left < 0 ||
						a.box.top < 0 ||
						a.box.right > innerWidth ||
						a.box.bottom > innerHeight
							? [`${a.name} leaves the window`]
							: []),
						...panels
							.slice(i + 1)
							.filter(
								(b) =>
									a.box.left < b.box.right &&
									b.box.left < a.box.right &&
									a.box.top < b.box.bottom &&
									b.box.top < a.box.bottom,
							)
							.map((b) => `${a.name} and ${b.name}`),
					])
				})
				check.expect(
					`Small window, ${viewport.width} × ${viewport.height}: the panels stand next to each other`,
					over.length === 0,
					over.join(', ') || 'free',
				)
				await shot(tPage, `8-small-${viewport.width}`)
			}
			await tPage.setViewportSize({ width: 1440, height: 900 })
			await sleep(400)

			// Whole board, zoomed out
			await tPage.evaluate(() => (window as unknown as DevWindow).__board!.showAll(false))
			await sleep(1500)
			await shot(tPage, '8-overview')
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Run', e instanceof Error ? e.message : String(e))
	} finally {
		await stop(vite)
		await stop(sync)
		if (tempCwd) rmSync(tempCwd, { recursive: true, force: true })
		if (tempAuth) rmSync(tempAuth, { recursive: true, force: true })
	}

	console.log('8. Errors in the browser')
	check.expect(
		'No page or console errors',
		errors.length === 0,
		errors.length ? errors.slice(0, 10).join('\n') : 'none',
	)
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
