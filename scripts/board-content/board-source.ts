/**
 * Reads the `board.json` of a course and says in one go what is wrong with it, by slide and field, before anything is
 * built. Whatever can be derived may be left out of a slide's entry:
 *
 *   { "folie": "start/01-welcome" }
 *
 * `frame` (the id) comes from the folder, `gruppe` from its first part, `titel` from the slide's `<title>`, and the
 * position from the number of the folder: one row per group, left to right. Positions are given for all slides or for none.
 *
 * `"optional": true` marks a slide that needs files which are not part of the course folder (its
 * `data-interaktiv-dateien`, built under `build/`): it is left out as long as one of them is missing, and it is shown
 * at the end of its row.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { vergleicheInGruppe, type BoardJson, type QuellFrame } from './frames'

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

/** The files of `data-interaktiv-dateien` on a slide that do not exist below `filesRoot`. */
function missingFiles(slide: string, filesRoot: string): string[] {
	const { document } = new JSDOM(readFileSync(slide, 'utf8')).window
	return Array.from(document.querySelectorAll('[data-interaktiv-dateien]'))
		.flatMap((el) => el.getAttribute('data-interaktiv-dateien')!.split(/\s+/))
		.filter((file) => file && !existsSync(resolve(filesRoot, file)))
}

/** One hint per left-out slide. By convention, `tools/<name>/build.sh` of the course builds `build/<name>/`. */
function leftOutHint(folder: string, folie: string, missing: string[]): string {
	const name = /^build\/([^/]+)\//.exec(missing[0]!)?.[1]
	const script = name ? join(folder, 'tools', name, 'build.sh') : ''
	const how =
		script && existsSync(script) ? `run ${relative(process.cwd(), script)}` : 'create these files'
	return `${folie} is left out: it is optional and ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing. To get the slide, ${how} and import again`
}

export interface ReadBoard extends BoardJson {
	/** Folders of the optional slides that are not on the board, each with its hint for the import output. */
	leftOut: { folie: string; hint: string }[]
}

/**
 * The checked and completed content of `board.json`; throws one error that lists every problem. `filesRoot` is where
 * the paths in `data-interaktiv-dateien` start.
 */
export function readBoard(
	folder: string,
	defaultGroups?: string[],
	filesRoot: string = folder,
): ReadBoard {
	const file = join(folder, 'board.json')
	const board = readJson(file) as Partial<BoardJson>
	const listedEntries = board.frames as Entry[] | undefined
	if (!Array.isArray(listedEntries) || listedEntries.length === 0) {
		throw new Error(
			`${file}: "frames" must list at least one slide: "frames": [{ "folie": "start/01-welcome" }]`,
		)
	}
	const problems: string[] = []
	const folderOf = (e: Entry) => (typeof e.folie === 'string' ? e.folie : '')
	const firstPart = (e: Entry) => folderOf(e).split('/')[0] ?? ''
	const leftOut: ReadBoard['leftOut'] = []
	const entries = listedEntries.filter((e) => {
		const folie = folderOf(e)
		const slide = join(folder, folie, 'folie.html')
		if (e.optional !== true || !folie || !existsSync(slide)) return true
		const missing = missingFiles(slide, filesRoot)
		if (!missing.length) return true
		leftOut.push({ folie, hint: leftOutHint(folder, folie, missing) })
		return false
	})
	const groups = board.gruppen ??
		defaultGroups ?? [
			...new Set(entries.map((e) => (typeof e.gruppe === 'string' ? e.gruppe : firstPart(e)))),
		]
	const withPosition = entries.filter((e) => POSITION.some((k) => e[k] !== undefined)).length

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
		if (e.optional !== undefined && typeof e.optional !== 'boolean') {
			problems.push(`${at}: "optional" must be true or false`)
		}
		const gruppe = e.gruppe === undefined ? firstPart(e) : e.gruppe
		if (typeof gruppe !== 'string' || !groups.includes(gruppe)) {
			problems.push(
				`${at}: "gruppe" ${JSON.stringify(gruppe)} is not in "gruppen" (${groups.join(', ')})`,
			)
		}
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
						x: 0,
						y: Math.max(0, groups.indexOf(String(gruppe))) * ROW,
						breite: WIDTH,
						höhe: HEIGHT,
					}),
		} as QuellFrame
	})
	if (problems.length) throw new Error(`${file}:\n  ${problems.join('\n  ')}`)
	if (withPosition === 0) {
		// The order in the row is the order of the course, wherever the slide stands in the list
		const placed = new Map<string, number>()
		for (const frame of [...frames].sort(vergleicheInGruppe)) {
			const place = placed.get(frame.gruppe) ?? 0
			placed.set(frame.gruppe, place + 1)
			frame.x = place * (WIDTH + GAP_X)
		}
	}
	for (const [i, path] of (board.wege ?? []).entries()) {
		if (!Array.isArray(path?.oben?.frames) || !Array.isArray(path?.unten?.frames)) {
			throw new Error(
				`${file}: "wege" ${i + 1} needs "oben" and "unten", each with a list "frames"`,
			)
		}
	}
	return { ...(board as BoardJson), gruppen: groups, frames, leftOut }
}

/** What does not stop the import but is probably a mistake: slides on top of each other, folders nobody listed. */
export function boardHints(
	folder: string,
	frames: QuellFrame[],
	leftOut: ReadBoard['leftOut'] = [],
): string[] {
	const hints: string[] = leftOut.map((s) => s.hint)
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
	const listed = new Set([...frames, ...leftOut].map((f) => f.folie))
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

/** A counter written on the slide ("3 / 12") that no longer fits after slides were added or removed. */
export function counterHint(
	slide: QuellFrame,
	counter: string | null | undefined,
	frames: readonly QuellFrame[],
): string[] {
	const [, place, total] = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(counter ?? '') ?? []
	if (!place) return []
	const row = frames.filter((f) => f.gruppe === slide.gruppe)
	const fits = [frames, row].some(
		(list) => list.indexOf(slide) + 1 === Number(place) && list.length === Number(total),
	)
	if (fits) return []
	return [
		`${slide.folie}: the slide says "${place} / ${total}" but it is slide ${frames.indexOf(slide) + 1} of ${frames.length}. Correct the number or leave it out, the board shows it below the slide`,
	]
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
