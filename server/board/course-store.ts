/**
 * server/board/course-store.ts: the uploaded courses of this installation ("way 3": built elsewhere, pushed through the
 * API). The list lives in `<AUTH_DATA_DIR>/courses.json`, is kept in memory and written atomically (temporary file,
 * then rename), like `kurs-boards.json`. Change the file by hand only while the server is stopped.
 *
 *   { "version": 1, "courses": [ { "id", "name", "order", "guide", "current": "<stand>" | null,
 *                                  "versions": [ { "stand", "at", "by", "draftRevision" } ], "archived" } ] }
 *
 * The registry (courses.ts) merges this list with the built-in course index. A missing file means no uploaded courses;
 * an unreadable or invalid one is logged and treated as empty (nothing is deleted because of it: a room with a board
 * folder that no course explains is skipped by the cleanup).
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { GUIDE_MODES, type GuideMode } from './courses.js'
import { logger } from '../logger.js'
import { STAND_PATTERN } from './inhalt-types.js'
import { modulNamenFehler } from './module.js'

export interface UploadedVersion {
	/** `<course>@<12 hex>` */
	stand: string
	/** ISO time of the publish */
	at: string
	/** E-mail of the account behind the key or session */
	by: string
	/** Revision of the draft this version was made from */
	draftRevision: number
	/** Trainer guide of this version: `public` (in the version), `staff` (guides/<stand>.json) or `none` */
	guide?: GuideMode
}

export interface UploadedCourse {
	id: string
	name: string
	order: number
	guide: GuideMode
	current: string | null
	versions: UploadedVersion[]
	archived: boolean
}

/** Root of the installation's data: `AUTH_DATA_DIR`, else `server/data/` (read on every call). */
export function dataDir(): string {
	return process.env.AUTH_DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url))
}

export class CourseInputError extends Error {}

/** The registry file exists but cannot be read or validated: nothing is written until someone restores it. */
export class CourseStoreBrokenError extends Error {
	readonly file: string
	readonly reason: string
	constructor(file: string, reason: string) {
		super(
			`${file} exists but cannot be used (${reason}); uploads and changes of uploaded courses are refused until the file is restored or removed while the server is stopped`,
		)
		this.file = file
		this.reason = reason
	}
}

/** A version id of this course: the pattern, and the course id in front of the `@`. */
const isStandOf = (id: string, stand: unknown): stand is string =>
	typeof stand === 'string' && STAND_PATTERN.test(stand) && stand.startsWith(`${id}@`)

function valid(raw: unknown): raw is UploadedCourse {
	if (typeof raw !== 'object' || raw === null) return false
	const c = raw as Record<string, unknown>
	return (
		typeof c.id === 'string' &&
		modulNamenFehler([c.id]).length === 0 &&
		typeof c.name === 'string' &&
		c.name.trim() !== '' &&
		typeof c.order === 'number' &&
		Number.isFinite(c.order) &&
		(GUIDE_MODES as readonly unknown[]).includes(c.guide) &&
		(c.current === null || isStandOf(c.id, c.current)) &&
		typeof c.archived === 'boolean' &&
		Array.isArray(c.versions) &&
		c.versions.every(
			(v) =>
				typeof v === 'object' &&
				v !== null &&
				isStandOf(c.id as string, (v as UploadedVersion).stand) &&
				typeof (v as UploadedVersion).at === 'string' &&
				typeof (v as UploadedVersion).by === 'string' &&
				typeof (v as UploadedVersion).draftRevision === 'number',
		)
	)
}

export class CourseStore {
	private courses = new Map<string, UploadedCourse>()
	/** Counts every change; the registry rebuilds its merged view when it moves. */
	version = 0

	private readonly file: string
	private brokenReason: string | null = null

	constructor(file: string) {
		this.file = file
		let text: string
		try {
			text = readFileSync(file, 'utf8')
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
				this.markBroken(`unreadable: ${(err as Error).message}`, err)
			}
			return
		}
		try {
			const raw = JSON.parse(text) as { version?: unknown; courses?: unknown }
			if (raw.version !== 1 || !Array.isArray(raw.courses)) throw new Error('not a course list')
			for (const c of raw.courses) {
				if (!valid(c)) throw new Error('an entry is invalid')
				this.courses.set(c.id, c)
			}
		} catch (err) {
			this.courses.clear()
			this.markBroken(`invalid: ${(err as Error).message}`, err)
		}
	}

	private markBroken(reason: string, err: unknown): void {
		this.brokenReason = reason
		logger.error(
			{ file: this.file, err },
			`courses.json ${reason}. No uploaded courses are loaded and every write is refused (503) until the file is restored or removed. Nothing is deleted.`,
		)
	}

	/** Why the file could not be used; `null` when the store works. */
	get broken(): { file: string; reason: string } | null {
		return this.brokenReason === null ? null : { file: this.file, reason: this.brokenReason }
	}

	/** Throws `CourseStoreBrokenError` (and logs it) when the file did not load: no write may replace it. */
	assertWritable(): void {
		if (this.brokenReason === null) return
		const error = new CourseStoreBrokenError(this.file, this.brokenReason)
		logger.error({ file: this.file }, `Write to the uploaded courses refused: ${error.message}`)
		throw error
	}

	list(): UploadedCourse[] {
		return [...this.courses.values()]
	}

	get(id: string): UploadedCourse | undefined {
		return this.courses.get(id)
	}

	/** True when `stand` is a version of any uploaded course (such a version is never deleted). */
	isVersion(stand: string): boolean {
		for (const c of this.courses.values())
			if (c.versions.some((v) => v.stand === stand)) return true
		return false
	}

	private save(): void {
		mkdirSync(path.dirname(this.file), { recursive: true })
		const temp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`
		writeFileSync(temp, JSON.stringify({ version: 1, courses: this.list() }, null, 2))
		renameSync(temp, this.file)
		this.version++
	}

	create(input: { id: string; name: string; order: number; guide: GuideMode }): UploadedCourse {
		this.assertWritable()
		if (this.courses.has(input.id)) throw new CourseInputError('course exists')
		const course: UploadedCourse = {
			...input,
			current: null,
			versions: [],
			archived: false,
		}
		this.courses.set(course.id, course)
		try {
			this.save()
		} catch (err) {
			this.courses.delete(course.id)
			throw err
		}
		return course
	}

	/** Changes fields of a course; saves, and undoes the change in memory when saving fails. */
	update(id: string, change: (c: UploadedCourse) => void): UploadedCourse {
		this.assertWritable()
		const course = this.courses.get(id)
		if (!course) throw new CourseInputError('unknown course')
		const before = structuredClone(course)
		change(course)
		try {
			this.save()
		} catch (err) {
			this.courses.set(id, before)
			throw err
		}
		return course
	}
}

let store: CourseStore | null = null

/** The store of this process, loaded from `<data dir>/courses.json` on first use. */
export function courseStore(): CourseStore {
	store ??= new CourseStore(path.join(dataDir(), 'courses.json'))
	return store
}

/** Tests: drop the loaded store (the next use reads the file again, which is what a restart does). */
export function resetCourseStore(): void {
	store = null
}
