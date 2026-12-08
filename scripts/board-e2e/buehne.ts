/**
 * Browser end-to-end test, stage mode of the board: the trainer presents, a guest follows. One course board of the
 * test course `sample` (tests/content/).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/buehne.ts [--port 5854] [--sync-port 3454] [--headed]
 *
 * It starts its own sync server and Vite dev server (with the presenting switch on, see CLAUDE.md) on a temporary
 * data directory and the test content root (scripts/board-e2e/lib/board.ts), and stops them at the end. The trainer
 * and a freelancer open the course board, the guest joins through the group link. Checks:
 *   1. The trainer presents: header, toolbar, panel at the top right and zoom are invisible and not clickable; the
 *      camera is unchanged; stage bar with "Live · 1"; the guest follows; veil: hole = current slide, the neighbour
 *      slide in the view is covered light (pixels), the current slide is unchanged; no grid; exactly one TimerControl
 *   2. The guest's interface is unchanged (all panels, no veil, grid as before, no stage bar)
 *   3. Changing slides with → and with › ‹ in the bar: the guest follows, the hole moves along, ‹ › stay in place
 *   4. Timer in the bar: the window opens upwards; expiry: exactly one alarm at the trainer (data-alarms)
 *   5. The laser button and the key K switch the laser; "Werkzeuge" shows the toolbar
 *   6. The live pill ends it: everything is back and clickable, veil gone, grid as before, camera unchanged, guest free
 *   7. An open trainer guide: closed on the stage, open again afterwards; "Leitfaden im eigenen Fenster" opens
 *      /leitfaden, afterwards the panel stays closed
 *   8. Touch (iPad 1180 × 820, a freelancer takes over): buttons of the bar at least 44 px; phone 390 px: bar in view
 * Screenshots to reports/board-e2e/<time>-bu-*.png. Exit code 1 on failure.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { chromium, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoard,
	openBoardWith,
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
	const args: Args = { port: 5854, syncPort: 3454, headed: false }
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
const COURSE = 'sample'
const GUEST_NAME = 'Gina Guest'
// Wider than 16:9: next to the slide that fills the view the neighbour slide stays visible (reference for the veil).
const LARGE = { width: 1920, height: 900 }
const SMALL = { width: 1280, height: 800 }
const IPAD = { width: 1180, height: 820 }
const PHONE = { width: 390, height: 844 }
/** "Slide 3" = index 2 in the manifest of `sample` ("Two copy texts") */
const START = 2
/** Time until fading in or out is surely done (ms) */
const FADE = 500
/** Interface that is hidden on the stage (the names are for the report only) */
const CHROME = [
	['Header', '.board-header'],
	['Toolbar', '.board-left'],
	['Top right panel', '.board-topright'],
	['Zoom', '.board-zoom'],
] as const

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
	what: string,
	read: () => Promise<T>,
	ok: (v: T) => boolean,
	timeout = 5000,
): Promise<T> {
	const end = Date.now() + timeout
	let last = await read()
	while (!ok(last)) {
		if (Date.now() > end) throw new Error(`${what}: last ${JSON.stringify(last)}`)
		await sleep(100)
		last = await read()
	}
	return last
}

// --- Pixels: decode the PNG of a screen clip (8 bit RGB/RGBA, like Playwright screenshots) -----------------------

