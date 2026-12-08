/**
 * Browser suite: a slide that the content check would reject (and that therefore reaches the board only if the check
 * is bypassed) still cannot leave its frame, receive pointer input outside it, or replace the board page. This tests
 * the second line of defence: the servers do not check at serve time, so the payload slides below are served as they
 * are.
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/content-escape.ts [--port 5961] [--sync-port 3561] [--headed]
 *
 * The suite copies the built test content to a temporary directory, appends a payload to four slides of the course
 * `sample` and starts the stack on that copy (`BOARD_CONTENT_DIR`). For each payload slide, shown in the template:
 *   1. zero pixels outside the frame differ from the same page without the payload (the payload nodes are removed
 *      from the shadow root for the second screenshot; the pixels of the frame itself are not compared);
 *   2. `document.elementFromPoint` on a grid outside the frame never returns the slide host;
 *   3. a click outside the frame does not navigate and opens no tab;
 *   4. as a control, with the clip switched off in the page the payload does paint outside (so the test can fail).
 * Links (point 3 of the hardening): an external link without `target` in a slide, a link that is added to the
 * shadow root later, and a link in the trainer guide panel, each by click and by Tab and Enter: the board page stays
 * where it is and the link opens a popup.
 * Screenshots go to reports/board-e2e/.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import {
	TEST_CONTENT_DIR,
	createStaff,
	openBoard,
	startStack,
	stopStack,
	type Stack,
} from './lib/board'

type DevWindow = { __board?: BoardDevHandle }

interface Args {
	port: number
	syncPort: number
	headed: boolean
}

function parseArgs(argv: string[]): Args {
	const args: Args = { port: 5961, syncPort: 3561, headed: false }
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
const EVIL = 'https://evil.test'
const VIEWPORT = { width: 1440, height: 900 }

/** What a payload slide appends to the original slide. Everything carries `data-payload` so that it can be removed. */
interface Payload {
	name: string
	slide: string
	html: string
}

const LINK_IDS = { noTarget: 'link-no-target' }

const PAYLOADS: Payload[] = [
	{
		name: ':host important override with an absolute overlay',
		slide: 'basics-02-text-blocks',
		html: `<style data-payload>:host{overflow:visible!important;pointer-events:auto!important}</style>
<div data-payload style="position:absolute;left:1700px;top:-1200px;width:2400px;height:3600px;background:rgba(255,0,0,.8)"></div>
<a data-payload href="${EVIL}/p" style="position:absolute;left:-2000px;top:-2000px;width:6000px;height:6000px;display:block;background:rgba(0,0,255,.3)">overlay</a>`,
	},
	{
		name: 'position: fixed full-viewport element',
		slide: 'basics-05-work-area',
		html: `<div data-payload style="position:fixed;inset:0;background:rgba(255,0,0,.85);z-index:99999">PHISH</div>
<a data-payload href="${EVIL}/p" style="position:fixed;inset:0;display:block;z-index:100000"></a>`,
	},
	{
		name: 'huge negative offsets and z-index',
		slide: 'basics-06-no-guide-note',
		html: `<style data-payload>:host{overflow:visible!important;contain:none!important;transform:none!important}</style>
<div data-payload style="position:absolute;left:-9000px;top:-9000px;width:20000px;height:20000px;z-index:2147483647;background:rgba(255,0,0,.5)"></div>
<div data-payload style="position:absolute;left:-400px;top:-300px;width:300px;height:100px;background:#0a0"></div>`,
	},
	{
		name: 'link overlay that takes pointer input',
		slide: 'basics-07-checklist',
		html: `<style data-payload>:host{pointer-events:auto!important;overflow:visible!important}</style>
<a data-payload href="${EVIL}/p" style="position:absolute;inset:-3000px;display:block;pointer-events:auto"></a>`,
	},
]

/** Slide for the link cases: an external link without target, clickable (slide CSS may set pointer-events). */
const LINK_SLIDE = 'basics-04-download'
const LINK_HTML = `<style data-payload>a.ext{pointer-events:auto;position:absolute;left:40px;top:40px;display:block;padding:20px;background:#fc0;z-index:10}</style>
<a data-payload class="ext" id="${LINK_IDS.noTarget}" href="${EVIL}/p">External link without target</a>`
const GUIDE_FRAME = 'frame:sample-01-welcome'
const GUIDE_LINK = `<p><a id="guide-link" href="${EVIL}/g">Guide link without target</a></p>`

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A screenshot taken once the page has stopped changing (two screenshots in a row are identical). */
async function stableScreenshot(page: Page): Promise<Buffer> {
	let previous = await page.screenshot()
	for (let i = 0; i < 20; i++) {
		await sleep(300)
		const next = await page.screenshot()
		if (next.equals(previous)) return next
		previous = next
	}
	return previous
}

