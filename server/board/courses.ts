/**
 * server/board/courses.ts: the registry of courses (modules) the board knows.
 *
 * The list comes from one file, `server/board-content/courses.json`, which the content import writes
 * (scripts/board-content/course-index.ts). The sync image contains only `server/`, so the file lives here and not
 * under `public/`. It is read once; a change needs a restart (a deploy).
 *
 *   { "version": 1, "courses": [ { "id", "name", "order", "guide": "none"|"staff"|"public",
 *                                  "rootFolder"?: true, "default"?: true } ] }
 *
 * - `rootFolder`: the boards of this course live directly in the room folder with two-part document names (the layout
 *   from before there were several courses, see rooms.ts). At most one course has it, a fresh installation has none.
 * - `default`: the course of a user without `modul`, of the print view and the reset route without `?modul=`. Without
 *   a flag the first course by `order` is the default.
 *
 * A missing or invalid file is not fatal for the process: the registry is empty, `ok` is false and the server logs an
 * error. With an empty registry no document name parses, so nobody can open any board (template, room board, course
 * board, guests included) and none can be created until the index is restored; every cleanup run skips every room
 * (cleanup.ts), because without the list it cannot tell which uploaded files are still referenced. Nothing is deleted.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Logger } from 'pino'
import { contentDir } from './content-dir.js'
import { courseStore, type UploadedCourse } from './course-store.js'
import { modulNamenFehler } from './module.js'

export const GUIDE_MODES = ['none', 'staff', 'public'] as const
export type GuideMode = (typeof GUIDE_MODES)[number]

export interface CourseEntry {
	id: string
	/** Display name (menu of the templates, /auth/status, names of course boards) */
	name: string
	order: number
	guide: GuideMode
	rootFolder?: true
	default?: true
	/** Where the course comes from; absent in the plain built-in index (= `builtin`). */
	source?: 'builtin' | 'uploaded' | 'both'
	/** Version of an uploaded course that templates and new course boards use (course-store.ts). */
	current?: string | null
	archived?: boolean
}

export interface BoardInfo {
	modul: string
	name: string
	/** Manifest the client loads for the template and room boards of this course (`manifestUrl(id)`) */
	manifestUrl: string
}

export interface CourseRegistry {
	/** False when the index file was missing or invalid: no courses, no boards may be created, no cleanup runs. */
	readonly ok: boolean
	/** Why the registry is not ok; `null` when it is. */
	readonly problem: string | null
	/** In the order of `order`, then by id. */
	readonly courses: readonly CourseEntry[]
	has(id: unknown): id is string
	/** All courses as `{ modul, name }` in the order of `order` (/auth/status, menu of the templates). */
	boardList(): BoardInfo[]
	/** Display name of a course; the id itself for an unknown one. */
	name(id: string): string
	/**
	 * The built-in course flagged `default`, else the first built-in course by `order`. Only when there is no built-in
	 * course at all: the first uploaded course by `order`, then id, that is not archived and has a current version.
	 * `null` when there is none.
	 */
	defaultCourse(): string | null
	/** The course whose boards live in the room folder; `null` when no course has the flag. */
	rootFolderCourse(): string | null
	/** The uploaded version that is current for this course (`<id>@<12 hex>`), `null` when the built-in files count. */
	currentVersion(id: string): string | null
	/** Address of the manifest a client loads for this course. */
	manifestUrl(id: string): string
}

/** Name of the index file next to the guides: server/board-content/ */
export const COURSE_INDEX_FILE = contentDir()
	? join(contentDir()!, 'server', 'board-content', 'courses.json')
	: fileURLToPath(new URL('../board-content/courses.json', import.meta.url))

/** Problems of an index (empty = valid): bad ids, reserved names, duplicates, more than one root folder or default. */
export function courseIndexProblems(raw: unknown): string[] {
	const problems: string[] = []
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
		return ['index is not an object']
	const index = raw as { version?: unknown; courses?: unknown }
	if (index.version !== 1) problems.push('"version" must be 1')
	if (!Array.isArray(index.courses)) return [...problems, '"courses" must be an array']
	const ids = new Set<string>()
	let rootFolders = 0
	let defaults = 0
	index.courses.forEach((c: unknown, i) => {
		const at = `courses[${i}]`
		if (typeof c !== 'object' || c === null || Array.isArray(c)) {
			problems.push(`${at} is not an object`)
			return
		}
		const e = c as Record<string, unknown>
		if (typeof e.id !== 'string') {
			problems.push(`${at}.id is not a string`)
		} else {
			// folder name rules, no name of a room subfolder (module.ts)
			for (const problem of modulNamenFehler([e.id])) problems.push(`${at}.id ${problem}`)
			if (ids.has(e.id)) problems.push(`${at}.id "${e.id}" is listed twice`)
			ids.add(e.id)
		}
		if (typeof e.name !== 'string' || e.name.trim() === '') problems.push(`${at}.name is empty`)
		if (typeof e.order !== 'number' || !Number.isFinite(e.order)) {
			problems.push(`${at}.order is not a number`)
		}
		if (!(GUIDE_MODES as readonly unknown[]).includes(e.guide)) {
			problems.push(`${at}.guide must be one of ${GUIDE_MODES.join(', ')}`)
		}
		if (e.rootFolder !== undefined && e.rootFolder !== true) {
			problems.push(`${at}.rootFolder must be true when present`)
		}
		if (e.default !== undefined && e.default !== true) {
			problems.push(`${at}.default must be true when present`)
		}
		if (e.rootFolder === true) rootFolders++
		if (e.default === true) defaults++
	})
	if (rootFolders > 1) problems.push('more than one course has "rootFolder"')
	if (defaults > 1) problems.push('more than one course has "default"')
	return problems
}