/** Brightness (0 to 255) of each pixel of a PNG screenshot. */
function luminances(png: Buffer): number[] {
	let pos = 8
	let width = 0
	let height = 0
	let channels = 4
	const idat: Buffer[] = []
	while (pos < png.length) {
		const len = png.readUInt32BE(pos)
		const type = png.toString('ascii', pos + 4, pos + 8)
		const data = png.subarray(pos + 8, pos + 8 + len)
		if (type === 'IHDR') {
			width = data.readUInt32BE(0)
			height = data.readUInt32BE(4)
			if (data[8] !== 8) throw new Error('only 8 bit')
			channels = data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0
			if (!channels) throw new Error(`Colour type ${data[9]}`)
		} else if (type === 'IDAT') idat.push(data)
		pos += 12 + len
	}
	const raw = inflateSync(Buffer.concat(idat))
	const stride = width * channels
	const out = Buffer.alloc(height * stride)
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)]
		for (let x = 0; x < stride; x++) {
			const v = raw[y * (stride + 1) + 1 + x]
			const a = x >= channels ? out[y * stride + x - channels] : 0
			const b = y > 0 ? out[(y - 1) * stride + x] : 0
			const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0
			const p = a + b - c
			const pa = Math.abs(p - a)
			const pb = Math.abs(p - b)
			const pc = Math.abs(p - c)
			const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
			const pred = [0, a, b, (a + b) >> 1, paeth][filter]
			out[y * stride + x] = (v + pred) & 0xff
		}
	}
	const lum: number[] = []
	for (let i = 0; i < out.length; i += channels)
		lum.push(0.2126 * out[i] + 0.7152 * out[i + 1] + 0.0722 * out[i + 2])
	return lum
}

type Rect = { x: number; y: number; width: number; height: number }

/** Darkest pixel (brightness) in a clip of the screen. */
async function darkest(page: Page, r: Rect): Promise<number> {
	const clip = {
		x: Math.round(r.x),
		y: Math.round(r.y),
		width: Math.max(1, Math.round(r.width)),
		height: Math.max(1, Math.round(r.height)),
	}
	let min = 255
	for (const l of luminances(await page.screenshot({ clip }))) if (l < min) min = l
	return Math.round(min)
}

// --- Page ---------------------------------------------------------------------------------------------------

/** After a resize fit the current slide again (the board does not fit by itself on a resize). */
async function resize(page: Page, viewport: { width: number; height: number }) {
	await page.setViewportSize(viewport)
	await page.waitForTimeout(200)
	await page.evaluate(() => {
		const b = (window as unknown as DevWindow).__board!
		return b.goTo(b.index, false)
	})
	await page.waitForTimeout(FADE)
}

const cameraOf = (page: Page) =>
	page.evaluate(() => ({ ...(window as unknown as DevWindow).__board!.controller.camera }))
const slideIndex = (page: Page) =>
	page.evaluate(() => (window as unknown as DevWindow).__board!.index)
const sameCamera = (
	a: { x: number; y: number; z: number },
	b: { x: number; y: number; z: number },
) =>
	Math.abs(a.z - b.z) <= b.z * 1e-3 &&
	Math.abs(a.x - b.x) * b.z < 1.5 &&
	Math.abs(a.y - b.y) * b.z < 1.5
const fmt = (c: { x: number; y: number; z: number }) =>
	`x ${c.x.toFixed(1)}, y ${c.y.toFixed(1)}, z ${c.z.toFixed(4)}`

/** Per interface part: visible? Does a click on its middle hit the part itself? */
async function chromeParts(page: Page) {
	return page.evaluate((parts) => {
		return parts.map(([name, sel]) => {
			const el = document.querySelector<HTMLElement>(sel)
			if (!el) return { name, visible: false, clickable: false, missing: true }
			// Toolbar: its panel (the shell .board-left is only the stack)
			const target = el.matches('.board-left') ? (el.querySelector('.ui-panel') as HTMLElement) : el
			const r = target.getBoundingClientRect()
			const cs = getComputedStyle(el)
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
			return {
				name,
				visible: cs.visibility !== 'hidden' && Number(cs.opacity) > 0.5,
				clickable: !!hit && el.contains(hit),
				missing: false,
			}
		})
	}, CHROME)
}

