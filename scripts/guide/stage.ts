/**
 * What the pictures (pictures.ts) and the film (film.ts) of the guide share: a board with the example course
 * docs/guide/example/, started on ports of its own from a temporary folder, in English, and the moves of the people
 * on it.
 */
import { execFile } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Page } from 'playwright'
import type { BoardContentManifest } from '../../src/board/content/types'
import type { BoardDevHandle } from '../../src/board/react/BoardPage'
import { colorForUser } from '../../src/board/sync/presence'
import { startBrowser } from '../board-content/render'
import {
	joinAsGuest,
	startStack,
	stopStack,
	type Account,
	type CourseBoard,
	type Stack,
} from '../board-e2e/lib/board'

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

/** The start of a page that is composed for a picture or for the film: fonts and colours of the guide, no margins. */
export const composedPage = (css: string) => {
	const fonts = (
		[
			['Guide', 400, 'work-sans/work-sans-400'],
			['Guide', 700, 'work-sans/work-sans-700'],
			['Guide heading', 700, 'national-park/national-park-700'],
		] as const
	).map(([family, weight, name]) => {
		const file = join(ROOT, `public/fonts-ofl/${name}-normal.woff2`)
		return `@font-face { font-family: '${family}'; font-weight: ${weight}; src: url(${pathToFileURL(file)}) }`
	})
	const base =
		'* { box-sizing: border-box; margin: 0 } body { font: 400 30px/1.35 Guide; color: #11214a; background: #eaf0fc }'
	return `<!doctype html><meta charset="utf-8"><style>${fonts.join('')}${base}${css}</style>`
}

/** Left, top, width, height. */
export type Crop = [number, number, number, number]

/**
 * Lets people join the board. The colour of a person comes from a random id, so whoever gets a colour that is taken
 * joins again: in a picture everyone has their own.
 */
export async function joinAll(stack: Stack, board: CourseBoard, staff: Account, names: string[]) {
	// server/auth.ts reads AUTH_DATA_DIR when it loads, which startStack has set by now
	const { validateSessionToken } = await import('../../server/auth.js')
	const { boardUserId } = await import('../../server/board/auth.js')
	const colour = ({ token }: Account) =>
		colorForUser(boardUserId(validateSessionToken(token)?.email ?? ''))
	const taken = new Set([colour(staff)])
	const people: Account[] = []
	for (const name of names) {
		let person = await joinAsGuest(stack, board, name)
		while (taken.has(colour(person))) person = await joinAsGuest(stack, board, name)
		taken.add(colour(person))
		people.push(person)
	}
	return people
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
	const converter = await browser.newPage()
	return {
		temp,
		built,
		stack,
		browser,
		frames,
		frameOf,
		/** A PNG as WebP of this width; `crop`: only this part of it, in pixels of the PNG. */
		async webp(png: Buffer, width: number, crop?: Crop): Promise<Buffer> {
			const base64 = await converter.evaluate(
				async ({ png, width, crop }) => {
					const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0))
					const blob = new Blob([bytes], { type: 'image/png' })
					const picture = await (crop ? createImageBitmap(blob, ...crop) : createImageBitmap(blob))
					const canvas = document.createElement('canvas')
					canvas.width = width
					canvas.height = Math.round((picture.height / picture.width) * width)
					const context = canvas.getContext('2d')!
					context.imageSmoothingQuality = 'high'
					context.drawImage(picture, 0, 0, canvas.width, canvas.height)
					return canvas.toDataURL('image/webp', 0.86).split(',')[1]
				},
				{ png: png.toString('base64'), width, crop },
			)
			return Buffer.from(base64, 'base64')
		},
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