function manifestUrlOf(c: { id: string; current?: string | null }): string {
	return c.current
		? `/board/inhalt/${c.current}/manifest.json`
		: `/board-content/${c.id}/manifest.json`
}

function buildRegistry(
	entries: CourseEntry[],
	ok: boolean,
	problem: string | null,
): CourseRegistry {
	const courses = [...entries].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
	const ids = new Set(courses.map((c) => c.id))
	const byId = new Map(courses.map((c) => [c.id, c]))
	return {
		ok,
		problem,
		courses,
		has: (id: unknown): id is string => typeof id === 'string' && ids.has(id),
		boardList: () =>
			courses
				.filter((c) => !c.archived && !(c.source === 'uploaded' && !c.current))
				.map((c) => ({ modul: c.id, name: c.name, manifestUrl: manifestUrlOf(c) })),
		name: (id) => byId.get(id)?.name ?? id,
		defaultCourse: () => {
			// Never an uploaded course while the installation has a built-in one: `order` of an upload is the uploader's choice
			const builtIn = courses.filter((c) => c.source !== 'uploaded')
			if (builtIn.length > 0) return (builtIn.find((c) => c.default) ?? builtIn[0]).id
			return courses.find((c) => !c.archived && c.current)?.id ?? null
		},
		rootFolderCourse: () => courses.find((c) => c.rootFolder)?.id ?? null,
		currentVersion: (id) => byId.get(id)?.current ?? null,
		manifestUrl: (id) => manifestUrlOf({ id, current: byId.get(id)?.current }),
	}
}

/**
 * The built-in registry plus the uploaded courses. A course in both lists keeps the built-in `name`, `order`,
 * `rootFolder` and `default`; its `guide` and `current` come from the upload while the upload has a current version.
 */
/** The guide mode of the current version, else the one the course was created with. */
const guideOfCurrent = (up: UploadedCourse): GuideMode =>
	up.versions.find((v) => v.stand === up.current)?.guide ?? up.guide

function mergeUploaded(base: CourseRegistry, uploaded: UploadedCourse[]): CourseRegistry {
	const entries: CourseEntry[] = base.courses.map((c) => {
		const up = uploaded.find((u) => u.id === c.id)
		if (!up) return { ...c, source: 'builtin' as const }
		return {
			...c,
			source: 'both' as const,
			current: up.current,
			...(up.current ? { guide: guideOfCurrent(up) } : {}),
		}
	})
	for (const up of uploaded) {
		if (base.courses.some((c) => c.id === up.id)) continue
		entries.push({
			id: up.id,
			name: up.name,
			order: up.order,
			guide: guideOfCurrent(up),
			source: 'uploaded',
			current: up.current,
			archived: up.archived,
		})
	}
	return buildRegistry(entries, base.ok, base.problem)
}

/** The registry for an already parsed index; throws with all problems when it is invalid. */
export function registryFromIndex(raw: unknown): CourseRegistry {
	const problems = courseIndexProblems(raw)
	if (problems.length > 0) throw new Error(`invalid course index: ${problems.join('; ')}`)
	const entries = (raw as { courses: CourseEntry[] }).courses.map((c) => ({
		id: c.id,
		name: c.name,
		order: c.order,
		guide: c.guide,
		...(c.rootFolder ? { rootFolder: true as const } : {}),
		...(c.default ? { default: true as const } : {}),
	}))
	return buildRegistry(entries, true, null)
}

/** An empty registry that is not ok (missing or invalid index). */
export function brokenRegistry(problem: string): CourseRegistry {
	return buildRegistry([], false, problem)
}

/** Reads the index file; never throws. The problem is logged as an error when `log` is given. */
export function loadCourseRegistry(file: string = COURSE_INDEX_FILE, log?: Logger): CourseRegistry {
	let registry: CourseRegistry
	try {
		registry = registryFromIndex(JSON.parse(readFileSync(file, 'utf8')))
	} catch (err) {
		const reason =
			(err as NodeJS.ErrnoException).code === 'ENOENT' ? 'file is missing' : String(err)
		registry = brokenRegistry(`course index ${file}: ${reason}`)
		log?.error(
			{ file },
			`Course index unusable (${reason}); no board can be opened or created until the index is restored, and the cleanup skips every room. Nothing is deleted.`,
		)
	}
	return registry
}

let current: CourseRegistry | null = null

/** The registry of this process: loaded once from COURSE_INDEX_FILE. */
export function courses(): CourseRegistry {
	current ??= loadCourseRegistry(COURSE_INDEX_FILE)
	const store = courseStore()
	if (store.list().length === 0) return current
	if (merged?.base !== current || merged.version !== store.version || merged.store !== store) {
		merged = {
			base: current,
			store,
			version: store.version,
			registry: mergeUploaded(current, store.list()),
		}
	}
	return merged.registry
}

let merged: {
	base: CourseRegistry
	store: ReturnType<typeof courseStore>
	version: number
	registry: CourseRegistry
} | null = null

/** Loads the registry now and logs a problem (call once at server start). */
export function initCourses(log: Logger): CourseRegistry {
	current = loadCourseRegistry(COURSE_INDEX_FILE, log)
	if (current.ok) {
		log.info(
			{ courses: current.courses.map((c) => c.id), rootFolder: current.rootFolderCourse() },
			'Course index loaded',
		)
	}
	return current
}

/** Tests: replace the registry of this process; `null` loads the file again on the next use. */
export function setCourses(registry: CourseRegistry | null): void {
	current = registry
}

/** The default course; throws for an empty registry (callers check `ok` before they create anything). */
export function defaultCourseOrThrow(): string {
	const id = courses().defaultCourse()
	if (id === null) throw new Error('no courses: the course index is empty or unusable')
	return id
}
