/**
 * Browser end-to-end test: a course is pushed to a running server (way 3) and used on the board.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/upload.ts [--port 5971] [--sync-port 3571] [--headed]
 *
 * Runs on the helper (scripts/board-e2e/lib/board.ts) with the engine's own content (`contentDir: null`: only the demo
 * course ships), so the pushed course is the only other one. The test course `sample` is pushed with the real command
 * (`scripts/push.ts`, key in BOARDWALK_API_KEY) under the new id `pushed`.
 *
 * Checks:
 *   1. A freelancer's settings have no section „Kurse“; the trainer's lists the shipped demo course
 *   2. Push without --activate: version printed, the course is listed, not current, no template yet
 *   3. „Aktivieren“ in the settings asks first (naming what changes), then the template opens with the slides
 *   4. A course board records the current version; a guest sees the slides, the quiz, a copy text file, the staff guide
 *   5. Push of a changed slide with --activate: the template shows the new slide, the existing course board the old one
 *   6. A guest does not get the staff guide; the version list shows both versions
 *   7. `--rollback`: the template shows the old slide again
 *   8. No page errors
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoard,
	startStack,
	stopStack,
	TEST_CONTENT_DIR,
	type OpenBoard,
	type Stack,
} from './lib/board'

const ROOT = resolve(import.meta.dirname, '../..')
const COURSE = 'pushed'
const MARKER = 'Second version marker'

function parseArgs(argv: string[]) {
	const args = { port: 5971, syncPort: 3571, headed: false }
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--sync-port') args.syncPort = Number(argv[++i])
		else if (a === '--headed') args.headed = true
		else throw new Error(`Unknown argument ${a}`)
	}
	return args
}

class Check {
	readonly results: { name: string; ok: boolean }[] = []
	expect(name: string, ok: boolean, detail = '') {
		this.results.push({ name, ok })
		console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` (${detail})` : ''}`)
	}
	get ok() {
		return this.results.every((r) => r.ok)
	}
}

async function openSettings(page: Page) {
	await page.locator('[data-board-menu]').click()
	await page.waitForSelector('.board-header-menu')
	await page.locator('[data-menu="settings"]').click()
	await page.waitForSelector('[data-settings]')
}

/** Text of the first slide as the page rendered it (the slide HTML lives in a shadow root); empty until it is there. */
const firstSlideText = (page: Page) =>
	page.evaluate(() => {
		const handle = (
			window as unknown as {
				__board: { frameIds: string[]; goTo(i: number, a: boolean): Promise<void> }
			}
		).__board
		void handle.goTo(0, false)
		const host = document.querySelector(`[data-frame-id="${handle.frameIds[0]}"] .board-slide-html`)
		return host?.shadowRoot?.textContent ?? ''
	})

/** Waits until the marker is in (or, for `present` false, the slide is there without it). */
async function waitMarker(page: Page, present: boolean): Promise<boolean> {
	for (let i = 0; i < 60; i++) {
		const text = await firstSlideText(page)
		if (present ? text.includes(MARKER) : text.length > 0 && !text.includes(MARKER)) return true
		await page.waitForTimeout(250)
	}
	return false
}

