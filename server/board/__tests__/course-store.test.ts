/**
 * Uploaded courses: the store in the data directory, the merge into the registry, `current`, and the safety rules
 * (a lost registry entry never leads to deleted files; a version listed in the registry is never removed).
 */

import {
	existsSync,
	mkdirSync,
	readdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CourseStoreBrokenError, courseStore, resetCourseStore } from '../course-store.js'
import { courses, registryFromIndex, setCourses } from '../courses.js'
import { entferneStandWennUnbenutzt, friereInhalteEin, InhaltFehler } from '../inhalte.js'
import { createBoardPersistence } from '../persistence.js'
import { captureLogger } from './helpers.js'
import { TEST_COURSE_INDEX } from '../../../tests/course-index-fixture.js'

let dir: string
let previous: string | undefined
const STAND = 'upl@0123456789ab'

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'course-store-'))
	previous = process.env.AUTH_DATA_DIR
	process.env.AUTH_DATA_DIR = dir
	resetCourseStore()
	setCourses(registryFromIndex(TEST_COURSE_INDEX))
})
afterEach(() => {
	if (previous === undefined) delete process.env.AUTH_DATA_DIR
	else process.env.AUTH_DATA_DIR = previous
	resetCourseStore()
	setCourses(null)
	rmSync(dir, { recursive: true, force: true })
})

const create = (id = 'upl') =>
	courseStore().create({ id, name: 'Uploaded', order: 20, guide: 'none' })
const publish = (id: string, stand: string) =>
	courseStore().update(id, (c) =>
		c.versions.push({ stand, at: new Date().toISOString(), by: 'a@b.c', draftRevision: 1 }),
	)

describe('without courses.json', () => {
	it('behaves as before: the built-in registry, no file written', () => {
		expect(courses().courses.map((c) => c.id)).toEqual(TEST_COURSE_INDEX.courses.map((c) => c.id))
		expect(courses().manifestUrl('intro')).toBe('/board-content/intro/manifest.json')
		expect(existsSync(join(dir, 'courses.json'))).toBe(false)
	})
})

describe('the store', () => {
	it('survives a restart', () => {
		create()
		publish('upl', STAND)
		courseStore().update('upl', (c) => (c.current = STAND))
		resetCourseStore()
		const again = courseStore().get('upl')!
		expect(again.current).toBe(STAND)
		expect(again.versions.map((v) => v.stand)).toEqual([STAND])
		expect(courses().has('upl')).toBe(true)
	})

	it('writes atomically: the file is replaced by a rename, never written in place, and no temporary file stays', () => {
		create()
		const file = join(dir, 'courses.json')
		const inodeBefore = statSync(file).ino
		courseStore().update('upl', (c) => (c.name = 'Renamed'))
		// a new file took the place of the old one (temporary file plus rename), so a reader never sees half a write
		expect(statSync(file).ino).not.toBe(inodeBefore)
		expect(JSON.parse(readFileSync(file, 'utf8')).courses[0].name).toBe('Renamed')
		expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
	})

	it('a file that does not load makes the store broken: it lists nothing, refuses every write and stays on disk unchanged', () => {
		const bad = '{ not json'
		writeFileSync(join(dir, 'courses.json'), bad)
		resetCourseStore()
		expect(courseStore().list()).toEqual([])
		expect(courseStore().broken?.file).toBe(join(dir, 'courses.json'))
		expect(courses().courses.length).toBe(TEST_COURSE_INDEX.courses.length)
		expect(() => create()).toThrow(CourseStoreBrokenError)
		expect(() => courseStore().update('upl', () => undefined)).toThrow(CourseStoreBrokenError)
		expect(readFileSync(join(dir, 'courses.json'), 'utf8')).toBe(bad)
		expect(readdirSync(dir).filter((f) => f !== 'courses.json')).toEqual([])
	})

	it.each([
		['a file that cannot be read (a directory)', () => mkdirSync(join(dir, 'courses.json'))],
		[
			'an entry that is invalid',
			() => writeFileSync(join(dir, 'courses.json'), '{"version":1,"courses":[{"id":"x"}]}'),
		],
		[
			'a version id with another form',
			() => {
				create()
				const file = join(dir, 'courses.json')
				const data = JSON.parse(readFileSync(file, 'utf8'))
				data.courses[0].current = '../../x'
				writeFileSync(file, JSON.stringify(data))
			},
		],
		[
			'a version of another course',
			() => {
				create()
				const file = join(dir, 'courses.json')
				const data = JSON.parse(readFileSync(file, 'utf8'))
				data.courses[0].versions = [
					{ stand: 'other@0123456789ab', at: 'x', by: 'y', draftRevision: 1 },
				]
				writeFileSync(file, JSON.stringify(data))
			},
		],
	])('is broken for %s', (_name, prepare) => {
		prepare()
		resetCourseStore()
		expect(courseStore().broken).not.toBeNull()
		expect(courseStore().list()).toEqual([])
		expect(() => create('another')).toThrow(CourseStoreBrokenError)
	})

	it('rolls the change back in memory when saving fails', () => {
		create()
		rmSync(dir, { recursive: true, force: true })
		writeFileSync(dir, 'a file where the directory was') // saving now fails
		expect(() => courseStore().update('upl', (c) => (c.name = 'Other'))).toThrow()
		expect(courseStore().get('upl')!.name).toBe('Uploaded')
		rmSync(dir, { force: true })
		mkdirSync(dir)
	})
})

