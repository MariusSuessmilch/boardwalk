/**
 * Reads the `board.json` of a course and says in one go what is wrong with it, by slide and field, before anything is
 * built. Whatever can be derived may be left out of a slide's entry:
 *
 *   { "folie": "start/01-welcome" }
 *
 * `frame` (the id) comes from the folder, `gruppe` from its first part, `titel` from the slide's `<title>`, and the
 * position from the order: one row per group, left to right. Positions are given for all slides or for none.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BoardJson, QuellFrame } from './frames'

/** Size of a slide on the board and the distances between slides and rows, in board units. */
const WIDTH = 4267
const HEIGHT = 2400
const GAP_X = 300
const ROW = 4600

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const COURSE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const POSITION = ['x', 'y', 'breite', 'höhe'] as const

/** Checked before the first file is written: a folder with an invalid id would break the index of all courses. */
export function checkCourseId(id: string): void {
	if (COURSE_ID.test(id) && id.length <= 40) return
	throw new Error(
		`Course id "${id}" cannot be used: lowercase letters a-z, digits and single hyphens, 40 characters at most, for example "first-aid". Rename the folder in content-quellen/ and use the new id`,
	)
}

/** Parses a JSON file; the error names the file and, where the engine tells it, line and column. */
export function readJson(file: string): unknown {
	const text = readFileSync(file, 'utf8').replace(/^\ufeff/, '')
	try {
		return JSON.parse(text)
	} catch (error) {
		throw new Error(
			`${file} is not valid JSON: ${(error as Error).message}. JSON has no comments and no comma after the last entry`,
		)
	}
}

type Entry = Partial<Record<keyof QuellFrame, unknown>>

/** The checked and completed content of `board.json`; throws one error that lists every problem. */
export function readBoard(folder: string, defaultGroups?: string[]): BoardJson {
	const file = join(folder, 'board.json')
	const board = readJson(file) as Partial<BoardJson>
	const entries = board.frames as Entry[] | undefined
	if (!Array.isArray(entries) || entries.length === 0) {
		throw new Error(
			`${file}: "frames" must list at least one slide: "frames": [{ "folie": "start/01-welcome" }]`,
		)
	}
	const problems: string[] = []
	const folderOf = (e: Entry) => (typeof e.folie === 'string' ? e.folie : '')
	const firstPart = (e: Entry) => folderOf(e).split('/')[0] ?? ''
	const groups = board.gruppen ??
		defaultGroups ?? [
			...new Set(entries.map((e) => (typeof e.gruppe === 'string' ? e.gruppe : firstPart(e)))),
		]
	const withPosition = entries.filter((e) => POSITION.some((k) => e[k] !== undefined)).length
	const placed = new Map<string, number>()

	const frames = entries.map((e, i): QuellFrame => {
		const folie = folderOf(e)
		const at = `slide ${i + 1}${folie ? ` (${folie})` : ''}`
		if (!folie)
			problems.push(
				`${at}: "folie" is missing, the folder of the slide, for example "start/01-welcome"`,
			)
		else if (!existsSync(join(folder, folie, 'folie.html'))) {
			problems.push(`${at}: ${join(folder, folie, 'folie.html')} does not exist`)
		}
		const frame = e.frame === undefined ? folie.split('/').filter(Boolean).join('-') : e.frame
		if (typeof frame !== 'string' || !ID.test(frame)) {
			problems.push(
				`${at}: "frame" ${JSON.stringify(frame)} may contain a-z, A-Z, 0-9, dot, hyphen and underscore`,
			)
		}
		if (e.titel !== undefined && (typeof e.titel !== 'string' || e.titel.length > 300)) {
			problems.push(`${at}: "titel" must be a text of at most 300 characters`)
		}
		const gruppe = e.gruppe === undefined ? firstPart(e) : e.gruppe
		if (typeof gruppe !== 'string' || !groups.includes(gruppe)) {
			problems.push(
				`${at}: "gruppe" ${JSON.stringify(gruppe)} is not in "gruppen" (${groups.join(', ')})`,
			)
		}
		const nr = placed.get(String(gruppe)) ?? 0
		placed.set(String(gruppe), nr + 1)
		if (withPosition > 0) {
			const missing = POSITION.filter((k) => typeof e[k] !== 'number' || !Number.isFinite(e[k]))
			if (missing.length) {
				problems.push(
					`${at}: ${missing.map((k) => `"${k}"`).join(', ')} must be a number${'hoehe' in e ? ' (the field is called "höhe", not "hoehe")' : ''}. Or leave x, y, breite and höhe out of every slide, then the import places them`,
				)
			}
		}
		return {
			...(e as object),
			frame: String(frame),
			titel: typeof e.titel === 'string' ? e.titel : '',
			folie,
			gruppe: String(gruppe),
			...(withPosition > 0
				? {}
				: {
						x: nr * (WIDTH + GAP_X),
						y: Math.max(0, groups.indexOf(String(gruppe))) * ROW,
						breite: WIDTH,
						höhe: HEIGHT,
					}),
		} as QuellFrame
	})
	if (problems.length) throw new Error(`${file}:\n  ${problems.join('\n  ')}`)
	for (const [i, path] of (board.wege ?? []).entries()) {
		if (!Array.isArray(path?.oben?.frames) || !Array.isArray(path?.unten?.frames)) {
			throw new Error(
				`${file}: "wege" ${i + 1} needs "oben" and "unten", each with a list "frames"`,
			)
		}
	}
	return { ...(board as BoardJson), gruppen: groups, frames }
}

/** What does not stop the import but is probably a mistake: slides on top of each other, folders nobody listed. */
export function boardHints(folder: string, frames: QuellFrame[]): string[] {
	const hints: string[] = []
	frames.forEach((a, i) => {
		for (const b of frames.slice(i + 1)) {
			if (
				a.x < b.x + b.breite &&
				b.x < a.x + a.breite &&
				a.y < b.y + b.höhe &&
				b.y < a.y + a.höhe
			) {
				hints.push(
					`${a.folie} and ${b.folie} lie on top of each other on the board (x, y in board.json)`,
				)
			}
		}
	})
	const listed = new Set(frames.map((f) => f.folie))
	const groups = new Set(frames.map((f) => f.folie.split('/')[0]!))
	for (const group of groups) {
		for (const entry of existsSync(join(folder, group)) ? readdirSync(join(folder, group)) : []) {
			const slide = `${group}/${entry}`
			if (!listed.has(slide) && existsSync(join(folder, slide, 'folie.html'))) {
				hints.push(
					`${slide} has a folie.html but is not listed in board.json, so it is not on the board`,
				)
			}
		}
	}
	return hints
}

/** Hints on the text of a slide's stylesheets: what depends on the window of the viewer looks different for everyone. */
export function styleHints(css: string, slide: string): string[] {
	const hints: string[] = []
	const unit = /[\d.]+(?:vw|vh|vmin|vmax|dvh|svh|lvh)\b/.exec(css)
	if (unit) {
		hints.push(
			`${slide}: "${unit[0]}" depends on the window of the viewer, not on the slide. Use px or %`,
		)
	}
	const media = /@media[^{]*(?:width|height|orientation)[^{]*/.exec(css)
	if (media) {
		hints.push(
			`${slide}: "${media[0].trim()}" depends on the window of the viewer. A slide always has the same size, no @media is needed`,
		)
	}
	return hints
}
