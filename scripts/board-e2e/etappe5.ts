/**
 * Browser end-to-end test, stage 5 (tools, media, text toolbar) of the board: a trainer and a guest on one course
 * board of the test course `sample` (tests/content/).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/etappe5.ts [--port 5853] [--sync-port 3453] [--headed]
 *
 * It starts its own sync server and Vite dev server on a temporary data directory and the test content root
 * (scripts/board-e2e/lib/board.ts), and stops them at the end. The trainer opens the course board, the guest joins
 * through the group link. Checks:
 *   1. Place a note and type at once: "Hello" stays "Hello" (regression: first letter)
 *   2. The guest draws with the pen, the trainer sees the finished stroke
 *   3. Drag a rectangle, double click, type text: the trainer sees the shape with text
 *   4. An arrow between two notes docks to both; the guest moves a note, the arrow follows at the trainer
 *   5. An image pasted from the clipboard is uploaded, the trainer sees it (loaded through the asset route)
 *   6. The trainer's laser shows as a trail at the guest; the guest has no laser tool
 *   7. The context bar (colour chip and palette) colours the selected note; the text toolbar shows while editing
 *   8. PDF: the guest pastes one (PDF for everyone), both see the viewer, page 1 is rendered, paging arrives
 *   9. The trainer hides the slide: the guest can no longer select its shapes with a selection rectangle
 * Screenshots to reports/board-e2e/<time>-e5-*.png. Exit code 1 on failure.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import type { BoardContentManifest } from '../../src/board/content/types'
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
	const args: Args = { port: 5853, syncPort: 3453, headed: false }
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
/** Slide the checks run on: the empty work area of the test course. */
const FRAME_TITLE = 'Work area'
const GUEST_NAME = 'Gina Guest'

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

interface ShapeInfo {
	id: string
	type: string
	parentId: string | null
	x: number
	y: number
	props: Record<string, unknown>
	text: string
}

/** Shapes of the page through the dev handle, with the visible text in the DOM. */
async function shapes(page: Page): Promise<ShapeInfo[]> {
	return page.evaluate(() => {
		const editor = (window as unknown as DevWindow).__board!.editor
		return editor.getPageShapes().map((s) => ({
			id: s.id,
			type: s.type,
			parentId: s.parentId,
			x: s.x,
			y: s.y,
			props: JSON.parse(JSON.stringify(s.props)) as Record<string, unknown>,
			text: document.querySelector(`[data-shape-id="${s.id}"] .board-rich-text`)?.textContent ?? '',
		}))
	})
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
			throw new Error(`Timeout: ${label} (last ${JSON.stringify(value).slice(0, 400)})`)
		}
		await sleep(100)
		value = await probe()
	}
	return value
}

/** Screen point of a page point. */
async function toScreen(page: Page, p: { x: number; y: number }) {
	return page.evaluate((pt) => {
		const { camera } = (window as unknown as DevWindow).__board!.controller
		return { x: (pt.x - camera.x) * camera.z, y: (pt.y - camera.y) * camera.z }
	}, p)
}