describe('the registry merges both kinds', () => {
	it('lists an uploaded course after the built-in ones by order, but hides it from templates until it is current', () => {
		create()
		expect(courses().has('upl')).toBe(true)
		expect(courses().courses.at(-1)!.id).toBe('upl')
		expect(
			courses()
				.boardList()
				.map((b) => b.modul),
		).not.toContain('upl')
		publish('upl', STAND)
		courseStore().update('upl', (c) => (c.current = STAND))
		expect(
			courses()
				.boardList()
				.map((b) => b.modul),
		).toContain('upl')
		expect(courses().manifestUrl('upl')).toBe(`/board/inhalt/${STAND}/manifest.json`)
		expect(courses().courses.find((c) => c.id === 'upl')!.source).toBe('uploaded')
	})

	it('never gives an uploaded course the root folder or the default', () => {
		create()
		const upl = courses().courses.find((c) => c.id === 'upl')!
		expect(upl.rootFolder).toBeUndefined()
		expect(courses().defaultCourse()).toBe('primary')
		expect(courses().rootFolderCourse()).toBe('primary')
	})

	it('a course id in both: built-in until the upload has a current version, and back after clearing it', () => {
		courseStore().create({ id: 'second', name: 'x', order: 1, guide: 'none' })
		expect(courses().courses.find((c) => c.id === 'second')!.source).toBe('both')
		expect(courses().manifestUrl('second')).toBe('/board-content/second/manifest.json')
		expect(courses().name('second')).toBe('Second')
		publish('second', 'second@aaaaaaaaaaaa')
		courseStore().update('second', (c) => (c.current = 'second@aaaaaaaaaaaa'))
		expect(courses().manifestUrl('second')).toBe('/board/inhalt/second@aaaaaaaaaaaa/manifest.json')
		expect(courses().currentVersion('second')).toBe('second@aaaaaaaaaaaa')
		courseStore().update('second', (c) => (c.current = null))
		expect(courses().manifestUrl('second')).toBe('/board-content/second/manifest.json')
	})

	it('an uploaded course with the lowest order never becomes the default while a built-in course exists', () => {
		courseStore().create({ id: 'low', name: 'Low', order: 0, guide: 'none' })
		publish('low', 'low@aaaaaaaaaaaa')
		courseStore().update('low', (c) => (c.current = 'low@aaaaaaaaaaaa'))
		expect(courses().defaultCourse()).toBe('primary')
		expect(courses().boardList()[0].modul).toBe('low')
		// the first built-in course by order when none is flagged
		const builtIn = TEST_COURSE_INDEX.courses.map((c) => ({ ...c, default: undefined }))
		setCourses(registryFromIndex({ version: 1, courses: builtIn }))
		expect(courses().defaultCourse()).toBe(builtIn.sort((a, b) => a.order - b.order)[0].id)
	})

	it('with no built-in course at all, the default is the first live uploaded course by order, then id', () => {
		setCourses(registryFromIndex({ version: 1, courses: [] }))
		const live = (id: string, order: number) => {
			courseStore().create({ id, name: id, order, guide: 'none' })
			publish(id, `${id}@aaaaaaaaaaaa`)
			courseStore().update(id, (c) => (c.current = `${id}@aaaaaaaaaaaa`))
		}
		courseStore().create({ id: 'no-version', name: 'x', order: 0, guide: 'none' })
		live('archived', 1)
		courseStore().update('archived', (c) => (c.archived = true))
		live('b-up', 2)
		live('a-up', 2)
		expect(courses().defaultCourse()).toBe('a-up')
		courseStore().update('a-up', (c) => (c.archived = true))
		expect(courses().defaultCourse()).toBe('b-up')
		courseStore().update('b-up', (c) => (c.current = null))
		expect(courses().defaultCourse()).toBeNull()
	})

	it('an archived course is no longer offered but still known', () => {
		create()
		publish('upl', STAND)
		courseStore().update('upl', (c) => ((c.current = STAND), (c.archived = true)))
		expect(
			courses()
				.boardList()
				.map((b) => b.modul),
		).not.toContain('upl')
		expect(courses().has('upl')).toBe(true)
	})
})

