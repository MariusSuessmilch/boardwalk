/**
 * The course registry (courses.ts): loading the index, a missing or invalid file, unknown ids, the default course,
 * the root folder course and the order. Courses `alpha` and `beta` are not part of the committed tree.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { captureLogger } from './helpers.js'
import {
	brokenRegistry,
	courseIndexProblems,
	COURSE_INDEX_FILE,
	loadCourseRegistry,
	registryFromIndex,
} from '../courses.js'

const dir = mkdtempSync(join(tmpdir(), 'courses-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const entry = (id: string, order: number, extra: object = {}) => ({
	id,
	name: id.toUpperCase(),
	order,
	guide: 'staff',
	...extra,
})
const index = (...courses: object[]) => ({ version: 1, courses })

function write(name: string, content: unknown): string {
	const file = join(dir, name)
	writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
	return file
}

describe('registry from an index', () => {
	it('knows its ids and names, an unknown id is not a course', () => {
		const r = registryFromIndex(index(entry('alpha', 1), entry('beta', 2)))
		expect(r.ok).toBe(true)
		expect(r.has('alpha')).toBe(true)
		expect(r.has('gamma')).toBe(false)
		expect(r.has(undefined)).toBe(false)
		expect(r.has(42)).toBe(false)
		expect(r.name('beta')).toBe('BETA')
		expect(r.name('gamma')).toBe('gamma')
	})

	it('orders by `order`, then id, not by the order in the file', () => {
		const r = registryFromIndex(index(entry('c', 3), entry('b', 1), entry('a', 1)))
		expect(r.courses.map((c) => c.id)).toEqual(['a', 'b', 'c'])
		expect(r.boardList()).toEqual([
			{ modul: 'a', name: 'A', manifestUrl: '/board-content/a/manifest.json' },
			{ modul: 'b', name: 'B', manifestUrl: '/board-content/b/manifest.json' },
			{ modul: 'c', name: 'C', manifestUrl: '/board-content/c/manifest.json' },
		])
	})

	it('the default is the flagged course, else the first by order', () => {
		expect(
			registryFromIndex(
				index(entry('alpha', 1), entry('beta', 2, { default: true })),
			).defaultCourse(),
		).toBe('beta')
		expect(registryFromIndex(index(entry('beta', 2), entry('alpha', 1))).defaultCourse()).toBe(
			'alpha',
		)
		expect(registryFromIndex(index()).defaultCourse()).toBeNull()
	})

	it('the root folder course is the flagged one; a fresh installation has none', () => {
		expect(
			registryFromIndex(
				index(entry('alpha', 1), entry('beta', 2, { rootFolder: true })),
			).rootFolderCourse(),
		).toBe('beta')
		expect(registryFromIndex(index(entry('alpha', 1))).rootFolderCourse()).toBeNull()
	})

	it('refuses a second root folder course, a second default, doubles, reserved and bad names', () => {
		const bad = (...courses: object[]) => courseIndexProblems(index(...courses)).join('|')
		expect(bad(entry('a', 1, { rootFolder: true }), entry('b', 2, { rootFolder: true }))).toMatch(
			/more than one course has "rootFolder"/,
		)
		expect(bad(entry('a', 1, { default: true }), entry('b', 2, { default: true }))).toMatch(
			/more than one course has "default"/,
		)
		expect(bad(entry('a', 1), entry('a', 2))).toMatch(/listed twice/)
		expect(bad(entry('assets', 1))).toMatch(/Unterordner/)
		expect(bad(entry('Bad Name', 1))).toMatch(/Ordnername/)
		expect(bad(entry('a', 1, { guide: 'everyone' }))).toMatch(/guide must be one of/)
		expect(bad({ id: 'a', name: '', order: 1, guide: 'none' })).toMatch(/name is empty/)
		expect(bad(entry('a', Number.NaN))).toMatch(/order is not a number/)
		expect(() => registryFromIndex(index(entry('a', 1), entry('a', 2)))).toThrow(
			/invalid course index/,
		)
		expect(courseIndexProblems({ version: 2, courses: [] })).toEqual(['"version" must be 1'])
		expect(courseIndexProblems(null)).toEqual(['index is not an object'])
	})
})

describe('loading the file', () => {
	it('loads a valid index', () => {
		const r = loadCourseRegistry(write('ok.json', index(entry('alpha', 1, { rootFolder: true }))))
		expect(r.ok).toBe(true)
		expect(r.problem).toBeNull()
		expect(r.rootFolderCourse()).toBe('alpha')
	})

	it('a missing file gives an empty registry that is not ok, and logs an error', () => {
		const { logger, lines } = captureLogger()
		const r = loadCourseRegistry(join(dir, 'missing.json'), logger)
		expect(r.ok).toBe(false)
		expect(r.courses).toEqual([])
		expect(r.problem).toMatch(/file is missing/)
		expect(r.has('alpha')).toBe(false)
		expect(r.defaultCourse()).toBeNull()
		expect(lines.filter((l) => l.level === 50)).toHaveLength(1)
	})

	it('an invalid file (broken JSON, wrong shape) gives the same, with the reason', () => {
		const { logger, lines } = captureLogger()
		for (const content of [
			'{ not json',
			JSON.stringify({ version: 1 }),
			JSON.stringify(index(entry('a', 1, { default: 3 }))),
		]) {
			const r = loadCourseRegistry(write('bad.json', content), logger)
			expect(r.ok).toBe(false)
			expect(r.courses).toEqual([])
		}
		expect(lines.filter((l) => l.level === 50)).toHaveLength(3)
	})

	it('brokenRegistry is empty and not ok', () => {
		const r = brokenRegistry('why')
		expect(r).toMatchObject({ ok: false, problem: 'why', courses: [] })
	})

	// With the overlay applied the index is the company's (checked in overlay/tests/board-content/).
	it.skipIf(existsSync(join(__dirname, '../../../.overlay-manifest')))(
		'the committed index loads and lists exactly the demo, which is the default; no course has a root folder',
		() => {
			const r = loadCourseRegistry(COURSE_INDEX_FILE)
			expect(r.ok).toBe(true)
			expect(r.courses.map((c) => c.id)).toEqual(['demo'])
			expect(r.defaultCourse()).toBe('demo')
			expect(r.rootFolderCourse()).toBeNull()
		},
	)
})