/** Hole in the veil (from the strips) and frame of the current slide, in screen px. */
async function veil(page: Page) {
	return page.evaluate(() => {
		const el = document.querySelector<HTMLElement>('[data-buehne-abdeckung]')
		const b = (window as unknown as DevWindow).__board!
		const frameEl = document.querySelector(`.board-frame[data-frame-id="${b.frameIds[b.index]}"]`)
		if (!el || !frameEl) return null
		const cs = getComputedStyle(el)
		const [top, bottom, left, right] = Array.from(el.children).map((c) => c.getBoundingClientRect())
		const f = frameEl.getBoundingClientRect()
		return {
			active: el.hasAttribute('data-aktiv'),
			opacity: Number(cs.opacity),
			visible: cs.visibility !== 'hidden',
			color: getComputedStyle(el.children[0]).backgroundColor,
			hole: { l: left.right, t: top.bottom, r: right.left, b: bottom.top },
			slide: { l: f.left, t: f.top, r: f.right, b: f.bottom },
		}
	})
}

const holeFits = (s: NonNullable<Awaited<ReturnType<typeof veil>>>) =>
	Math.abs(s.hole.l - s.slide.l) <= 3 &&
	Math.abs(s.hole.t - s.slide.t) <= 3 &&
	Math.abs(s.hole.r - s.slide.r) <= 3 &&
	Math.abs(s.hole.b - s.slide.b) <= 3
const holeText = (s: NonNullable<Awaited<ReturnType<typeof veil>>>) =>
	`hole ${Math.round(s.hole.l)}/${Math.round(s.hole.t)}–${Math.round(s.hole.r)}/${Math.round(s.hole.b)}, slide ${Math.round(s.slide.l)}/${Math.round(s.slide.t)}–${Math.round(s.slide.r)}/${Math.round(s.slide.b)}`

/** The grid in the background was removed on 2026-10-16 (user: "just additional ballast"). */
const noGrid = async (page: Page) => (await page.locator('.board-grid').count()) === 0

