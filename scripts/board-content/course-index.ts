/**
 * The course index: the list of courses that exist as built content, written by the import.
 *
 * It is rebuilt from every manifest under `<root>/public/board-content/<course>/manifest.json` each time the import
 * runs for any course, so it never lists a course whose content is missing and never forgets one that is there. The
 * values that are not part of the slide data (`order`, `guide`, `rootFolder`, `default`) are stored in the manifest
 * under `course`; the display name is `page.name`. The index goes to two places with identical content:
 *
 *   server/board-content/courses.json   the server's source (the sync image contains only server/)
 *   public/board-content/courses.json   for the local preview (`/?dev=1`) without a server
 *
 * The server reads the format in server/board/courses.ts (`registryFromIndex`), which also validates it here.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { courseIndexProblems, type CourseEntry } from '../../server/board/courses'

export const INDEX_NAME = 'courses.json'

export interface CourseIndex {
	version: 1
	courses: CourseEntry[]
}

/** The two places of the index below a repository root (or a test root with the same layout). */
export function indexFiles(root: string): string[] {
	return [
		join(root, 'server', 'board-content', INDEX_NAME),
		join(root, 'public', 'board-content', INDEX_NAME),
	]
}

interface ManifestCourse {
	order?: unknown
	guide?: unknown
	rootFolder?: unknown
	default?: unknown
}

/** The index entry of one manifest; throws when the manifest has no `course` block. */
export function entryFromManifest(manifest: {
	modul?: unknown
	page?: { name?: unknown }
	course?: ManifestCourse
}): CourseEntry {
	const c = manifest.course
	if (!c)
		throw new Error(`manifest of ${String(manifest.modul)} has no "course" block (re-import it)`)
	return {
		id: manifest.modul as string,
		name: manifest.page?.name as string,
		order: c.order as number,
		guide: c.guide as CourseEntry['guide'],
		...(c.rootFolder === true ? { rootFolder: true as const } : {}),
		...(c.default === true ? { default: true as const } : {}),
	}
}

/** The index of all built courses below `<root>/public/board-content/`, ordered by `order`, then id. */
export function buildCourseIndex(root: string): CourseIndex {
	const base = join(root, 'public', 'board-content')
	const courses: CourseEntry[] = []
	for (const dir of existsSync(base) ? readdirSync(base).sort() : []) {
		const file = join(base, dir, 'manifest.json')
		// a leading dot: the last version, kept by a running import (import.ts, mitRueckfall)
		if (dir.startsWith('.') || !existsSync(file)) continue
		const entry = entryFromManifest(JSON.parse(readFileSync(file, 'utf8')))
		if (entry.id !== dir)
			throw new Error(`${file}: manifest names course ${entry.id}, folder is ${dir}`)
		courses.push(entry)
	}
	courses.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
	const index: CourseIndex = { version: 1, courses }
	const problems = courseIndexProblems(index)
	if (problems.length > 0) throw new Error(`course index is invalid: ${problems.join('; ')}`)
	return index
}

export function serializeCourseIndex(index: CourseIndex): string {
	return JSON.stringify(index, null, '\t') + '\n'
}

/** Rebuilds the index and writes both files; returns the index. */
export function writeCourseIndex(root: string): CourseIndex {
	const index = buildCourseIndex(root)
	const text = serializeCourseIndex(index)
	for (const file of indexFiles(root)) {
		mkdirSync(dirname(file), { recursive: true })
		writeFileSync(file, text)
	}
	return index
}

/** The course (other than `id`) that has `rootFolder`, if any: a second one must be refused before anything is built. */
export function otherRootFolder(root: string, id: string): string | null {
	const base = join(root, 'public', 'board-content')
	for (const dir of existsSync(base) ? readdirSync(base) : []) {
		const file = join(base, dir, 'manifest.json')
		if (dir === id || dir.startsWith('.') || !existsSync(file)) continue
		const manifest = JSON.parse(readFileSync(file, 'utf8')) as { course?: ManifestCourse }
		if (manifest.course?.rootFolder === true) return dir
	}
	return null
}
