/**
 * What the pictures (pictures.ts) and the film (film.ts) of the guide share: a board with the example course
 * docs/guide/example/, started on ports of its own from a temporary folder, in English, and the moves of the people
 * on it.
 */
import { execFile } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from 'playwright'
import type { BoardContentManifest } from '../../src/board/content/types'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import { startBrowser } from '../board-content/render'
import { startStack, stopStack } from '../board-e2e/lib/board'

export const ROOT = resolve(import.meta.dirname, '../..')
export const EXAMPLE = join(ROOT, 'docs/guide/example')
export const PICTURES = join(ROOT, 'public/guide/pictures')
export const COURSE = 'sourdough'

export type DevWindow = { __board: BoardDevHandle }
export type Color = 'black' | 'blue' | 'light-green' | 'violet' | 'orange'
export interface Point {
	x: number
	y: number
}

const run = promisify(execFile)
export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Replaces a passage of a file; an error when the file does not have it. */
export function replaceIn(file: string, from: string, to: string) {
	const text = readFileSync(file, 'utf8')
	if (!text.includes(from)) throw new Error(`${file} does not contain ${from}`)
	writeFileSync(file, text.replaceAll(from, to))
}

/**
 * Imports the example course into a content folder of its own; `change` may edit the copied source first. A picture of
 * every slide (1600 × 900) goes to `<folder>/slides/`.
 */
export async function buildCourse(
	folder: string,
	change?: (course: string) => void,
): Promise<string> {
	const source = join(folder, 'source')
	cpSync(EXAMPLE, source, { recursive: true })
	// The course is written for content-quellen/ of this repository; from elsewhere it finds the fonts by their full path
	const course = join(source, 'content-quellen', COURSE)
	replaceIn(join(course, 'schriften.css'), '../../public/', `${join(ROOT, 'public')}/`)
	change?.(course)
	const command = [join(ROOT, 'scripts/board-content/import.ts'), '--modul', COURSE]
	const folders = ['--quelle', source, '--pictures', join(folder, 'slides')]
	await run(join(ROOT, 'node_modules/.bin/tsx'), [...command, ...folders], {
		cwd: ROOT,
		env: { ...process.env, BOARD_CONTENT_DIR: folder },
	})
	return join(folder, 'public/board-content', COURSE)
}

/** Point of the window for a point of the board. */
export const onScreen = (page: Page, x: number, y: number): Promise<Point> =>
	page.evaluate((p) => (window as unknown as DevWindow).__board.editor.pageToScreen(p), { x, y })

/** Colours the note that was put up last. */
export const colorNote = (page: Page, color: Color) =>
	page.evaluate((color) => {
		const { editor } = (window as unknown as DevWindow).__board
		const id = editor.state.editingId ?? editor.getSelectedShapes()[0]?.id
		if (id) editor.updateShape(id, { props: { color } })
	}, color)

/** Puts up a sticky note the way a person does: N, click, type. `delay`: milliseconds per letter. */
export async function note(page: Page, at: Point, text: string, color: Color, delay = 0) {
	await page.keyboard.press('n')
	await page.mouse.click(at.x, at.y)
	await colorNote(page, color)
	await page.keyboard.type(text, { delay })
	await page.keyboard.press('Escape')
	await page.keyboard.press('Escape')
}

export async function openStage(ports: { port: number; syncPort: number }) {
	const temp = mkdtempSync(join(tmpdir(), 'boardwalk-guide-'))
	const built = await buildCourse(join(temp, 'course'))
	const { frames } = JSON.parse(
		readFileSync(join(built, 'manifest.json'), 'utf8'),
	) as BoardContentManifest
	const frameOf = (slide: string) => {
		const index = frames.findIndex((frame) => frame.folie?.endsWith(slide))
		if (index < 0) throw new Error(`No slide ${slide}`)
		return { ...frames[index], index }
	}
	process.env.BOARD_LANGUAGE = 'en'
	process.env.BOARD_NAME_PATTERN = '{course} · {group}'
	const stack = await startStack({ ...ports, contentDir: join(temp, 'course') })
	const browser = await startBrowser()
	return {
		temp,
		built,
		stack,
		browser,
		frames,
		frameOf,
		/** Shows a slide, by default at once and without the flight to it. */
		async go(page: Page, slide: string, animate = false) {
			const { index } = frameOf(slide)
			await page.evaluate(
				([i, animate]) => (window as unknown as DevWindow).__board.goTo(i as number, !!animate),
				[index, animate],
			)
			await page.waitForFunction((i) => (window as unknown as DevWindow).__board.index === i, index)
		},
		/** Point of the window for a place on a slide; `x` and `y` are parts of its width and height. */
		place(page: Page, slide: string, x: number, y: number): Promise<Point> {
			const frame = frameOf(slide)
			return onScreen(page, frame.x + frame.w * x, frame.y + frame.h * y)
		},
		async close() {
			await browser.close()
			await stopStack(stack)
			rmSync(temp, { recursive: true, force: true })
		},
	}
}