/** Visible part of a slide in the view (top quarter: the dark header bars are there). */
async function slideHead(page: Page, index: number, viewport: { width: number; height: number }) {
	const id = await page.evaluate(
		(i) => (window as unknown as DevWindow).__board!.frameIds[i],
		index,
	)
	const box = await page.locator(`.board-frame[data-frame-id="${id}"]`).boundingBox()
	if (!box) return null
	const x0 = Math.max(0, box.x)
	const x1 = Math.min(viewport.width, box.x + box.width)
	const y0 = Math.max(0, box.y)
	const y1 = Math.min(viewport.height, box.y + box.height / 4)
	if (x1 - x0 < 8 || y1 - y0 < 8) return null
	return { x: x0 + 2, y: y0 + 2, width: x1 - x0 - 4, height: y1 - y0 - 4 }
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
		const freelancer = await createStaff(stack, 'freelancer', 'Fritz Freelancer')
		const board = await createCourseBoard(stack, trainer, { course: COURSE })
		const guest = await joinAsGuest(stack, board, GUEST_NAME)
		console.log(`Course board ${board.id}, ${stack.base}/`)

		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-bu-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const start = async (page: Page) => {
				await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), START)
				await page.waitForTimeout(600)
			}

			const t = await openBoard(browser, stack, trainer, { board: board.id, viewport: LARGE })
			const g = await openBoard(browser, stack, guest, { viewport: LARGE })
			errors.push(...t.errors, ...g.errors)
			const tCtx = t.context
			const tPage = t.page
			const gPage = g.page
			await start(tPage)
			await start(gPage)
			const neighbourBefore = await slideHead(tPage, START + 1, LARGE)
			const neighbourDarkest = neighbourBefore ? await darkest(tPage, neighbourBefore) : -1
			const ownBefore = await slideHead(tPage, START, LARGE)
			const ownDarkest = ownBefore ? await darkest(tPage, ownBefore) : -1
			check.expect(
				'Before: the neighbour slide is in view with dark content (reference for the pixel measurement)',
				!!neighbourBefore && neighbourDarkest < 120,
				`darkest pixel ${neighbourDarkest}`,
			)

			// 1. The trainer presents
			console.log('1. The trainer presents: stage')
			const cameraBefore = await cameraOf(tPage)
			await tPage.locator('[data-kurs-follow-all]').click()
			await gPage.waitForSelector('[data-kurs-follow="following"]', { timeout: 5000 })
			await tPage.waitForTimeout(FADE)
			const cameraStage = await cameraOf(tPage)
			check.expect(
				'Entering does not move the camera',
				sameCamera(cameraStage, cameraBefore),
				`${fmt(cameraBefore)} → ${fmt(cameraStage)}`,
			)
			const parts = await chromeParts(tPage)
			check.expect(
				'Header, toolbar, panel at the top right and zoom invisible and not clickable',
				parts.every((p) => !p.missing && !p.visible && !p.clickable),
				parts
					.map(
						(p) =>
							`${p.name} ${p.visible ? 'visible' : 'gone'}/${p.clickable ? 'clickable' : 'blocked'}`,
					)
					.join(', '),
			)
			const live = await waitFor(
				'Live pill',
				async () =>
					(await tPage.locator('.buehne-leiste [data-kurs-follow-all]').textContent()) ?? '',
				(text) => text === 'Live · 1',
			).catch((e: Error) => e.message)
			check.expect(
				'Stage bar visible with "Live · 1" (the guest follows)',
				(await tPage.locator('.buehne-leiste').isVisible()) && live === 'Live · 1',
				live,
			)
			check.expect(
				'Exactly one TimerControl, it hangs in the bar',
				(await tPage.locator('.kurs-timer').count()) === 1 &&
					(await tPage.locator('.buehne-leiste .kurs-timer').count()) === 1,
				`${await tPage.locator('.kurs-timer').count()} on the board`,
			)
			const s1 = await veil(tPage)
			check.expect(
				'Veil active, opaque in the board colour, hole = current slide',
				!!s1 && s1.active && s1.visible && s1.opacity === 1 && holeFits(s1),
				s1 ? `${holeText(s1)}, colour ${s1.color}` : 'missing',
			)
			const neighbourStage = neighbourBefore ? await darkest(tPage, neighbourBefore) : -1
			const ownStage = ownBefore ? await darkest(tPage, ownBefore) : -1
			check.expect(
				'Pixels: the neighbour slide is covered light, the current slide is unchanged',
				neighbourStage >= 200 && Math.abs(ownStage - ownDarkest) <= 4,
				`neighbour darkest pixel ${neighbourDarkest} → ${neighbourStage}, own ${ownDarkest} → ${ownStage}`,
			)
			check.expect(
				'No grid',
				await noGrid(tPage),
				`.board-grid: ${await tPage.locator('.board-grid').count()}`,
			)
			await shot(tPage, 'trainer-1440')

			// 2. The guest is unchanged
			console.log("2. The guest's interface")
			const gParts = await chromeParts(gPage)
			const gVeil = await veil(gPage)
			check.expect(
				'Guest: all panels visible and clickable, no veil, no grid, no stage bar',
				gParts.every((p) => p.visible && p.clickable) &&
					!!gVeil &&
					!gVeil.active &&
					!gVeil.visible &&
					(await noGrid(gPage)) &&
					(await gPage.locator('.buehne-leiste').count()) === 0,
				gParts.map((p) => `${p.name} ${p.visible ? 'visible' : 'gone'}`).join(', '),
			)
			await shot(gPage, 'guest-follows')

			// 3. Changing slides
			console.log('3. Changing slides')
			const nextX = async () => (await tPage.locator('[data-nav-next]').boundingBox())?.x ?? -1
			const xBefore = await nextX()
			await tPage.keyboard.press('ArrowRight')
			const follows = async (target: number) =>
				waitFor(
					`Slide ${target + 1}`,
					async () => [await slideIndex(tPage), await slideIndex(gPage)],
					([tIndex, gIndex]) => tIndex === target && gIndex === target,
					5000,
				).catch((e: Error) => e.message)
			const afterArrow = await follows(START + 1)
			await tPage.waitForTimeout(FADE)
			const s2 = await veil(tPage)
			check.expect(
				'→: next slide, the guest follows, the hole moves along',
				Array.isArray(afterArrow) && !!s2 && holeFits(s2),
				`${JSON.stringify(afterArrow)}; ${s2 ? holeText(s2) : '–'}`,
			)
			await tPage.locator('.buehne-leiste').waitFor()
			await tPage.locator('[data-nav-next]').click()
			const afterNext = await follows(START + 2)
			await tPage.waitForTimeout(FADE)
			const xAfter = await nextX()
			const s3 = await veil(tPage)
			check.expect(
				'›: next slide, the guest follows, the hole fits, › stays in place',
				Array.isArray(afterNext) && !!s3 && holeFits(s3) && Math.abs(xAfter - xBefore) <= 1,
				`${JSON.stringify(afterNext)}; › x ${Math.round(xBefore)} → ${Math.round(xAfter)}`,
			)
			await tPage.locator('[data-nav-prev]').click()
			const afterBack = await follows(START + 1)
			check.expect(
				'‹: previous slide, the guest follows',
				Array.isArray(afterBack),
				JSON.stringify(afterBack),
			)
			await tPage.waitForTimeout(FADE)

			// 4. Timer
			console.log('4. Timer in the bar')
			await tPage.locator('.buehne-leiste [data-kurs-timer]').click()
			const popup = await tPage.locator('.kurs-timer-pop').boundingBox()
			const bar = await tPage.locator('.board-nav').boundingBox()
			check.expect(
				'Timer window opens upwards, above the bar and in view',
				!!popup && !!bar && popup.y + popup.height <= bar.y && popup.y >= 0,
				popup && bar
					? `window bottom ${Math.round(popup.y + popup.height)}, bar top ${Math.round(bar.y)}`
					: 'missing',
			)
			await shot(tPage, 'trainer-timer')
			await tPage.locator('[data-kurs-timer-edit]').click()
			await tPage.locator('.kurs-timer-input').fill('03')
			await tPage.keyboard.press('Enter')
			const alarms = (page: Page) =>
				page
					.locator('.kurs-timer')
					.evaluateAll((els) => els.map((e) => e.getAttribute('data-alarms')))
			const alarm = await waitFor(
				'Alarm',
				() => alarms(tPage),
				(a) => a.includes('1'),
				9000,
			).catch((e: Error) => e.message)
			await sleep(2500)
			const alarmAfter = await alarms(tPage)
			const gAlarm = await alarms(gPage)
			check.expect(
				'Expiry: exactly one alarm at the trainer (one TimerControl), at the guest too',
				Array.isArray(alarm) &&
					JSON.stringify(alarmAfter) === '["1"]' &&
					JSON.stringify(gAlarm) === '["1"]',
				`trainer ${JSON.stringify(alarmAfter)}, guest ${JSON.stringify(gAlarm)}`,
			)

			// 5. Laser and tools
			console.log('5. Laser and tools')
			const tool = () =>
				tPage.evaluate(() => (window as unknown as DevWindow).__board!.editor.state.toolId)
			const laserButton = tPage.locator('[data-buehne-laser]')
			await laserButton.click()
			const on = [await tool(), await laserButton.getAttribute('aria-pressed')]
			await laserButton.click()
			const off = [await tool(), await laserButton.getAttribute('aria-pressed')]
			await tPage.keyboard.press('k')
			const byKey = [await tool(), await laserButton.getAttribute('aria-pressed')]
			await tPage.keyboard.press('Escape')
			check.expect(
				'The laser button switches the laser on and off, the key K stays',
				on.join() === 'laser,true' &&
					off.join() === 'select,false' &&
					byKey.join() === 'laser,true',
				`${on.join('/')} → ${off.join('/')} → K ${byKey.join('/')}`,
			)
			await tPage.locator('[data-buehne-werkzeuge]').click()
			await tPage.waitForTimeout(FADE)
			const withTools = (await chromeParts(tPage)).find((p) => p.name === 'Toolbar')!
			await tPage.locator('[data-buehne-werkzeuge]').click()
			await tPage.waitForTimeout(FADE)
			const withoutTools = (await chromeParts(tPage)).find((p) => p.name === 'Toolbar')!
			check.expect(
				'"Werkzeuge" shows the toolbar and hides it again',
				withTools.visible && withTools.clickable && !withoutTools.visible,
				`on: ${withTools.visible}/${withTools.clickable}, off: ${withoutTools.visible}`,
			)

			// 1280 × 800
			await resize(tPage, SMALL)
			const s1280 = await veil(tPage)
			const bar1280 = await tPage.locator('.board-nav').boundingBox()
			check.expect(
				'1280 × 800: the hole fits, the bar is completely in view',
				!!s1280 &&
					holeFits(s1280) &&
					!!bar1280 &&
					bar1280.x >= 15 &&
					bar1280.x + bar1280.width <= SMALL.width - 15,
				s1280 ? holeText(s1280) : '–',
			)
			await shot(tPage, 'trainer-1280')
			await resize(tPage, LARGE)

			// 6. Ending
			console.log('6. The live pill ends it')
			const cameraBeforeEnd = await cameraOf(tPage)
			await tPage.locator('.buehne-leiste [data-kurs-follow-all]').click()
			await tPage.waitForTimeout(FADE)
			const afterEnd = await chromeParts(tPage)
			const sEnd = await veil(tPage)
			const gFollows = await gPage.locator('[data-kurs-follow]').count()
			check.expect(
				'Ending: interface back and clickable, veil gone, no grid, bar gone, guest free',
				afterEnd.every((p) => p.visible && p.clickable) &&
					!!sEnd &&
					!sEnd.active &&
					!sEnd.visible &&
					(await noGrid(tPage)) &&
					(await tPage.locator('.buehne-leiste').count()) === 0 &&
					(await tPage.locator('.board-topright .kurs-timer').count()) === 1 &&
					gFollows === 0,
				afterEnd.map((p) => `${p.name} ${p.visible ? 'visible' : 'gone'}`).join(', '),
			)
			check.expect(
				'Ending does not move the camera',
				sameCamera(await cameraOf(tPage), cameraBeforeEnd),
				`${fmt(cameraBeforeEnd)} → ${fmt(await cameraOf(tPage))}`,
			)

			// 7. Trainer guide
			console.log('7. An open trainer guide')
			await tPage.locator('[data-leitfaden]').click()
			await tPage.waitForSelector('[data-leitfaden-text]', { timeout: 8000 })
			const titleBefore = await tPage.locator('[data-leitfaden-titel]').textContent()
			await tPage.locator('[data-kurs-follow-all]').click()
			await tPage.waitForTimeout(FADE)
			const guideOnStage = await tPage.locator('[data-leitfaden-panel]').isVisible()
			await shot(tPage, 'trainer-guide-closed')
			await tPage.locator('.buehne-leiste [data-kurs-follow-all]').click()
			await tPage.waitForTimeout(FADE)
			const guideAfter = await tPage.locator('[data-leitfaden-panel]').isVisible()
			const titleAfter = await tPage.locator('[data-leitfaden-titel]').textContent()
			check.expect(
				'Open guide: closed on the stage, open again afterwards on the same slide',
				!guideOnStage && guideAfter && titleAfter === titleBefore,
				`stage ${guideOnStage ? 'visible' : 'closed'}, afterwards ${guideAfter ? 'open' : 'closed'} ("${titleBefore}" → "${titleAfter}")`,
			)
			await tPage.locator('[data-kurs-follow-all]').click()
			await tPage.waitForTimeout(FADE)
			const [guideWindow] = await Promise.all([
				tCtx.waitForEvent('page'),
				tPage.locator('[data-buehne-leitfaden]').click(),
			])
			guideWindow.on('pageerror', (e) => errors.push(`Guide window: ${e.message}`))
			await guideWindow.waitForLoadState()
			const guideWindowUrl = new URL(guideWindow.url()).pathname
			await tPage.locator('.buehne-leiste [data-kurs-follow-all]').click()
			await tPage.waitForTimeout(FADE)
			check.expect(
				'"Leitfaden im eigenen Fenster" opens /leitfaden; afterwards the panel in the board stays closed',
				guideWindowUrl === '/leitfaden' &&
					(await tPage.locator('[data-leitfaden-panel]').count()) === 0,
				`${guideWindowUrl}, panel ${await tPage.locator('[data-leitfaden-panel]').count()}`,
			)
			await guideWindow.close()
			await shot(tPage, 'trainer-after-end')

			// 8. Touch: a freelancer takes over on the iPad, phone
			console.log('8. Touch and narrow windows')
			const f = await openBoardWith(browser, stack, freelancer, {
				board: board.id,
				contextOptions: { viewport: IPAD, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
			})
			errors.push(...f.errors)
			const fPage = f.page
			await start(fPage)
			const coarse = await fPage.evaluate(() => matchMedia('(pointer: coarse)').matches)
			await fPage.locator('[data-kurs-follow-all]').tap()
			await fPage.waitForTimeout(FADE)
			const buttons = await fPage.locator('.board-nav button').evaluateAll((bs) =>
				bs.map((b) => {
					const r = b.getBoundingClientRect()
					return { w: r.width, h: r.height, n: b.getAttribute('aria-label') ?? b.className }
				}),
			)
			const tooSmall = buttons.filter((k) => k.h < 43.5 || k.w < 43.5)
			check.expect(
				`iPad (pointer: coarse ${coarse ? 'yes' : 'no'}): ${buttons.length} buttons of the bar at least 44 px`,
				coarse && buttons.length >= 7 && tooSmall.length === 0,
				tooSmall.length
					? tooSmall.map((k) => `${k.n} ${Math.round(k.w)}×${Math.round(k.h)}`).join(', ')
					: `smallest ${Math.round(Math.min(...buttons.map((k) => Math.min(k.w, k.h))))} px`,
			)
			await shot(fPage, 'ipad-touch')
			check.expect(
				"Takeover: the trainer's stage ends when the freelancer presents",
				(await tPage.locator('.buehne-leiste').count()) === 0,
				`${await tPage.locator('.buehne-leiste').count()} bar(s) at the trainer`,
			)
			await resize(fPage, PHONE)
			const phone = await fPage.evaluate(() => {
				const nav = document.querySelector('.board-nav')!.getBoundingClientRect()
				const pill = document
					.querySelector('.buehne-leiste [data-kurs-follow-all]')!
					.getBoundingClientRect()
				return {
					left: nav.left,
					right: nav.right,
					pill: pill.right,
					scroll: document.documentElement.scrollWidth,
				}
			})
			check.expect(
				'Phone 390 px: bar with the live pill in view, no sideways scrolling',
				phone.left >= 15 &&
					phone.right <= PHONE.width - 15 &&
					phone.pill <= phone.right &&
					phone.scroll <= PHONE.width,
				`bar ${Math.round(phone.left)}–${Math.round(phone.right)}, pill up to ${Math.round(phone.pill)}`,
			)
			await shot(fPage, 'phone')
			// Clean up: presenting off, timer back
			await fPage.locator('.buehne-leiste [data-kurs-follow-all]').tap()
			await tPage.evaluate(() => {
				const kurs = (window as unknown as DevWindow).__board!.kurs!
				kurs.setFollowUserId(null)
				kurs.setTimer(5 * 60 * 1000)
			})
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
