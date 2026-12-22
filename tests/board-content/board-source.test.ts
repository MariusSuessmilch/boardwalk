/** Reading a course's board.json: what may be left out, and what is said about mistakes (board-source.ts). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	boardHints,
	checkCourseId,
	counterHint,
	readBoard,
	styleHints,
} from '../../scripts/board-content/board-source'
import { kursFrames } from '../../scripts/board-content/frames'
import { leseNotiz } from '../../scripts/board-content/leitfaden-notizen'

let dir: string
const board = (content: unknown) => {
	writeFileSync(
		join(dir, 'board.json'),
		typeof content === 'string' ? content : JSON.stringify(content),
	)
	return () => readBoard(dir)
}
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'board-source-'))
	for (const slide of ['start/01-a', 'start/02-b', 'end/01-c']) {
		mkdirSync(join(dir, slide), { recursive: true })
		writeFileSync(join(dir, slide, 'folie.html'), '')
	}
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('readBoard', () => {
	it('needs only the folders: id, group and position follow from them', () => {
		const read = board({
			frames: [{ folie: 'start/01-a' }, { folie: 'start/02-b' }, { folie: 'end/01-c' }],
		})()
		expect(read.gruppen).toEqual(['start', 'end'])
		expect(read.frames.map(({ frame, gruppe, x, y }) => [frame, gruppe, x, y])).toEqual([
			['start-01-a', 'start', 0, 0],
			['start-02-b', 'start', 4567, 0],
			['end-01-c', 'end', 0, 4600],
		])
		expect(boardHints(dir, read.frames)).toEqual([])
	})
	it('puts an inserted slide where its folder number belongs, wherever it stands in the list', () => {
		mkdirSync(join(dir, 'start/01b-new'), { recursive: true })
		writeFileSync(join(dir, 'start/01b-new/folie.html'), '')
		const read = board({
			frames: [{ folie: 'start/01-a' }, { folie: 'start/02-b' }, { folie: 'start/01b-new' }],
		})()
		expect(kursFrames(read, ['start']).map(({ frame, x }) => [frame, x])).toEqual([
			['start-01-a', 0],
			['start-01b-new', 4567],
			['start-02-b', 9134],
		])
		rmSync(join(dir, 'start/01b-new'), { recursive: true })
	})
	it('says when a counter on a slide no longer fits', () => {
		const { frames } = board({
			frames: [{ folie: 'start/01-a' }, { folie: 'start/02-b' }, { folie: 'end/01-c' }],
		})()
		expect(counterHint(frames[1], '2 / 3', frames)).toEqual([])
		expect(counterHint(frames[1], ' 2 / 2 ', frames)).toEqual([])
		expect(counterHint(frames[1], 'Extra', frames)).toEqual([])
		expect(counterHint(frames[1], '2 / 17', frames)).toEqual([
			'start/02-b: the slide says "2 / 17" but it is slide 2 of 3. Correct the number or leave it out, the board shows it below the slide',
		])
	})
	it('lists every mistake with slide and field', () => {
		expect(
			board({
				gruppen: ['start'],
				frames: [
					{ folie: 'start/01-a', gruppe: 'Start', x: 0, y: 0, breite: 10, hoehe: 5 },
					{ folie: 'start/09-x', frame: 'grüß', x: 0, y: 0, breite: 10, höhe: 5 },
				],
			}),
		).toThrow(
			/slide 1 \(start\/01-a\): "gruppe" "Start" is not in "gruppen" \(start\)[\s\S]*"höhe", not "hoehe"[\s\S]*slide 2[\s\S]*does not exist[\s\S]*"frame" "grüß"/,
		)
	})
	it.each([
		['{ "frames": [], }', /board\.json is not valid JSON.*no comma after the last entry/s],
		['{}', /"frames" must list at least one slide/],
		[{ frames: [{ folie: 'start/01-a' }], wege: [{ oben: { frames: [] } }] }, /"wege" 1 needs/],
	])('says what is wrong with %j', (content, message) => {
		expect(board(content)).toThrow(message)
	})
	it('hints at slides on top of each other and at folders nobody listed', () => {
		const at = { x: 0, y: 0, breite: 100, höhe: 50 }
		const { frames } = board({
			frames: [
				{ folie: 'start/01-a', ...at },
				{ folie: 'end/01-c', ...at },
			],
		})()
		expect(boardHints(dir, frames)).toEqual([
			expect.stringMatching(/start\/01-a and end\/01-c lie on top of each other/),
			expect.stringMatching(/start\/02-b has a folie.html but is not listed/),
		])
	})
})

describe('course id and styles', () => {
	it('refuses an id that would break the index', () => {
		for (const id of ['Erste-Hilfe', 'erste_hilfe', 'öl', 'a'.repeat(41), '../x']) {
			expect(() => checkCourseId(id), id).toThrow(/cannot be used/)
		}
		expect(() => checkCourseId('first-aid')).not.toThrow()
	})
	it('hints at sizes that depend on the window', () => {
		expect(
			styleHints('h1{font-size:4vw}@media (max-width: 900px){p{color:red}}', 's'),
		).toHaveLength(2)
		expect(styleHints('h1{font-size:40px}@media (prefers-reduced-motion: reduce){}', 's')).toEqual(
			[],
		)
	})
})

describe('trainer notes', () => {
	const note = (text: string) => leseNotiz(`---\ndepth: deep\nduration: 5min\n---\n${text}`, 'n')
	it('knows numbered lists and links', () => {
		const { notiz, fehler } = note('1. Ask\n2. Show [this](https://example.com/a?b=1&c=2)\n')
		expect(fehler).toEqual([])
		expect(notiz!.html).toBe(
			'<ol><li>Ask</li><li>Show <a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">this</a></li></ol>',
		)
	})
	it('says that a table does not work instead of showing its source', () => {
		expect(note('| a | b |\n|---|---|').fehler[0]).toMatch(/Tabellen gehen/)
	})
})

describe('optional slides', () => {
	const frames = [
		{ folie: 'start/01-a' },
		{ folie: 'start/02-game', optional: true },
		{ folie: 'start/03-c' },
	]
	let dir: string
	const board = (content: unknown) => {
		writeFileSync(join(dir, 'board.json'), JSON.stringify(content))
		return () => readBoard(dir)
	}
	afterAll(() => rmSync(dir, { recursive: true, force: true }))
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'board-optional-'))
		for (const [slide, html] of [
			['start/01-a', ''],
			['start/02-game', '<div data-interaktiv-dateien="build/game/a.js build/game/b.wasm"></div>'],
			['start/03-c', ''],
		] as const) {
			mkdirSync(join(dir, slide), { recursive: true })
			writeFileSync(join(dir, slide, 'folie.html'), html)
		}
		mkdirSync(join(dir, 'tools', 'game'), { recursive: true })
		writeFileSync(join(dir, 'tools', 'game', 'build.sh'), '')
	})

	it('leaves the slide out while a file is missing, and says how to get it', () => {
		const read = board({ frames })()
		expect(read.frames.map((f) => [f.folie, f.x])).toEqual([
			['start/01-a', 0],
			['start/03-c', 4567],
		])
		const hints = boardHints(dir, read.frames, read.leftOut)
		expect(hints[0]).toMatch(
			/^start\/02-game is left out.*build\/game\/a\.js, build\/game\/b\.wasm are missing.*tools\/game\/build\.sh/,
		)
		expect(hints.filter((h) => h.includes('not listed') && h.includes('02-game'))).toEqual([])
	})

	it('keeps the slide when every file exists', () => {
		mkdirSync(join(dir, 'build', 'game'), { recursive: true })
		for (const file of ['a.js', 'b.wasm']) writeFileSync(join(dir, 'build', 'game', file), '')
		const read = board({ frames })()
		expect(read.frames).toHaveLength(3)
		expect(read.leftOut).toEqual([])
	})

	it('"optional" is true or false', () => {
		expect(board({ frames: [{ folie: 'start/01-a', optional: 'yes' }] })).toThrow(
			/"optional" must be true or false/,
		)
	})
})
