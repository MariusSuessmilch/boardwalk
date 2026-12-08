/**
 * Browser end-to-end test, stage 3 (operation) of the board: a trainer and a guest on one course board of the test
 * course `sample` (tests/content/).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/etappe3.ts [--port 5851] [--sync-port 3451] [--headed]
 *
 * It starts its own sync server and Vite dev server on a temporary data directory and the test content root
 * (scripts/board-e2e/lib/board.ts), and stops them at the end. The trainer opens the course board, the guest joins
 * through the group link. Checks:
 *   1. The guest creates a note in a frame, the trainer sees it in the same place (store and screen)
 *   2. The trainer sees the guest's pointer with the name
 *   3. Rich text (bold) from editing at the guest reaches the trainer
 *   4. Undo at the guest reverts only the guest's changes, the trainer's note stays
 * Screenshots to reports/board-e2e/<time>-*.png. Exit code 1 on failure.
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
	const args: Args = { port: 5851, syncPort: 3451, headed: false }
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
	get ok() {
		return this.results.every((r) => r.ok)
	}
}

interface ShapeInfo {
	id: string
	parentId: string | null
	x: number
	y: number
	text: string
	html: string
	authorName?: string
}

/** Notes in the store of the page (through the dev handle). */
async function notes(page: Page): Promise<ShapeInfo[]> {
	return page.evaluate(() => {
		const editor = (window as unknown as DevWindow).__board!.editor
		return editor
			.getPageShapes()
			.filter((s) => s.type === 'note')
			.map((s) => {
				const el = document.querySelector(`[data-shape-id="${s.id}"] .board-rich-text`)
				return {
					id: s.id,
					parentId: s.parentId,
					x: s.x,
					y: s.y,
					text: el?.textContent ?? '',
					html: el?.innerHTML ?? '',
					authorName: s.meta.authorName,
				}
			})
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
			throw new Error(`Timeout: ${label} (last ${JSON.stringify(value).slice(0, 300)})`)
		}
		await sleep(100)
		value = await probe()
	}
	return value
}

