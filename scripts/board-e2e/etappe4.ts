/**
 * Browser end-to-end test, stage 4 (course functions) of the board: a trainer and a guest on one course board of the
 * test course `sample` (tests/content/).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/etappe4.ts [--port 5852] [--sync-port 3452] [--headed]
 *
 * It starts its own sync server and Vite dev server (with the presenting switch on, see CLAUDE.md) on a temporary
 * data directory and the test content root (scripts/board-e2e/lib/board.ts), and stops them at the end. The trainer
 * opens the course board, the guest joins through the group link. Checks:
 *   1. The guest sees no staff switches, the trainer does; idle timer: the trainer sees the clock icon, the guest nothing
 *   2. The people display shows 2 people with names, without "@"; staff has "follow"
 *   3. The trainer hides a slide: the guest sees the cover (on top, opaque) and skips it with →/←; the trainer sees
 *      it dimmed with a note
 *   3b. The trainer selects two slides with a selection rectangle (counter "2"), one click on the eye icon hides both,
 *      a second shows them; Shift-click gives a third selection, Escape clears; a click selects one slide until another
 *      slide becomes the current one; the guest cannot select a slide with a click or Shift-click
 *   4. The trainer starts the timer: the guest sees the same remaining time (±1 s); expiry: alarm at both, no new
 *      alarm after reloading
 *   5. "Alle folgen mir" and the trainer navigates: the guest camera follows; the guest zooms: following ends,
 *      "Wieder folgen" appears; the trainer moves on: the guest stays; "Wieder folgen": follows again; the trainer
 *      switches off: the guest does not follow any more
 *   6. The trainer follows the guest from the people display
 * Screenshots to reports/board-e2e/<time>-e4-*.png. Exit code 1 on failure.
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
	const args: Args = { port: 5852, syncPort: 3452, headed: false }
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
const VIEWPORT = { width: 1280, height: 800 }
const COURSE = 'sample'
const GUEST_NAME = 'Gina Guest'
/** Start frame (index in the manifest of `sample`: "Two copy texts"); the next one is hidden. */
const START = 2
const HIDDEN = START + 1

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
			throw new Error(`Timeout: ${label} (last ${JSON.stringify(value).slice(0, 300)})`)
		}
		await sleep(100)
		value = await probe()
	}
	return value
}

interface View {
	x: number
	y: number
	z: number
	index: number
	/** Frame index under the centre of the view (−1 = none) */
	centerFrame: number
}

/** Camera, current slide and frame under the centre of the view. */
async function view(page: Page): Promise<View> {
	return page.evaluate(() => {
		const board = (window as unknown as DevWindow).__board!
		const { camera, viewport } = board.controller
		const cx = camera.x + viewport.w / 2 / camera.z
		const cy = camera.y + viewport.h / 2 / camera.z
		const frames = board.editor.frames
		const centerFrame = board.frameIds.findIndex((id) => {
			const f = frames.find((fr) => fr.id === id)!
			return cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h
		})
		return { x: camera.x, y: camera.y, z: camera.z, index: board.index, centerFrame }
	})
}

const sameCamera = (a: View, b: View) =>
	Math.abs(a.z - b.z) / b.z < 0.01 && Math.abs(a.x - b.x) * b.z < 3 && Math.abs(a.y - b.y) * b.z < 3