describe('versions and course boards', () => {
	it('a new course board gets the current version without any copying', async () => {
		create()
		publish('upl', STAND)
		courseStore().update('upl', (c) => (c.current = STAND))
		const inhalte = join(dir, 'inhalte')
		mkdirSync(join(inhalte, STAND), { recursive: true })
		expect(await friereInhalteEin('upl', { dir: inhalte })).toBe(STAND)
		// a missing version directory is an error, not a silent fallback to the built-in files
		rmSync(join(inhalte, STAND), { recursive: true })
		await expect(friereInhalteEin('upl', { dir: inhalte })).rejects.toBeInstanceOf(InhaltFehler)
	})

	it('a version listed in the registry is never removed, a foreign one still is', async () => {
		create()
		publish('upl', STAND)
		const inhalte = join(dir, 'inhalte')
		const other = 'second@bbbbbbbbbbbb'
		mkdirSync(join(inhalte, STAND), { recursive: true })
		mkdirSync(join(inhalte, other), { recursive: true })
		expect(await entferneStandWennUnbenutzt(STAND, () => false, inhalte)).toBe(false)
		expect(existsSync(join(inhalte, STAND))).toBe(true)
		expect(await entferneStandWennUnbenutzt(other, () => false, inhalte)).toBe(true)
	})
})

describe('a lost registry entry', () => {
	/** The real cleanup over a room with an old unreferenced upload next to the board of the uploaded course. */
	async function cleanupOfRoom() {
		const data = join(dir, 'board')
		mkdirSync(join(data, 'room1', 'upl'), { recursive: true })
		writeFileSync(join(data, 'room1', 'upl', 'kurs.bin'), 'x')
		mkdirSync(join(data, 'room1', 'assets'), { recursive: true })
		const asset = join(data, 'room1', 'assets', `${'a'.repeat(64)}.png`)
		writeFileSync(asset, 'png')
		const old = new Date(Date.now() - 3 * 24 * 3600 * 1000)
		utimesSync(asset, old, old)
		const { logger } = captureLogger()
		const persistence = createBoardPersistence({ dataDir: data, logger })
		const { createBoardCleanup } = await import('../cleanup.js')
		const cleanup = createBoardCleanup({
			hocuspocus: { documents: new Map() } as never,
			persistence,
			generations: { referencedAssets: async () => new Set<string>() } as never,
			dataDir: data,
			logger,
		})
		return { data, asset, persistence, cleanup }
	}

	it('with the entry the cleanup removes the old unreferenced upload (control)', async () => {
		create()
		const { asset, cleanup } = await cleanupOfRoom()
		expect((await cleanup.run()).removedAssets).toBe(1)
		expect(existsSync(asset)).toBe(false)
	})

	it('without the entry the room folder is unknown, the cleanup skips the room and deletes nothing', async () => {
		create()
		const { data, asset, persistence, cleanup } = await cleanupOfRoom()
		expect(await persistence.unknownBoardFolders('room1')).toEqual([])
		// courses.json deleted, or restored from an older backup
		rmSync(join(dir, 'courses.json'))
		resetCourseStore()
		expect(await persistence.unknownBoardFolders('room1')).toEqual(['upl'])
		expect((await cleanup.run()).removedAssets).toBe(0)
		expect(existsSync(asset)).toBe(true)
		expect(existsSync(join(data, 'room1', 'upl', 'kurs.bin'))).toBe(true)
	})

	it('a broken courses.json skips the room in the same way', async () => {
		create()
		const { asset, cleanup } = await cleanupOfRoom()
		writeFileSync(join(dir, 'courses.json'), '{ broken')
		resetCourseStore()
		expect((await cleanup.run()).removedBackups + (await cleanup.run()).removedAssets).toBe(0)
		expect(existsSync(asset)).toBe(true)
	})
})