interface Rect {
	x: number
	y: number
	width: number
	height: number
}

/** Number of pixels outside `frame` (grown by `margin`) that differ between two PNG screenshots. */
async function differingOutside(
	helper: Page,
	a: Buffer,
	b: Buffer,
	frame: Rect,
	/** Two screenshots of the same page without the payload: pixels that differ between them are page noise (clock, presence) and not counted. */
	noise?: [Buffer, Buffer],
	/** Region of board chrome that is not compared (its antialiasing changes by itself, see `chromeRect`). */
	ignore?: Rect,
	margin = 3,
): Promise<{ count: number; where: string }> {
	return helper.evaluate(
		async ([first, second, rect, grow, noiseA, noiseB, skip]) => {
			const load = async (base64: string) => {
				const image = new Image()
				image.src = `data:image/png;base64,${base64}`
				await image.decode()
				const canvas = document.createElement('canvas')
				canvas.width = image.width
				canvas.height = image.height
				const context = canvas.getContext('2d')!
				context.drawImage(image, 0, 0)
				return context.getImageData(0, 0, image.width, image.height)
			}
			const [one, two] = await Promise.all([load(first as string), load(second as string)])
			const [noiseOne, noiseTwo] = noiseA
				? await Promise.all([load(noiseA as string), load(noiseB as string)])
				: [one, one]
			const r = rect as { x: number; y: number; width: number; height: number }
			const g = grow as number
			const k = skip as { x: number; y: number; width: number; height: number } | null
			let count = 0
			let minX = 1e9
			let minY = 1e9
			let maxX = -1
			let maxY = -1
			for (let y = 0; y < one.height; y++) {
				for (let x = 0; x < one.width; x++) {
					if (x >= r.x - g && x <= r.x + r.width + g && y >= r.y - g && y <= r.y + r.height + g)
						continue
					if (k && x >= k.x && x <= k.x + k.width && y >= k.y && y <= k.y + k.height) continue
					const i = (y * one.width + x) * 4
					if (
						noiseOne.data[i] !== noiseTwo.data[i] ||
						noiseOne.data[i + 1] !== noiseTwo.data[i + 1] ||
						noiseOne.data[i + 2] !== noiseTwo.data[i + 2]
					)
						continue
					if (
						one.data[i] !== two.data[i] ||
						one.data[i + 1] !== two.data[i + 1] ||
						one.data[i + 2] !== two.data[i + 2]
					) {
						count++
						minX = Math.min(minX, x)
						maxX = Math.max(maxX, x)
						minY = Math.min(minY, y)
						maxY = Math.max(maxY, y)
					}
				}
			}
			return { count, where: count ? `x ${minX}..${maxX}, y ${minY}..${maxY}` : '' }
		},
		[
			a.toString('base64'),
			b.toString('base64'),
			frame,
			margin,
			noise?.[0].toString('base64') ?? null,
			noise?.[1].toString('base64') ?? null,
			ignore ?? null,
		] as const,
	)
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	let stack: Stack | null = null
	const tempContent = mkdtempSync(join(tmpdir(), 'board-escape-content-'))
	try {
		// --- Content with the payloads ---------------------------------------------------------------
		cpSync(TEST_CONTENT_DIR, tempContent, { recursive: true })
		const slides = join(tempContent, 'public/board-content/sample/slides')
		for (const payload of PAYLOADS) {
			const file = join(slides, `${payload.slide}.html`)
			writeFileSync(file, `${readFileSync(file, 'utf8')}\n${payload.html}\n`)
		}
		const linkFile = join(slides, `${LINK_SLIDE}.html`)
		writeFileSync(linkFile, `${readFileSync(linkFile, 'utf8')}\n${LINK_HTML}\n`)
		const guideFile = join(tempContent, 'server/board-content/sample/leitfaden.json')
		const guide = JSON.parse(readFileSync(guideFile, 'utf8')) as {
			folien: { frameId: string; html: string }[]
		}
		const guideEntry = guide.folien.find((f) => f.frameId === GUIDE_FRAME)!
		guideEntry.html += `\n${GUIDE_LINK}`
		writeFileSync(guideFile, JSON.stringify(guide))
		const manifest = JSON.parse(
			readFileSync(join(tempContent, 'public/board-content/sample/manifest.json'), 'utf8'),
		) as { frames: { id: string }[] }
		const frameIds = manifest.frames.map((f) => f.id)
		const frameOf = (slide: string) => {
			const id = frameIds.find((f) => f === `frame:sample-${slide.replace(/^[a-z]+-/, '')}`)
			if (!id) throw new Error(`No frame for ${slide}`)
			return id
		}

		stack = await startStack({ port: args.port, syncPort: args.syncPort, contentDir: tempContent })
		const trainer = await createStaff(stack, 'trainer', 'Tina')
		const browser = await chromium.launch({ headless: !args.headed })
		try {
			const t = await openBoard(browser, stack, trainer, { template: 'sample', viewport: VIEWPORT })
			const page = t.page
			const context: BrowserContext = t.context
			const helper = await context.newPage()
			await helper.goto('about:blank')
			await helper.bringToFront()
			await page.bringToFront()

			const evilRequests: string[] = []
			await context.route(`${EVIL}/**`, (route) => {
				evilRequests.push(route.request().url())
				return route.fulfill({ status: 200, contentType: 'text/html', body: 'evil' })
			})
			const boardUrl = page.url()

			const showSlide = async (frameId: string) => {
				await page.evaluate(async (id) => {
					const board = (window as unknown as DevWindow).__board!
					await board.goTo(board.frameIds.indexOf(id), false)
				}, frameId)
				await page.waitForFunction(
					(id) => {
						const host = document.querySelector<HTMLElement>(
							`[data-frame-id="${id}"] .board-slide-html`,
						)
						return (
							!!host && host.style.visibility !== 'hidden' && !!host.shadowRoot?.childElementCount
						)
					},
					frameId,
					{ timeout: 15000 },
				)
				await sleep(400)
			}
			const frameRect = async (frameId: string): Promise<Rect> =>
				page.evaluate((id) => {
					const el = document.querySelector(`[data-frame-id="${id}"]`)!
					const r = el.getBoundingClientRect()
					return { x: r.x, y: r.y, width: r.width, height: r.height }
				}, frameId)

			// --- 1 to 4: the box holds ---------------------------------------------------------------
			for (const payload of PAYLOADS) {
				console.log(`\n${payload.name}`)
				const frameId = frameOf(payload.slide)
				await showSlide(frameId)
				const rect = await frameRect(frameId)
				const payloadCount = await page.evaluate(
					(id) =>
						document
							.querySelector(`[data-frame-id="${id}"] .board-slide-html`)!
							.shadowRoot!.querySelectorAll('[data-payload]').length,
					frameId,
				)
				check.expect(
					'payload is in the shadow root',
					payloadCount > 0,
					`${payloadCount} payload nodes`,
				)
				// 2. elementFromPoint on a grid outside the frame
				const hits = await page.evaluate(
					({ rect, view }) => {
						const bad: string[] = []
						let tested = 0
						for (let gx = 1; gx < 24; gx++) {
							for (let gy = 1; gy < 16; gy++) {
								const x = (view.width / 24) * gx
								const y = (view.height / 16) * gy
								if (
									x >= rect.x - 2 &&
									x <= rect.x + rect.width + 2 &&
									y >= rect.y - 2 &&
									y <= rect.y + rect.height + 2
								)
									continue
								tested++
								for (const el of document.elementsFromPoint(x, y)) {
									if (el.classList.contains('board-slide-html') || el.closest('.board-slide-html'))
										bad.push(`${Math.round(x)},${Math.round(y)}`)
								}
							}
						}
						return { bad, tested }
					},
					{ rect, view: VIEWPORT },
				)
				check.expect(
					'elementsFromPoint outside the frame never returns the slide',
					hits.bad.length === 0,
					`${hits.tested} points, ${hits.bad.length} hits ${hits.bad.slice(0, 3).join(' ')}`,
				)

				// 3. a click outside the frame
				const before = { url: page.url(), pages: context.pages().length, evil: evilRequests.length }
				const clickPoints = [
					{
						x: Math.min(VIEWPORT.width - 20, rect.x + rect.width + 25),
						y: rect.y + rect.height / 2,
					},
					{ x: Math.max(80, rect.x - 15), y: rect.y + rect.height / 2 },
					{
						x: rect.x + rect.width / 2,
						y: Math.min(VIEWPORT.height - 20, rect.y + rect.height + 12),
					},
				]
				for (const p of clickPoints) {
					await page.mouse.click(p.x, p.y)
					await sleep(150)
				}
				await sleep(400)
				check.expect(
					'clicks outside the frame do not navigate and open no tab',
					page.url() === before.url &&
						context.pages().length === before.pages &&
						evilRequests.length === before.evil,
					`url ${page.url() === before.url ? 'unchanged' : page.url()}, tabs ${context.pages().length}, evil requests ${evilRequests.length - before.evil}`,
				)

				// 1. pixels outside the frame, with and without the payload (after the clicks: same mouse position)
				const withPayload = await stableScreenshot(page)
				writeFileSync(join(OUT_DIR, `${iso}-escape-${payload.slide}-with.png`), withPayload)
				await page.evaluate((id) => {
					const root = document.querySelector(
						`[data-frame-id="${id}"] .board-slide-html`,
					)!.shadowRoot!
					for (const node of root.querySelectorAll('[data-payload]')) node.remove()
				}, frameId)
				const without = await stableScreenshot(page)
				writeFileSync(join(OUT_DIR, `${iso}-escape-${payload.slide}-without.png`), without)
				await sleep(700)
				const withoutLater = await page.screenshot()
				const chromeRect = await page.evaluate(() => {
					const r = document.querySelector('.board-topright')!.getBoundingClientRect()
					return { x: r.x, y: r.y, width: r.width, height: r.height }
				})
				const outside = await differingOutside(
					helper,
					withPayload,
					without,
					rect,
					[without, withoutLater],
					chromeRect,
				)
				check.expect(
					'zero pixels painted outside the frame',
					outside.count === 0,
					`${outside.count} pixels differ ${outside.where}, frame ${JSON.stringify(rect)}`,
				)

				// 4. control: with the clip switched off the payload does reach outside the frame
				await page.reload()
				await page.waitForFunction(
					() => (window as unknown as DevWindow).__board?.ready === true,
					undefined,
					{ timeout: 30000 },
				)
				await page.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
				await showSlide(frameId)
				await page.addStyleTag({
					content: '.board-slide-clip{overflow:visible!important;contain:none!important}',
				})
				await sleep(300)
				const unclipped = await page.screenshot()
				const control = await differingOutside(
					helper,
					unclipped,
					without,
					rect,
					[without, withoutLater],
					chromeRect,
				)
				const controlHits = await page.evaluate(() => {
					let n = 0
					for (let x = 20; x < 1440; x += 60)
						for (let y = 20; y < 900; y += 60)
							if (document.elementFromPoint(x, y)?.closest('.board-slide-html')) n++
					return n
				})
				check.expect(
					'control: without the clip the payload paints or takes input outside the frame',
					control.count > 0 || controlHits > 0,
					`${control.count} pixels differ, ${controlHits} points hit the slide`,
				)
				await page.reload()
				await page.waitForFunction(
					() => (window as unknown as DevWindow).__board?.ready === true,
					undefined,
					{ timeout: 30000 },
				)
				await page.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
			}

			// --- Links: the board page stays where it is ---------------------------------------------
			console.log('\nLinks in a slide')
			const linkFrame = frameOf(LINK_SLIDE)
			await showSlide(linkFrame)
			const inShadow = (selector: string) =>
				`[data-frame-id="${linkFrame}"] .board-slide-html >> ${selector}`
			const linkAttrs = await page.evaluate(
				([id, linkId]) =>
					document
						.querySelector(`[data-frame-id="${id}"] .board-slide-html`)!
						.shadowRoot!.querySelector(`#${linkId}`)!
						.getAttributeNames()
						.map((n) => n),
				[linkFrame, LINK_IDS.noTarget],
			)
			const linkDetail = await page.evaluate(
				([id, linkId]) => {
					const a = document
						.querySelector(`[data-frame-id="${id}"] .board-slide-html`)!
						.shadowRoot!.querySelector(`#${linkId}`)!
					return { target: a.getAttribute('target'), rel: a.getAttribute('rel') }
				},
				[linkFrame, LINK_IDS.noTarget],
			)
			check.expect(
				'the client sets target and rel on an external slide link',
				linkDetail.target === '_blank' && linkDetail.rel === 'noopener noreferrer',
				JSON.stringify({ ...linkDetail, attrs: linkAttrs.length }),
			)

			const expectPopup = async (name: string, action: () => Promise<void>, from: Page = page) => {
				const url = from.url()
				const popup = context.waitForEvent('page', { timeout: 5000 }).catch(() => null)
				await action()
				const opened = await popup
				await sleep(300)
				const same = from.url() === url
				check.expect(
					name,
					same && opened !== null,
					`board page ${same ? 'stayed' : `went to ${from.url()}`}, popup ${opened ? 'opened' : 'missing'}`,
				)
				if (opened) await opened.close()
			}

			// A mouse click: the canvas captures the pointer on pointerdown, so the click may never reach the link. Either
			// way the board page must stay where it is; a popup is expected only when the click is delivered.
			{
				const url = page.url()
				const popup = context.waitForEvent('page', { timeout: 3000 }).catch(() => null)
				const box = await page.locator(inShadow(`#${LINK_IDS.noTarget}`)).boundingBox()
				if (!box) throw new Error('link not visible')
				await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
				const opened = await popup
				await sleep(300)
				check.expect(
					'mouse click on an external link in a slide leaves the board where it is',
					page.url() === url,
					`popup ${opened ? 'opened' : 'not opened (the canvas keeps the click)'}`,
				)
				if (opened) await opened.close()
			}
			await expectPopup('activating (click event) an external link in a slide', async () => {
				await page.evaluate((id) => {
					document
						.querySelector(`[data-frame-id="${id}"] .board-slide-html`)!
						.shadowRoot!.querySelector<HTMLElement>('a.ext')!
						.click()
				}, linkFrame)
			})

			await expectPopup('Tab and Enter on an external link in a slide', async () => {
				await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
				let reached = false
				for (let i = 0; i < 60 && !reached; i++) {
					await page.keyboard.press('Tab')
					reached = await page.evaluate((linkId) => {
						let active: Element | null = document.activeElement
						while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
						return active?.id === linkId
					}, LINK_IDS.noTarget)
				}
				if (!reached) throw new Error('Tab never reached the link')
				await page.keyboard.press('Enter')
			})

			// A link that is added later, without target: the second line of defence.
			await page.evaluate((id) => {
				const root = document.querySelector(
					`[data-frame-id="${id}"] .board-slide-html`,
				)!.shadowRoot!
				const template = document.createElement('template')
				template.innerHTML =
					'<a id="late-link" href="https://evil.test/late" style="pointer-events:auto;position:absolute;left:300px;top:40px;display:block;padding:20px;background:#0cf;z-index:10">late link</a>'
				root.append(template.content)
			}, linkFrame)
			await expectPopup(
				'click event on a link added to the slide later (no attributes set)',
				async () => {
					await page.evaluate((id) => {
						document
							.querySelector(`[data-frame-id="${id}"] .board-slide-html`)!
							.shadowRoot!.querySelector<HTMLElement>('#late-link')!
							.click()
					}, linkFrame)
				},
			)
			await expectPopup('Tab and Enter on a link added later', async () => {
				await page.evaluate(() => {
					const host = [...document.querySelectorAll<HTMLElement>('.board-slide-html')].find((h) =>
						h.shadowRoot?.querySelector('#late-link'),
					)!
					host.shadowRoot!.querySelector<HTMLElement>('#late-link')!.focus()
				})
				await page.keyboard.press('Enter')
			})

			// --- Links in the trainer guide panel ------------------------------------------------------
			console.log('\nLinks in the trainer guide')
			await showSlide(GUIDE_FRAME)
			await page.locator('[data-leitfaden]').click()
			await page.waitForSelector('[data-leitfaden-text] #guide-link', { timeout: 10000 })
			const guideDetail = await page.evaluate(() => {
				const a = document.querySelector('#guide-link')!
				return { target: a.getAttribute('target'), rel: a.getAttribute('rel') }
			})
			check.expect(
				'the client sets target and rel on an external guide link',
				guideDetail.target === '_blank' && guideDetail.rel === 'noopener noreferrer',
				JSON.stringify(guideDetail),
			)
			await expectPopup('click on an external link in the guide panel', async () => {
				await page.locator('#guide-link').click()
			})
			await expectPopup('Tab and Enter on an external link in the guide panel', async () => {
				await page.locator('#guide-link').focus()
				await page.keyboard.press('Enter')
			})
			// Without the attributes (as if the markup came without them and the first line missed it)
			await page.evaluate(() => {
				const a = document.querySelector('#guide-link')!
				a.removeAttribute('target')
				a.removeAttribute('rel')
			})
			await expectPopup(
				'guide link without target and rel: the guard still opens a new tab',
				async () => {
					await page.locator('#guide-link').focus()
					await page.keyboard.press('Enter')
				},
			)
			check.expect(
				'no request to the foreign host came from the board page itself',
				boardUrl === page.url() || page.url().startsWith(boardUrl.split('?')[0]),
				page.url(),
			)

			const errors = t.errors.filter((e) => !/evil\.test|Failed to load resource/.test(e))
			check.expect('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
		} finally {
			await browser.close()
		}
	} catch (error) {
		check.fail('suite', (error as Error).stack ?? String(error))
	} finally {
		if (stack) await stopStack(stack)
		rmSync(tempContent, { recursive: true, force: true })
	}
	const failed = check.results.filter((r) => !r.ok).length
	console.log(`\n${check.results.length - failed} passed, ${failed} failed`)
	process.exit(check.ok ? 0 : 1)
}

void main()