async function timerSeconds(page: Page): Promise<number> {
	const text = (await page.locator('.kurs-timer-time').first().textContent()) ?? ''
	const [m, s] = text.trim().split(':').map(Number)
	return m * 60 + s
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	const errors: string[] = []
	let stack: Stack | null = null

	try {
		stack = await startStack({
			port: args.port,
			syncPort: args.syncPort,
			viteEnv: { VITE_BOARD_PRAESENTIEREN: '1' },
		})
		const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
		const board = await createCourseBoard(stack, trainer, { course: COURSE })
		const guest = await joinAsGuest(stack, board, GUEST_NAME)
		console.log(`Course board ${board.id}, ${stack.base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const t = await openBoard(browser, stack, trainer, { board: board.id, viewport: VIEWPORT })
			const g = await openBoard(browser, stack, guest, { viewport: VIEWPORT })
			errors.push(...t.errors, ...g.errors)
			const tPage = t.page
			const gPage = g.page
			for (const page of [tPage, gPage]) {
				await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), START)
				await page.waitForTimeout(300)
			}
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-e4-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameIds = await gPage.evaluate(
				() => (window as unknown as DevWindow).__board!.frameIds,
			)
			const hiddenId = frameIds[HIDDEN]

			// 1. Staff gating
			console.log('1. Staff switches only for staff')
			const staffCount = (page: Page) => page.locator('[data-kurs-staff]').count()
			const gStaff = await staffCount(gPage)
			const tStaff = await staffCount(tPage)
			check.expect('Guest sees no staff switches', gStaff === 0, `${gStaff} elements`)
			const tHas = await Promise.all(
				['[data-kurs-hide]', '[data-kurs-follow-all]', '[data-kurs-timer]'].map((s) =>
					tPage.locator(s).count(),
				),
			)
			check.expect(
				'Trainer has hide, "Alle folgen mir", timer control',
				tHas.every((n) => n === 1) && tStaff > 0,
				`${tStaff} staff elements`,
			)
			const [tTimer, aTimer] = await Promise.all([
				tPage.locator('[data-kurs-timer]').isVisible(),
				gPage.locator('.kurs-timer').isVisible(),
			])
			check.expect(
				'Idle timer: trainer sees the clock icon in the panel at the top right, guest sees nothing',
				tTimer &&
					!aTimer &&
					(await tPage.locator('.board-topright [data-kurs-timer]').count()) === 1,
				`Trainer ${tTimer}, guest ${aTimer}`,
			)

			// 2. People display
			console.log('2. People display')
			await waitFor(
				'2 people at the guest',
				() => gPage.locator('.kurs-people-count').textContent(),
				(t) => t === '2',
			)
			await gPage.locator('.kurs-people-trigger').click()
			const names = await gPage.locator('.kurs-people-list .kurs-person-name').allTextContents()
			const listText = (await gPage.locator('.kurs-people-list').textContent()) ?? ''
			check.expect(
				'People display: 2 names without "@"',
				names.length === 2 &&
					names.includes('Tina Trainer') &&
					names.includes(GUEST_NAME) &&
					!listText.includes('@'),
				names.join(', '),
			)
			await shot(gPage, '2-guest-people')
			await gPage.keyboard.press('Escape')
			await tPage.locator('.kurs-people-trigger').click()
			const followButtons = await tPage.locator('.kurs-people-list button[data-kurs-staff]').count()
			check.expect('Staff has "follow" per person', followButtons === 1, `${followButtons} button`)
			await tPage.keyboard.press('Escape')

			// 3. Hiding
			console.log('3. Hide a slide')
			await tPage.keyboard.press('ArrowRight')
			await waitFor(
				'Trainer on the next slide',
				() => view(tPage),
				(v) => v.index === HIDDEN && v.centerFrame === HIDDEN,
			)
			await tPage.locator('[data-kurs-hide]').click()
			await gPage.waitForSelector(
				`.kurs-cover-group[data-frame-id="${hiddenId}"] [data-kurs-cover]`,
				{
					state: 'attached',
					timeout: 5000,
				},
			)
			check.pass('Guest gets the cover', hiddenId)
			await tPage.waitForSelector(`.kurs-dim[data-frame-id="${hiddenId}"]`, { timeout: 5000 })
			const hint = await tPage.locator(`.kurs-dim[data-frame-id="${hiddenId}"]`).textContent()
			check.expect(
				'Trainer sees the slide dimmed with a note',
				/ausgeblendet/.test(hint ?? ''),
				String(hint),
			)
			await shot(tPage, '3-trainer-dimmed')

			await gPage.keyboard.press('ArrowRight')
			const afterNext = await waitFor(
				'Guest skips the hidden slide',
				() => view(gPage),
				(v) => v.index !== START && v.centerFrame === v.index,
			).catch((e: Error) => e)
			if (afterNext instanceof Error) check.fail('→ skips the hidden slide', afterNext.message)
			else
				check.expect(
					'→ skips the hidden slide',
					afterNext.index === HIDDEN + 1,
					`index ${START} → ${afterNext.index}`,
				)
			await gPage.keyboard.press('ArrowLeft')
			const afterPrev = await waitFor(
				'Guest back',
				() => view(gPage),
				(v) => v.centerFrame === v.index && v.index !== HIDDEN + 1,
			).catch((e: Error) => e)
			if (afterPrev instanceof Error) check.fail('← skips it as well', afterPrev.message)
			else check.expect('← skips it as well', afterPrev.index === START, `→ ${afterPrev.index}`)

			// The cover is on top and opaque (camera directly on the slide).
			await gPage.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), HIDDEN)
			await gPage.waitForTimeout(400)
			const cover = await gPage.evaluate((id) => {
				const frame = document.querySelector(`.board-frame[data-frame-id="${id}"]`)!
				const r = frame.getBoundingClientRect()
				const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
				const el = top?.closest('[data-kurs-cover]') as HTMLElement | null
				return {
					onTop: el !== null,
					background: el ? getComputedStyle(el).backgroundColor : '',
				}
			}, hiddenId)
			check.expect(
				'Cover is on top and opaque',
				cover.onTop && /^rgb\(/.test(cover.background),
				JSON.stringify(cover),
			)
			await shot(gPage, '3-guest-cover')
			await gPage.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), START)

			// 3b. Select several slides and hide them together
			console.log('3b. Slide multi-selection (selection rectangle, Shift-click, eye icon)')
			type Box = { id: string; x: number; y: number; w: number; h: number }
			const boxes: Box[] = await tPage.evaluate(() => {
				const board = (window as unknown as DevWindow).__board!
				return board.frameIds.map((id) => {
					const f = board.editor.frames.find((fr) => fr.id === id)!
					return { id, x: f.x, y: f.y, w: f.w, h: f.h }
				})
			})
			// Two neighbouring slides of a row that are neither hidden nor enclosed by a third one
			const pairAt = boxes.findIndex((a, i) => {
				const b = boxes[i + 1]
				if (!b || i === HIDDEN || i + 1 === HIDDEN || a.y !== b.y || b.x <= a.x) return false
				const m = 40
				const area = { x: a.x - m, y: a.y - m, w: b.x + b.w - a.x + 2 * m, h: a.h + 2 * m }
				return !boxes.some(
					(o) =>
						o !== a &&
						o !== b &&
						o.x >= area.x &&
						o.y >= area.y &&
						o.x + o.w <= area.x + area.w &&
						o.y + o.h <= area.y + area.h,
				)
			})
			const [fa, fb] = [boxes[pairAt], boxes[pairAt + 1]]
			const fc = boxes.find((f, i) => f !== fa && f !== fb && i !== HIDDEN)!
			const toScreen = async (page: Page, px: number, py: number) =>
				page.evaluate(
					([x, y]) => {
						const { camera } = (window as unknown as DevWindow).__board!.controller
						return { x: (x - camera.x) * camera.z, y: (y - camera.y) * camera.z }
					},
					[px, py],
				)
			const fitTo = async (page: Page, list: Box[]) => {
				const x0 = Math.min(...list.map((f) => f.x))
				const y0 = Math.min(...list.map((f) => f.y))
				const x1 = Math.max(...list.map((f) => f.x + f.w))
				const y1 = Math.max(...list.map((f) => f.y + f.h))
				const box = { x: x0 - 120, y: y0 - 120, w: x1 - x0 + 240, h: y1 - y0 + 240 }
				await page.evaluate((b) => (window as unknown as DevWindow).__board!.fitBox(b, false), box)
				await page.waitForTimeout(300)
			}
			const selectedCount = (page: Page) => page.locator('[data-frame-selected]').count()
			const coverSel = (id: string) => `.kurs-cover-group[data-frame-id="${id}"] [data-kurs-cover]`

			await fitTo(tPage, [fa, fb])
			// Start in the gap at the top left beside the slides, end in the gap at the bottom right
			const from = await toScreen(tPage, fa.x - 60, fa.y - 60)
			const to = await toScreen(tPage, fb.x + fb.w + 60, fb.y + fb.h + 60)
			await tPage.mouse.move(from.x, from.y)
			await tPage.mouse.down()
			await tPage.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 })
			await tPage.mouse.move(to.x, to.y, { steps: 6 })
			await tPage.mouse.up()
			const picked = await waitFor(
				'two slides selected',
				() => selectedCount(tPage),
				(n) => n === 2,
				4000,
			).catch((e: Error) => e)
			const countText = await tPage.locator('[data-kurs-hide-count]').textContent()
			check.expect(
				'Selection rectangle selects two slides, the counter at the eye icon shows "2"',
				!(picked instanceof Error) && countText === '2',
				picked instanceof Error ? picked.message : `counter ${countText}`,
			)
			await shot(tPage, '3b-trainer-two-slides-selected')

			await tPage.locator('[data-kurs-hide]').click()
			await gPage.waitForSelector(coverSel(fa.id), { state: 'attached', timeout: 5000 })
			await gPage.waitForSelector(coverSel(fb.id), { state: 'attached', timeout: 5000 })
			check.pass('One click hides both selected slides (guest: both covered)')
			check.expect(
				'The selection stays after the click',
				(await selectedCount(tPage)) === 2,
				`${await selectedCount(tPage)} rectangles`,
			)
			await tPage.locator('[data-kurs-hide]').click()
			await gPage.waitForSelector(coverSel(fa.id), { state: 'detached', timeout: 5000 })
			await gPage.waitForSelector(coverSel(fb.id), { state: 'detached', timeout: 5000 })
			check.pass('A second click shows both again')

			// Shift-click on a third slide (free spot of the slide, its middle)
			await fitTo(tPage, [fc])
			const mid = await toScreen(tPage, fc.x + fc.w / 2, fc.y + fc.h / 2)
			await tPage.keyboard.down('Shift')
			await tPage.mouse.click(mid.x, mid.y)
			await tPage.keyboard.up('Shift')
			const three = await waitFor(
				'three selection rectangles',
				() => selectedCount(tPage),
				(n) => n === 3,
				4000,
			).catch((e: Error) => e)
			check.expect(
				'Shift-click on a third slide gives 3 selection rectangles',
				!(three instanceof Error),
				three instanceof Error ? three.message : '',
			)
			await tPage.keyboard.press('Escape')
			const none = await waitFor(
				'no selection rectangles',
				() => selectedCount(tPage),
				(n) => n === 0,
				4000,
			).catch((e: Error) => e)
			check.expect(
				'Escape clears the slide selection (0 rectangles, no counter)',
				!(none instanceof Error) && (await tPage.locator('[data-kurs-hide-count]').count()) === 0,
				none instanceof Error ? none.message : '',
			)

			// A click selects one slide; it does not stay selected after going on to another one
			await tPage.mouse.click(mid.x, mid.y)
			const one = await waitFor(
				'one selection rectangle',
				() => tPage.locator(`[data-frame-selected="${fc.id}"]`).count(),
				(n) => n === 1,
				4000,
			).catch((e: Error) => e)
			check.expect(
				'A click selects one slide',
				!(one instanceof Error) && (await selectedCount(tPage)) === 1,
				one instanceof Error ? one.message : `${await selectedCount(tPage)} rectangles`,
			)
			await tPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.goTo(i, false),
				boxes.indexOf(fa),
			)
			const left = await waitFor(
				'no selection rectangles',
				() => selectedCount(tPage),
				(n) => n === 0,
				4000,
			).catch((e: Error) => e)
			check.expect(
				'Going on to another slide ends the selection by click',
				!(left instanceof Error),
				left instanceof Error ? left.message : '',
			)

			// Guest: neither a click nor Shift-click selects a slide
			await fitTo(gPage, [fa])
			const aMid = await toScreen(gPage, fa.x + fa.w / 2, fa.y + fa.h / 2)
			await gPage.mouse.click(aMid.x, aMid.y)
			await gPage.keyboard.down('Shift')
			await gPage.mouse.click(aMid.x, aMid.y)
			await gPage.keyboard.up('Shift')
			await gPage.waitForTimeout(300)
			check.expect(
				'A click or Shift-click of the guest selects no slide',
				(await selectedCount(gPage)) === 0 &&
					(await gPage.locator('[data-kurs-hide]').count()) === 0,
				`${await selectedCount(gPage)} rectangles`,
			)
			// back to the starting view for the following sections
			await gPage.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), START)
			await tPage.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), HIDDEN)
			await gPage.waitForTimeout(300)

			// 4. Timer
			console.log('4. Timer')
			await tPage.locator('[data-kurs-timer]').click()
			await tPage.locator('[data-kurs-timer-edit]').click()
			await tPage.locator('.kurs-timer-input').fill('2')
			await tPage.keyboard.press('Enter')
			await gPage.waitForSelector('.kurs-timer[data-running]', { timeout: 5000 })
			check.expect(
				'Start closes the timer window, the remaining time shows at both in the panel at the top right',
				(await tPage.locator('.kurs-timer-pop').count()) === 0 &&
					(await gPage.locator('.board-topright .kurs-timer-time').isVisible()) &&
					(await tPage.locator('.board-topright .kurs-timer-time').isVisible()),
				`guest ${await gPage.locator('.kurs-timer-time').textContent()}`,
			)
			await sleep(1500)
			const [tSec, aSec] = await Promise.all([timerSeconds(tPage), timerSeconds(gPage)])
			check.expect(
				'Guest sees the same remaining time (±1 s)',
				Math.abs(tSec - aSec) <= 1 && tSec > 100 && tSec <= 120,
				`trainer ${tSec} s, guest ${aSec} s`,
			)
			await shot(gPage, '4-guest-timer')
			// Pause, set 3 s and start, then expiry
			await tPage.locator('[data-kurs-timer]').click()
			await tPage.locator('[data-kurs-timer-toggle]').click()
			await tPage.locator('[data-kurs-timer-edit]').click()
			await tPage.locator('.kurs-timer-input').fill('03')
			await tPage.keyboard.press('Enter')
			const alarms = (page: Page) => page.locator('.kurs-timer').getAttribute('data-alarms')
			const alarmed = await waitFor(
				'Alarm at both',
				async () => [await alarms(tPage), await alarms(gPage)],
				(a) => a[0] === '1' && a[1] === '1',
				9000,
			).catch((e: Error) => e)
			if (alarmed instanceof Error) check.fail('Expiry triggers the alarm at both', alarmed.message)
			else check.pass('Expiry triggers the alarm at both')
			await shot(gPage, '4-guest-alarm')
			const alarmAt = Date.now()
			const flashGone = await waitFor(
				'Alarm display ends at the trainer',
				() => tPage.locator('.kurs-timer[data-flashing]').count(),
				(n) => n === 0,
				12000,
			).catch((e: Error) => e)
			// After that the timer rests: only the clock icon in the panel, the full duration again in the timer window
			const restVisible = await tPage.locator('.kurs-timer-time').count()
			await tPage.locator('[data-kurs-timer]').click()
			const restText = await tPage.locator('.kurs-timer-big').textContent()
			await tPage.keyboard.press('Escape')
			check.expect(
				'"00:00" blinks only briefly after the alarm, then the full duration',
				!(flashGone instanceof Error) && restVisible === 0 && restText === '00:03',
				flashGone instanceof Error
					? flashGone.message
					: `after ${((Date.now() - alarmAt) / 1000).toFixed(1)} s`,
			)
			await gPage.reload()
			await gPage.waitForFunction(() => (window as unknown as DevWindow).__board?.ready === true)
			await gPage.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
			await sleep(1500)
			const afterReload = await alarms(gPage)
			check.expect(
				'Reloading does not play the alarm again',
				afterReload === '0',
				`data-alarms=${afterReload}`,
			)
			await gPage.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), START)
			await gPage.waitForTimeout(300)

			// 5. Following
			console.log('5. Everyone follows me')
			await tPage.locator('[data-kurs-follow-all]').click()
			await gPage.waitForSelector('[data-kurs-follow="following"]', { timeout: 5000 })
			await tPage.keyboard.press('ArrowRight')
			await tPage.keyboard.press('ArrowRight')
			const tView = await waitFor(
				'Trainer two slides on',
				() => view(tPage),
				(v) => v.index === HIDDEN + 2 && v.centerFrame === HIDDEN + 2,
			)
			await sleep(400)
			const target = await view(tPage)
			const followed = await waitFor(
				'Guest camera follows',
				() => view(gPage),
				(v) => sameCamera(v, target),
			).catch((e: Error) => e)
			if (followed instanceof Error)
				check.fail('Guest camera follows the trainer', followed.message)
			else
				check.pass(
					'Guest camera follows the trainer',
					`slide ${tView.index + 1}, zoom ${(followed.z * 100).toFixed(1)} %`,
				)
			const titled = await waitFor(
				'Title follows at the guest',
				() => view(gPage),
				(v) => v.index === tView.index,
				3000,
			).catch((e: Error) => e)
			check.expect(
				'Current slide (title) moves along when following',
				!(titled instanceof Error),
				titled instanceof Error ? titled.message : `index ${titled.index}`,
			)
			await shot(gPage, '5-guest-follows')

			await gPage.mouse.move(640, 420)
			await gPage.mouse.wheel(0, -240)
			const optedOut = await gPage
				.waitForSelector('[data-kurs-rejoin]', { timeout: 4000 })
				.then(() => true)
				.catch(() => false)
			check.expect('Own zooming ends following, "Wieder folgen" appears', optedOut, '')
			await shot(gPage, '5-guest-follow-again')
			const ownView = await view(gPage)
			await tPage.keyboard.press('ArrowRight')
			await waitFor(
				'Trainer on',
				() => view(tPage),
				(v) => v.index === HIDDEN + 3,
			)
			await sleep(1200)
			const stayed = await view(gPage)
			check.expect(
				'After opting out the guest camera stays',
				sameCamera(stayed, ownView),
				`centerFrame ${stayed.centerFrame}`,
			)
			await gPage.locator('[data-kurs-rejoin]').click()
			const target2 = await view(tPage)
			const rejoined = await waitFor(
				'Guest follows again',
				() => view(gPage),
				(v) => sameCamera(v, target2),
			).catch((e: Error) => e)
			check.expect(
				'"Wieder folgen" takes over the trainer camera',
				!(rejoined instanceof Error),
				rejoined instanceof Error ? rejoined.message : `slide ${rejoined.centerFrame + 1}`,
			)
			await tPage.locator('[data-kurs-follow-all]').click()
			const ended = await waitFor(
				'Following ends at the guest',
				() => gPage.locator('[data-kurs-follow]').count(),
				(n) => n === 0,
				4000,
			).catch((e: Error) => e)
			check.expect(
				'Trainer switches off → guest no longer follows',
				!(ended instanceof Error),
				ended instanceof Error ? ended.message : '',
			)

			// 6. Staff follows one person
			console.log('6. Staff follows the guest')
			await tPage.locator('.kurs-people-trigger').click()
			await tPage.locator('.kurs-people-list li', { hasText: GUEST_NAME }).locator('button').click()
			await tPage.keyboard.press('Escape')
			await gPage.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), START)
			await sleep(300)
			const aTarget = await view(gPage)
			const staffFollowed = await waitFor(
				'Trainer follows the guest',
				() => view(tPage),
				(v) => sameCamera(v, aTarget),
			).catch((e: Error) => e)
			check.expect(
				'Staff follows a person from the people display',
				!(staffFollowed instanceof Error),
				staffFollowed instanceof Error
					? staffFollowed.message
					: `slide ${staffFollowed.centerFrame + 1}`,
			)
			await sleep(400)
			await shot(tPage, '6-trainer-follows-guest')
		} finally {
			await browser.close()
		}
	} catch (e) {
		check.fail('Run', e instanceof Error ? e.message : String(e))
	} finally {
		if (stack) await stopStack(stack)
	}

	if (errors.length) {
		check.fail('No errors in the browser', errors.slice(0, 10).join('\n'))
	}
	const passed = check.results.filter((r) => r.ok).length
	console.log(`\n${passed}/${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