/** Smallest PDF with two text pages ("Page 1", "Page 2"), cross references computed correctly. */
function twoPagePdf(): string {
	const content = (n: number) => `BT /F1 48 Tf 80 130 Td (Page ${n}) Tj ET`
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
		`<< /Length ${content(1).length} >>\nstream\n${content(1)}\nendstream`,
		`<< /Length ${content(2).length} >>\nstream\n${content(2)}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	]
	let pdf = '%PDF-1.4\n'
	const offsets: number[] = []
	objects.forEach((body, i) => {
		offsets.push(pdf.length)
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
	})
	const xref = pdf.length
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
	for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
	return pdf
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const check = new Check()
	const errors: string[] = []
	const manifest = JSON.parse(
		readFileSync(join(TEST_CONTENT_DIR, `public/board-content/${COURSE}/manifest.json`), 'utf8'),
	) as BoardContentManifest
	const frameIndex = manifest.frames.findIndex((f) => f.titel === FRAME_TITLE)
	if (frameIndex < 0) throw new Error(`Slide "${FRAME_TITLE}" is not in the manifest of ${COURSE}`)
	let stack: Stack | null = null

	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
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
			const aPage = g.page
			for (const page of [tPage, aPage]) {
				await page.evaluate(
					(i) => (window as unknown as DevWindow).__board!.goTo(i, false),
					frameIndex,
				)
				await page.waitForTimeout(300)
			}
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-e5-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameId = await aPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.frameIds[i],
				frameIndex,
			)
			const box = (await aPage.locator(`[data-frame-id="${frameId}"]`).boundingBox())!
			const at = (fx: number, fy: number) => ({
				x: box.x + box.width * fx,
				y: box.y + box.height * fy,
			})
			const ofType = async (page: Page, type: string) =>
				(await shapes(page)).filter((s) => s.type === type)

			// 1. Place a note and type at once (no waiting for the focus).
			console.log('1. Place a note and type at once')
			await aPage.keyboard.press('n')
			const n1 = at(0.15, 0.3)
			await aPage.mouse.click(n1.x, n1.y)
			await aPage.keyboard.type('Hello')
			await aPage.keyboard.press('Escape')
			const typed = await waitFor(
				'Note text at the trainer',
				() => ofType(tPage, 'note'),
				(n) => n.length === 1 && n[0].text !== '',
			).catch((e: Error) => e)
			if (typed instanceof Error) check.fail('First letter is kept', typed.message)
			else check.expect('First letter is kept', typed[0].text === 'Hello', typed[0].text)
			const noteA = typed instanceof Error ? '' : typed[0].id

			// 2. Pen
			console.log('2. Draw')
			await aPage.keyboard.press('d')
			const d0 = at(0.15, 0.6)
			await aPage.mouse.move(d0.x, d0.y)
			await aPage.mouse.down()
			for (let i = 1; i <= 30; i++) {
				await aPage.mouse.move(d0.x + i * 6, d0.y + Math.sin(i / 3) * 30, { steps: 2 })
			}
			await aPage.mouse.up()
			const strokes = await waitFor(
				'Stroke at the trainer',
				() => ofType(tPage, 'draw'),
				(s) => s.length === 1 && s[0].props.isComplete === true,
			).catch((e: Error) => e)
			if (strokes instanceof Error) check.fail('Trainer sees the stroke', strokes.message)
			else {
				const points = (strokes[0].props.points as number[]).length / 2
				const path = await tPage
					.locator(`[data-shape-id="${strokes[0].id}"] path`)
					.getAttribute('d')
				check.expect(
					'Trainer sees the stroke',
					points >= 20 && (path?.length ?? 0) > 50 && strokes[0].parentId === frameId,
					`${points} points, path ${path?.length ?? 0} characters, in the frame`,
				)
			}
			await shot(tPage, '2-trainer-stroke')

			// 3. Rectangle with text
			console.log('3. Shape with text')
			await aPage.keyboard.press('r')
			const r0 = at(0.4, 0.55)
			const r1 = at(0.6, 0.8)
			await aPage.mouse.move(r0.x, r0.y)
			await aPage.mouse.down()
			await aPage.mouse.move(r1.x, r1.y, { steps: 6 })
			await aPage.mouse.up()
			await aPage.mouse.dblclick((r0.x + r1.x) / 2, (r0.y + r1.y) / 2)
			await aPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await aPage.keyboard.type('Box')
			const toolbar = await aPage.locator('[data-testid="text-toolbar"]').isVisible()
			check.expect('Text toolbar visible while editing', toolbar, String(toolbar))
			await shot(aPage, '3-guest-edit-shape')
			await aPage.keyboard.press('Escape')
			const geos = await waitFor(
				'Shape with text at the trainer',
				() => ofType(tPage, 'geo'),
				(s) => s.length === 1 && s[0].text === 'Box',
			).catch((e: Error) => e)
			if (geos instanceof Error) check.fail('Trainer sees the shape with text', geos.message)
			else check.pass('Trainer sees the shape with text', `${geos[0].props.w}×${geos[0].props.h}`)
			await shot(tPage, '3-trainer-shape')

			// 4. Arrow between two notes; move a note, the arrow follows at the trainer
			console.log('4. Arrow between two notes')
			await aPage.keyboard.press('n')
			const n2 = at(0.8, 0.3)
			await aPage.mouse.click(n2.x, n2.y)
			await aPage.keyboard.type('Target')
			await aPage.keyboard.press('Escape')
			const notes = await waitFor(
				'two notes',
				() => ofType(aPage, 'note'),
				(n) => n.length === 2,
			)
			const noteB = notes.find((n) => n.id !== noteA)!.id
			await aPage.keyboard.press('a')
			await aPage.mouse.move(n1.x, n1.y)
			await aPage.mouse.down()
			await aPage.mouse.move(n2.x, n2.y, { steps: 10 })
			await aPage.mouse.up()
			// Dragging runs through the preview (store at most every 100 ms, final state on release): the trainer first
			// receives intermediate states with a free end; wait for the final state (docked end).
			const arrows = await waitFor(
				'Arrow at the trainer',
				() => ofType(tPage, 'arrow'),
				(a) =>
					a.length === 1 &&
					typeof (a[0].props.end as { boundShapeId?: unknown }).boundShapeId === 'string',
			).catch((e: Error) => e)
			if (arrows instanceof Error) check.fail('Arrow docks to both notes', arrows.message)
			else {
				const { start, end } = arrows[0].props as Record<string, { boundShapeId?: string }>
				check.expect(
					'Arrow docks to both notes',
					start.boundShapeId === noteA && end.boundShapeId === noteB,
					`${start.boundShapeId} → ${end.boundShapeId}`,
				)
			}
			const arrowId = arrows instanceof Error ? '' : arrows[0].id
			const terminals = (page: Page) =>
				page.evaluate((id) => {
					const editor = (window as unknown as DevWindow).__board!.editor
					const arrow = editor.getShape(id)
					return arrow?.type === 'arrow' ? editor.getArrowTerminals(arrow) : null
				}, arrowId)
			const before = await terminals(tPage)
			const arrowBoxBefore = await tPage.locator(`[data-shape-id="${arrowId}"]`).boundingBox()
			// The guest moves note B down (the select tool is active after the arrow).
			await aPage.mouse.move(n2.x, n2.y)
			await aPage.mouse.down()
			await aPage.mouse.move(n2.x, n2.y + box.height * 0.35, { steps: 8 })
			await aPage.mouse.up()
			const after = await waitFor(
				'Arrow end follows at the trainer',
				() => terminals(tPage),
				(a) => !!a && !!before && a.end.y > before.end.y + 200,
			).catch((e: Error) => e)
			const arrowBoxAfter = await tPage.locator(`[data-shape-id="${arrowId}"]`).boundingBox()
			if (after instanceof Error || !after || !before) {
				check.fail('Arrow follows the moved note at the trainer', String(after))
			} else {
				check.expect(
					'Arrow follows the moved note at the trainer',
					(arrowBoxAfter?.height ?? 0) > (arrowBoxBefore?.height ?? 0) + 50,
					`end y ${Math.round(before.end.y)} → ${Math.round(after.end.y)}, box ${Math.round(arrowBoxBefore?.height ?? 0)} → ${Math.round(arrowBoxAfter?.height ?? 0)} px tall`,
				)
			}
			await shot(tPage, '4-trainer-arrow-follows')

			// 5. Image by paste
			console.log('5. Image by paste')
			await aPage.keyboard.press('Escape')
			await aPage.mouse.move(at(0.85, 0.75).x, at(0.85, 0.75).y)
			await aPage.evaluate(async () => {
				const canvas = document.createElement('canvas')
				canvas.width = 320
				canvas.height = 160
				const ctx = canvas.getContext('2d')!
				ctx.fillStyle = '#87cdcb'
				ctx.fillRect(0, 0, 320, 160)
				ctx.fillStyle = '#db73a6'
				ctx.fillRect(40, 40, 240, 80)
				ctx.fillStyle = '#212121'
				ctx.font = 'bold 40px sans-serif'
				ctx.fillText('E2E', 120, 95)
				const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'))
				const data = new DataTransfer()
				data.items.add(new File([blob], 'image.png', { type: 'image/png' }))
				document.dispatchEvent(
					new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
				)
			})
			const images = await waitFor(
				'Image at the trainer',
				() => ofType(tPage, 'image'),
				(i) => i.length === 1,
			).catch((e: Error) => e)
			if (images instanceof Error) check.fail('Trainer sees the pasted image', images.message)
			else {
				const img = images[0]
				const loaded = await waitFor(
					'Image loaded',
					() =>
						tPage
							.locator(`[data-shape-id="${img.id}"] img`)
							.evaluate((el) => (el as HTMLImageElement).naturalWidth),
					(w) => w === 320,
				).catch(() => 0)
				const src = String(img.props.src)
				check.expect(
					'Trainer sees the pasted image',
					loaded === 320 &&
						src.startsWith(`/board/assets/${board.id}/`) &&
						Math.abs((img.props.w as number) / (img.props.h as number) - 2) < 0.01,
					`${src.slice(0, 48)}…, natural width ${loaded}`,
				)
			}
			await shot(tPage, '5-trainer-image')

			// 6. The trainer's laser at the guest
			console.log('6. Laser')
			const laserButton = await aPage.locator('[data-tool="laser"]').count()
			check.expect('Guest has no laser tool', laserButton === 0, `${laserButton} buttons`)
			await tPage.keyboard.press('k')
			const l0 = at(0.3, 0.45)
			await tPage.mouse.move(l0.x, l0.y)
			await tPage.mouse.down()
			const laserPixels = aPage.evaluate(
				() =>
					new Promise<number>((resolve) => {
						let best = 0
						const startAt = performance.now()
						const sample = () => {
							const canvas = document.querySelector<HTMLCanvasElement>('.board-laser')
							const ctx = canvas?.getContext('2d')
							if (canvas && ctx && canvas.width > 0) {
								const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
								let n = 0
								for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++
								best = Math.max(best, n)
							}
							if (performance.now() - startAt < 1500) requestAnimationFrame(sample)
							else resolve(best)
						}
						sample()
					}),
			)
			for (let i = 1; i <= 25; i++) {
				await tPage.mouse.move(l0.x + i * 14, l0.y + Math.cos(i / 4) * 40, { steps: 2 })
				await sleep(16)
			}
			await shot(aPage, '6-guest-sees-laser')
			const diag = {
				trainer: await tPage.evaluate(() => {
					const editor = (window as unknown as DevWindow).__board!.editor
					return {
						tool: editor.state.toolId,
						role: editor.me?.role,
						local: editor.getLive().laser.length,
						presence: editor.presence?.getLocal().laser?.points.length ?? 0,
					}
				}),
				guest: await aPage.evaluate(() => {
					const peers = (window as unknown as DevWindow).__board!.editor.presence?.getPeers() ?? []
					return peers.map((p) => ({
						name: p.user.name,
						cursor: !!p.cursor,
						laser: p.laser?.points.length ?? 0,
					}))
				}),
			}
			console.log(`    Laser diagnosis: ${JSON.stringify(diag)}`)
			await tPage.mouse.up()
			const pixels = await laserPixels
			check.expect('Guest sees the trainer laser trail', pixels > 200, `${pixels} pixels`)
			await tPage.keyboard.press('v')

			// 7. The context bar colours the selected note
			console.log('7. Context bar')
			await aPage.keyboard.press('v')
			const nA = await toScreen(
				aPage,
				await aPage.evaluate((id) => {
					const editor = (window as unknown as DevWindow).__board!.editor
					const b = editor.getPageBounds(editor.getShape(id)!)
					return { x: b.x + b.w / 2, y: b.y + b.h / 2 }
				}, noteA),
			)
			await aPage.mouse.click(nA.x, nA.y)
			// Context bar above the selection (like Miro): the colour chip opens the palette
			await aPage.locator('.board-context-bar [data-style="color"]').click()
			await aPage.locator('.board-context-bar [data-color="light-violet"]').click()
			const colored = await waitFor(
				'Note colour at the trainer',
				() => shapes(tPage),
				(s) => s.find((x) => x.id === noteA)?.props.color === 'light-violet',
			).catch((e: Error) => e)
			check.expect(
				'Context bar colours the selected note (at the trainer too)',
				!(colored instanceof Error),
				colored instanceof Error ? colored.message : 'light-violet',
			)
			await shot(aPage, '7-guest-context-bar')

			// 8. PDF: the guest creates it too; paging at the trainer arrives at the guest
			console.log('8. PDF viewer')
			const pastePdf = (page: Page) =>
				page.evaluate((text) => {
					const data = new DataTransfer()
					data.items.add(new File([text], 'script.pdf', { type: 'application/pdf' }))
					document.dispatchEvent(
						new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
					)
				}, twoPagePdf())
			await aPage.keyboard.press('Escape')
			const p0 = at(0.75, 0.25)
			await aPage.mouse.move(p0.x, p0.y)
			await pastePdf(aPage)
			const pdfs = await waitFor(
				'PDF at the guest',
				() => ofType(aPage, 'pdf-viewer'),
				(p) => p.length === 1,
			).catch((e: Error) => e)
			if (pdfs instanceof Error)
				check.fail('Guest creates a PDF viewer (allowed for everyone)', pdfs.message)
			else {
				const id = pdfs[0].id
				const pageLabel = (page: Page) =>
					page
						.locator(`[data-shape-id="${id}"] [data-testid="pdf-page"]`)
						.textContent()
						.then((text) => text?.replace(/\s+/g, ' ').trim() ?? '')
				/** Width of the rendered page image of page `n` (0 = not there yet). */
				const rendered = (page: Page, n: number) =>
					page
						.locator(`[data-shape-id="${id}"] .board-pdf-page img[data-page="${n}"]`)
						.evaluate((el) => (el as HTMLImageElement).naturalWidth)
						.catch(() => 0)
				const first = await waitFor(
					'Page 1 rendered',
					async () => ({ label: await pageLabel(aPage), width: await rendered(aPage, 1) }),
					(v) => v.label === '1 / 2' && v.width > 0,
					15000,
				).catch((e: Error) => e)
				check.expect(
					'PDF page 1 is rendered at the guest (pdf.js)',
					!(first instanceof Error),
					first instanceof Error ? first.message : `${first.label}, ${first.width} px wide`,
				)
				await tPage.locator(`[data-shape-id="${id}"] button[aria-label="Nächste Seite"]`).click()
				const second = await waitFor(
					'Page 2 at the guest',
					async () => ({ label: await pageLabel(aPage), width: await rendered(aPage, 2) }),
					(v) => v.label === '2 / 2' && v.width > 0,
					15000,
				).catch((e: Error) => e)
				check.expect(
					'Paging at the trainer arrives at the guest',
					!(second instanceof Error),
					second instanceof Error ? second.message : second.label,
				)
				await shot(aPage, '8-guest-pdf-page-2')
			}

			// 9. Hidden slide: the guest can no longer select its shapes
			console.log('9. Hidden slide')
			await aPage.keyboard.press('Escape')
			await tPage.evaluate((id) => {
				;(window as unknown as DevWindow).__board!.kurs!.setHidden(id, true)
			}, frameId)
			await waitFor(
				'Slide hidden at the guest',
				() =>
					aPage.evaluate(
						(id) => (window as unknown as DevWindow).__board!.kurs!.getHiddenIds().includes(id),
						frameId,
					),
				(v) => v,
			)
			// Selection rectangle from outside the slide across it (the cover catches only clicks on it).
			await aPage.mouse.move(box.x - 30, box.y - 20)
			await aPage.mouse.down()
			await aPage.mouse.move(box.x + box.width + 10, box.y + box.height + 10, { steps: 8 })
			await aPage.mouse.up()
			const selected = await aPage.evaluate(() => {
				const editor = (window as unknown as DevWindow).__board!.editor
				const byBrush = editor.state.selectedIds.length
				editor.select(editor.getPageShapes().map((s) => s.id))
				return {
					byBrush,
					bySelect: editor.state.selectedIds.length,
					total: editor.getPageShapes().length,
				}
			})
			check.expect(
				'Shapes of the hidden slide cannot be selected by the guest',
				selected.byBrush === 0 && selected.bySelect === 0 && selected.total > 0,
				`rectangle ${selected.byBrush}, direct ${selected.bySelect} of ${selected.total}`,
			)
			await shot(aPage, '9-guest-hidden')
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