/** Goes to the slide the checks run on. */
async function goToFrame(page: Page, index: number) {
	await page.evaluate((i) => (window as unknown as DevWindow).__board!.goTo(i, false), index)
	await page.waitForTimeout(300)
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
			await goToFrame(tPage, frameIndex)
			await goToFrame(aPage, frameIndex)
			const shot = async (page: Page, name: string) => {
				const path = join(OUT_DIR, `${iso}-${name}.png`)
				await page.screenshot({ path })
				console.log(`    Screenshot: ${path}`)
			}
			const frameId = await aPage.evaluate(
				(i) => (window as unknown as DevWindow).__board!.frameIds[i],
				frameIndex,
			)
			const frameBox = (await aPage.locator(`[data-frame-id="${frameId}"]`).boundingBox())!

			// 1. The guest creates a note in the frame.
			console.log('1. Create a note in the frame')
			await aPage.keyboard.press('n')
			const at = { x: frameBox.x + frameBox.width * 0.3, y: frameBox.y + frameBox.height * 0.4 }
			await aPage.mouse.click(at.x, at.y)
			await aPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await aPage.keyboard.type('Hello from the guest')
			await aPage.keyboard.press('Escape')
			const [mine] = await waitFor(
				'Note at the guest',
				() => notes(aPage),
				(n) => n.length === 1 && n[0].text === 'Hello from the guest',
			)
			const [seen] = await waitFor(
				'Note at the trainer',
				() => notes(tPage),
				(n) => n.length === 1 && n[0].text === 'Hello from the guest',
			)
			const sameStore =
				seen.id === mine.id &&
				seen.parentId === frameId &&
				Math.abs(seen.x - mine.x) < 1e-6 &&
				Math.abs(seen.y - mine.y) < 1e-6
			if (sameStore) check.pass('Trainer sees the note in the frame', `parent ${frameId}`)
			else check.fail('Trainer sees the note in the frame', JSON.stringify({ mine, seen }))
			if (seen.authorName === GUEST_NAME) check.pass('Author label = guest (server identity)')
			else check.fail('Author label = guest', String(seen.authorName))
			const rectA = (await aPage.locator(`[data-shape-id="${mine.id}"]`).boundingBox())!
			const rectT = (await tPage.locator(`[data-shape-id="${mine.id}"]`).boundingBox())!
			const delta = Math.max(
				Math.abs(rectA.x - rectT.x),
				Math.abs(rectA.y - rectT.y),
				Math.abs(rectA.width - rectT.width),
			)
			if (delta < 1) check.pass('Same place on the screen', `deviation ${delta.toFixed(2)} px`)
			else check.fail('Same place on the screen', JSON.stringify({ rectA, rectT }))
			await shot(aPage, '1-guest-note')
			await shot(tPage, '1-trainer-sees-note')

			// 2. The guest's pointer at the trainer.
			console.log('2. Pointer with name')
			const cursorAt = {
				x: frameBox.x + frameBox.width * 0.65,
				y: frameBox.y + frameBox.height * 0.55,
			}
			await aPage.mouse.move(cursorAt.x - 40, cursorAt.y - 20)
			await aPage.mouse.move(cursorAt.x, cursorAt.y, { steps: 5 })
			const cursor = tPage.locator('.board-cursor', { hasText: GUEST_NAME })
			await cursor.waitFor({ timeout: 5000 })
			const cursorPos = await waitFor(
				'Pointer at the place',
				async () => (await cursor.boundingBox())!,
				(b) => Math.abs(b.x - cursorAt.x) < 4 && Math.abs(b.y - cursorAt.y) < 4,
			).catch((e: Error) => e)
			if (cursorPos instanceof Error)
				check.fail('Trainer sees the pointer with name', cursorPos.message)
			else
				check.pass(
					'Trainer sees the pointer with name',
					`at ${Math.round(cursorPos.x)},${Math.round(cursorPos.y)}`,
				)
			await shot(tPage, '2-trainer-sees-pointer')

			// 3. Rich text (double click, to the end, keep writing in bold, a click beside ends editing).
			console.log('3. Edit rich text')
			await aPage.locator(`[data-shape-id="${mine.id}"]`).dblclick()
			await aPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await aPage.keyboard.press('End')
			await aPage.keyboard.press('ControlOrMeta+b')
			await aPage.keyboard.type(' and bold')
			await shot(aPage, '3-guest-edited')
			await aPage.mouse.click(frameBox.x + frameBox.width * 0.8, frameBox.y + frameBox.height * 0.2)
			const edited = await waitFor(
				'bold text at the trainer',
				() => notes(tPage),
				(n) => n.length === 1 && /Hello from the guest<strong> and bold<\/strong>/.test(n[0].html),
			).catch((e: Error) => e)
			if (edited instanceof Error) check.fail('Rich text arrives', edited.message)
			else check.pass('Rich text arrives', edited[0].html)
			await shot(tPage, '3-trainer-sees-bold')

			// 4. The trainer adds a note; undo at the guest affects only the guest's changes.
			console.log('4. Undo only own changes')
			await tPage.keyboard.press('n')
			await tPage.mouse.click(frameBox.x + frameBox.width * 0.7, frameBox.y + frameBox.height * 0.7)
			await tPage.waitForSelector('[data-editing] .ProseMirror-focused')
			await tPage.keyboard.type('Trainer note')
			await tPage.keyboard.press('Escape')
			await waitFor(
				'Trainer note at the guest',
				() => notes(aPage),
				(n) => n.some((s) => s.text === 'Trainer note'),
			)
			await aPage.keyboard.press('ControlOrMeta+z')
			const afterUndo = await waitFor(
				'Undo 1 at the trainer',
				() => notes(tPage),
				(n) => n.some((s) => s.id === mine.id && s.text === 'Hello from the guest'),
			).catch((e: Error) => e)
			if (afterUndo instanceof Error)
				check.fail('Undo 1 reverts the text change', afterUndo.message)
			else if (!afterUndo.some((s) => s.text === 'Trainer note'))
				check.fail('Undo 1 leaves the trainer note', JSON.stringify(afterUndo))
			else check.pass("Undo 1 reverts only the guest's text change")
			await shot(tPage, '4a-trainer-after-undo-1')
			await aPage.keyboard.press('ControlOrMeta+z')
			const afterUndo2 = await waitFor(
				'Undo 2 at the trainer',
				() => notes(tPage),
				(n) => !n.some((s) => s.id === mine.id),
			).catch((e: Error) => e)
			if (afterUndo2 instanceof Error)
				check.fail('Undo 2 removes the guest note', afterUndo2.message)
			else if (afterUndo2.length !== 1 || afterUndo2[0].text !== 'Trainer note')
				check.fail('Undo 2 leaves the trainer note', JSON.stringify(afterUndo2))
			else check.pass('Undo 2 removes the guest note, the trainer note stays')
			await shot(tPage, '4b-trainer-after-undo-2')
			await shot(aPage, '4b-guest-after-undo-2')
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