/** The push command as a user runs it; the key goes through the environment only. */
function runPush(stack: Stack, key: string, cwd: string, extra: string[] = []) {
	const run = spawnSync(
		join(ROOT, 'node_modules/.bin/tsx'),
		[
			join(ROOT, 'scripts/push.ts'),
			'--course',
			COURSE,
			'--server',
			stack.base, // through the Vite proxy, as a trainer's agent would reach a server
			'--dir',
			join('public', 'board-content', 'sample'),
			'--name',
			'Pushed course',
			...extra,
		],
		{ cwd, env: { ...process.env, BOARDWALK_API_KEY: key }, encoding: 'utf8' },
	)
	return { code: run.status ?? -1, out: run.stdout + run.stderr }
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const check = new Check()
	const work = mkdtempSync(join(tmpdir(), 'upload-e2e-'))
	// a working tree like a course repository, with the built test course in it
	cpSync(
		join(TEST_CONTENT_DIR, 'public/board-content/sample'),
		join(work, 'public/board-content/sample'),
		{
			recursive: true,
		},
	)
	mkdirSync(join(work, 'server/board-content/sample'), { recursive: true })
	cpSync(
		join(TEST_CONTENT_DIR, 'server/board-content/sample/leitfaden.json'),
		join(work, 'server/board-content/sample/leitfaden.json'),
	)
	const manifest = JSON.parse(
		readFileSync(join(work, 'public/board-content/sample/manifest.json'), 'utf8'),
	) as { frames: { id: string; titel: string; kopiertexte?: { url: string }[] }[] }
	const guide = JSON.parse(
		readFileSync(join(work, 'server/board-content/sample/leitfaden.json'), 'utf8'),
	) as { folien: { frameId: string; titel: string }[] }

	let stack: Stack | null = null
	const browser = await chromium.launch({ headless: !args.headed })
	const opened: OpenBoard[] = []
	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort, contentDir: null })
		const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
		const freelancer = await createStaff(stack, 'freelancer', 'Fred Freelancer')
		const keyRes = await fetch(`${stack.syncUrl}/api/v1/keys`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${trainer.token}` },
			body: JSON.stringify({ name: 'push', scopes: ['read', 'content:write'], days: 30 }),
		})
		const key = ((await keyRes.json()) as { key: string }).key

		console.log('1. The settings section')
		const f = await openBoard(browser, stack, freelancer, { template: 'demo' })
		opened.push(f)
		await openSettings(f.page)
		check.expect(
			'a freelancer sees no section „Kurse“',
			(await f.page.locator('[data-settings-courses]').count()) === 0,
		)
		const t = await openBoard(browser, stack, trainer, { template: 'demo' })
		opened.push(t)
		await openSettings(t.page)
		await t.page.waitForSelector('[data-settings-courses] [data-course="demo"]')
		check.expect(
			'the trainer sees the shipped course as „mitgeliefert“',
			(await t.page.locator('[data-course="demo"]').innerText()).includes('mitgeliefert'),
		)

		console.log('2. Push without --activate')
		const first = runPush(stack, key, work)
		check.expect('the push command exits with 0', first.code === 0, first.out.slice(-300))
		const stand1 = /Version: (\S+)/.exec(first.out)?.[1] ?? ''
		check.expect(
			'it prints the version and the preview address',
			/Preview: http\S+\/board\/inhalt\//.test(first.out),
			stand1,
		)
		check.expect('the key is never printed', !first.out.includes(key))
		check.expect('it says the version is not current', first.out.includes('Not current yet'))
		const list = (await (
			await fetch(`${stack.syncUrl}/api/v1/courses`, {
				headers: { Authorization: `Bearer ${key}` },
			})
		).json()) as { courses: { id: string; current: string | null; source: string }[] }
		const listed = list.courses.find((c) => c.id === COURSE)
		check.expect(
			'the course is listed as uploaded and not current',
			listed?.source === 'uploaded' && listed.current === null,
		)

		console.log('3. Activate in the settings')
		await t.page.reload()
		await t.page.waitForFunction(
			() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true,
		)
		await openSettings(t.page)
		const row = t.page.locator(`[data-course="${COURSE}"]`)
		await row.waitFor()
		check.expect(
			'„Pushed course“ is listed as hochgeladen, no version active',
			(await row.innerText()).includes('Noch keine Fassung aktiv'),
		)
		await row.getByRole('button', { name: 'Aktivieren' }).click()
		const confirm = await row.locator('[data-course-confirm]').innerText()
		check.expect(
			'the confirmation names what changes',
			confirm.includes('Vorlage') &&
				confirm.includes('neue Kurs-Boards') &&
				confirm.includes('Bestehende Kurs-Boards behalten'),
		)
		await row.getByRole('button', { name: 'Ja, umstellen' }).click()
		await row
			.locator('[data-course-current]')
			.getByText(/Aktuell: Fassung vom/)
			.waitFor()
		check.expect('the version is current', true)

		console.log('4. Template, course board, guest')
		const tpl = await openBoard(browser, stack, trainer, { template: COURSE })
		opened.push(tpl)
		const frames = await tpl.page.evaluate(
			() => (window as unknown as { __board: { frameIds: string[] } }).__board.frameIds.length,
		)
		check.expect(
			'the template shows all slides of the pushed course',
			frames === manifest.frames.length,
			`${frames} of ${manifest.frames.length}`,
		)
		const board = await createCourseBoard(stack, trainer, { course: COURSE })
		check.expect(
			'the course board records the current version',
			board.stand === stand1,
			board.stand,
		)
		const guest = await joinAsGuest(stack, board, 'Gina Guest')
		const g = await openBoard(browser, stack, guest)
		opened.push(g)
		const gFrames = await g.page.evaluate(
			() => (window as unknown as { __board: { frameIds: string[] } }).__board.frameIds.length,
		)
		check.expect('the guest sees the slides', gFrames === manifest.frames.length)
		const quizIndex = manifest.frames.findIndex((fr) => fr.id.endsWith('-08-quiz'))
		await g.page.evaluate(
			(i) =>
				(
					window as unknown as { __board: { goTo(i: number, a: boolean): Promise<void> } }
				).__board.goTo(i, false),
			quizIndex,
		)
		await g.page.waitForSelector('[data-board-quiz]', { timeout: 10000 })
		check.expect('the guest sees the quiz', true)
		const copyUrl = manifest.frames.flatMap((fr) => fr.kopiertexte ?? [])[0]?.url ?? ''
		const copy = await g.page.request.get(
			`${stack.base}${copyUrl.replace(`/board-content/sample/`, `/board/inhalt/${stand1}/`)}`,
		)
		check.expect(
			'a copy text file is served to the guest',
			copy.status() === 200,
			`status ${copy.status()}`,
		)
		const guestGuide = await g.page.request.get(`${stack.base}/board/leitfaden/${COURSE}`)
		check.expect(
			'the guest does not get the staff guide',
			guestGuide.status() === 403,
			`status ${guestGuide.status()}`,
		)
		await tpl.page.evaluate(() =>
			(
				window as unknown as { __board: { goTo(i: number, a: boolean): Promise<void> } }
			).__board.goTo(0, false),
		)
		await tpl.page.locator('[data-leitfaden]').click()
		await tpl.page.waitForFunction(
			(titel) => document.querySelector('[data-leitfaden-titel]')?.textContent === titel,
			guide.folien[0].titel,
			{ timeout: 10000 },
		)
		check.expect('the trainer sees the staff guide of the pushed course', true)

		console.log('5. A changed slide, activated')
		const slideFile = join(work, 'public/board-content/sample/slides/basics-01-welcome.html')
		writeFileSync(slideFile, `${readFileSync(slideFile, 'utf8')}<p>${MARKER}</p>`)
		const second = runPush(stack, key, work, ['--activate'])
		check.expect(
			'the second push exits with 0 and says it is current',
			second.code === 0 && second.out.includes('now current'),
			second.out.slice(-300),
		)
		check.expect('only the changed file was sent', /1 file\(s\) uploaded/.test(second.out))
		const stand2 = /Version: (\S+)/.exec(second.out)?.[1] ?? ''
		check.expect('a new version id', stand2 !== stand1 && stand2 !== '', stand2)
		await tpl.page.reload()
		await tpl.page.waitForFunction(
			() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true,
		)
		const seen = await waitMarker(tpl.page, true)
		check.expect('the template shows the new slide after a reload', seen)
		const old = await openBoard(browser, stack, trainer, { board: board.id })
		opened.push(old)
		check.expect('the existing course board keeps the old slide', await waitMarker(old.page, false))

		console.log('6. The version list')
		const s = await openBoard(browser, stack, trainer, { template: COURSE })
		opened.push(s)
		await openSettings(s.page)
		const versions = await s.page.locator(`[data-course="${COURSE}"] [data-version]`).count()
		check.expect('both versions are listed', versions === 2, `${versions}`)

		console.log('7. Rollback')
		const back = runPush(stack, key, work, ['--rollback'])
		check.expect('--rollback exits with 0', back.code === 0, back.out.slice(-200))
		await tpl.page.reload()
		await tpl.page.waitForFunction(
			() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true,
		)
		check.expect('the template shows the old slide again', await waitMarker(tpl.page, false))

		console.log('8. The print view prints the version the server names')
		// no `stand` in the address: an uploaded-only course has no files under /board-content/, so the view must take
		// the address the server announces (the current version) or it cannot print at all
		const print = await t.context.newPage()
		await print.goto(`${stack.base}/neu/druck/${board.id}/basics?modul=${COURSE}`)
		const printReady = await print
			.waitForSelector('[data-testid="druck-status"][data-state="ready"]', {
				state: 'attached',
				timeout: 60000,
			})
			.then(() => true)
			.catch(() => false)
		const printText = printReady
			? ''
			: await print
					.locator('[data-testid="druck-status"]')
					.innerText()
					.catch(() => 'no status')
		check.expect(
			"an uploaded-only course prints (the manifest comes from the server's address)",
			printReady,
			printText,
		)
		await print.close()

		console.log("9. Uploaded files cannot run in the board's origin")
		// an interactive page with a script that tries what the review did: call the API as the visitor
		const hostile = join(
			work,
			'public/board-content/sample/interaktiv/features-09-interactive-1.html',
		)
		const attack =
			"<script>window.__ran=true;document.title='RAN';fetch('/api/v1/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'from-upload',scopes:['read']})})</script>"
		writeFileSync(hostile, readFileSync(hostile, 'utf8').replace('</body>', `${attack}</body>`))
		const third = runPush(stack, key, work)
		check.expect(
			'a version with the script is accepted (scripts run sandboxed in the board)',
			third.code === 0,
			third.out.slice(-200),
		)
		const stand3 = /Version: (\S+)/.exec(third.out)?.[1] ?? ''
		const versionDir = join(stack.tempDir, 'auth', 'inhalte', stand3)
		// an SVG with a script and a .js file cannot be uploaded through the checks, so they are put there directly
		writeFileSync(
			join(versionDir, 'assets', 'evil.svg'),
			"<svg xmlns='http://www.w3.org/2000/svg'><script>window.__ran=true;fetch('/api/v1/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'from-svg',scopes:['read']})})</script></svg>",
		)
		writeFileSync(
			join(versionDir, 'interaktiv', 'evil.js'),
			"window.__ran=true;fetch('/api/v1/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'from-js',scopes:['read']})})",
		)
		const keyCount = async () =>
			(
				(await (
					await fetch(`${stack!.syncUrl}/api/v1/keys`, {
						headers: { Authorization: `Bearer ${trainer.token}` },
					})
				).json()) as { keys: unknown[] }
			).keys.length
		const keysBefore = await keyCount()
		for (const file of [
			'interaktiv/features-09-interactive-1.html',
			'assets/evil.svg',
			'interaktiv/evil.js',
		]) {
			// a browser navigation with the trainer's own session cookie, as when a slide link points there
			const visit = await t.context.newPage()
			const response = await visit.goto(`${stack.base}/board/inhalt/${stand3}/${file}`)
			await visit.waitForTimeout(800)
			const ran = await visit.evaluate(
				() => (window as unknown as { __ran?: boolean }).__ran === true || document.title === 'RAN',
			)
			const headers = response?.headers() ?? {}
			check.expect(`${file}: the script does not run`, !ran)
			check.expect(
				`${file}: sandbox policy and nosniff are sent`,
				headers['content-security-policy'] === "sandbox; default-src 'none'" &&
					headers['x-content-type-options'] === 'nosniff',
			)
			check.expect(
				`${file}: it is not served as an active type`,
				!/html|javascript/.test(headers['content-type'] ?? '') || file.endsWith('.svg'),
				headers['content-type'],
			)
			await visit.close()
		}
		check.expect('no API key was created by an uploaded file', (await keyCount()) === keysBefore)

		console.log('10. Page errors')
		for (const o of opened) {
			const bad = o.errors.filter((e) => !/favicon|Failed to load resource/.test(e))
			check.expect(
				`no page errors (${o.page.url().slice(0, 40)})`,
				bad.length === 0,
				bad.join(' | '),
			)
		}
	} finally {
		for (const o of opened) await o.context.close().catch(() => {})
		await browser.close()
		if (stack) await stopStack(stack)
		rmSync(work, { recursive: true, force: true })
	}
	const failed = check.results.filter((r) => !r.ok).length
	console.log(`\n${check.results.length - failed} of ${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

main().catch((err) => {
	console.error(err)
	process.exit(1)
})
