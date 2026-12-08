/**
 * server/board/course-upload-routes.ts: uploading a course to a running server (`/api/v1/courses`).
 *
 *   GET    /api/v1/courses                      scope `read`: all courses, both kinds, with versions and manifest address
 *   POST   /api/v1/courses                      scope `content:write`: create an uploaded course `{ id, name, order?, guide? }`
 *   PATCH  /api/v1/courses/:id                  `{ name?, order?, archived? }`
 *   GET    /api/v1/courses/:id/draft            `{ revision, files: { path: { sha256, received, bytes } } }`
 *   PUT    /api/v1/courses/:id/draft/files/*    one file, raw body; checked in a worker, rejected files change nothing
 *   DELETE /api/v1/courses/:id/draft/files/*    remove a file from the draft
 *   POST   /api/v1/courses/:id/publish          (course-publish.ts)
 *   PUT    /api/v1/courses/:id/current          (course-publish.ts)
 *
 * Every writing route needs the scope `content:write` (or a trainer's cookie session; the origin check of the API
 * router applies) and answers 403 when `BOARD_UPLOADS=off`. Errors are `{ error, rule, file, line?, detail }`.
 */

import { rm } from 'node:fs/promises'
import { Router, type Request, type RequestHandler, type Response } from 'express'
import { requireScope } from '../api-key-auth.js'
import { createWindowCounter } from '../rate-limit.js'
import { checkPackPath } from '../content/paths.js'
import type { Finding } from '../content/types.js'
import {
	CourseInputError,
	CourseStoreBrokenError,
	courseStore,
	type UploadedCourse,
} from './course-store.js'
import {
	DraftError,
	deleteFile,
	kindOf,
	limitOfKind,
	loadDraft,
	putFile,
	receive,
} from './course-drafts.js'
import { addPublishRoutes } from './course-publish.js'
import { courses, GUIDE_MODES, type GuideMode } from './courses.js'
import { kursBoards } from './kurs-boards.js'
import { uploadsEnabled } from './installation.js'
import { modulNamenFehler } from './module.js'
import {
	CheckQueueFullError,
	CheckResourceError,
	CheckTimeoutError,
	checkFile,
	checkPool,
} from './upload-check.js'

const TEN_MINUTES = 10 * 60 * 1000
const MIB = 1024 * 1024
export const REQUESTS_PER_WINDOW = 600
export const BYTES_PER_WINDOW = 500 * MIB
/** Uploads of one key that may run at the same time. */
export const PARALLEL_UPLOADS = 4
/** Uploaded courses one installation may hold. */
export const MAX_UPLOADED_COURSES = 100

const requestCounter = createWindowCounter({ max: REQUESTS_PER_WINDOW, fensterMs: TEN_MINUTES })
const byteWindows = new Map<string, { start: number; bytes: number }>()
const runningUploads = new Map<string, number>()
/** What the limits are now; tests lower them (`resetUploadLimits` puts them back). */
export const uploadLimits = { bytesPerWindow: BYTES_PER_WINDOW }

/** Tests: forget the counted requests and bytes. */
export function resetUploadLimits(): void {
	requestCounter.reset()
	byteWindows.clear()
	runningUploads.clear()
	uploadLimits.bytesPerWindow = BYTES_PER_WINDOW
}

/** What the limits count: the API key, or the account for a cookie session. */
const subjectOf = (req: Request) => req.apiKey?.id ?? req.user!.email

export interface ErrorBody {
	error: string
	rule: string
	file?: string
	line?: number
	detail: string
}

export function sendError(
	res: Response,
	status: number,
	body: Omit<ErrorBody, 'error'> & { error?: string },
) {
	res.status(status).json({ error: body.error ?? body.rule, ...body })
}

export const sendFinding = (res: Response, status: number, f: Finding) =>
	sendError(res, status, { rule: f.rule, file: f.file, line: f.line, detail: f.detail })

/** 403 when the installation switched uploads off. */
export const uploadsOn: RequestHandler = (_req, res, next) => {
	if (!uploadsEnabled()) {
		sendError(res, 403, {
			rule: 'uploads-off',
			detail: 'This installation does not accept uploaded courses (BOARD_UPLOADS=off).',
		})
		return
	}
	next()
}

/** 503 when `courses.json` exists but did not load: no write may replace it (course-store.ts). */
export const storeWritable: RequestHandler = (_req, res, next) => {
	try {
		courseStore().assertWritable()
	} catch (err) {
		if (!(err instanceof CourseStoreBrokenError)) throw err
		sendError(res, 503, { rule: 'registry-broken', detail: err.message })
		return
	}
	next()
}

/** Counts the request against the window of its key; answers 429 when the window is used up. */
export const countRequest: RequestHandler = (req, res, next) => {
	const wait = requestCounter.hit(subjectOf(req))
	if (wait !== null) {
		res.setHeader('Retry-After', String(wait))
		sendError(res, 429, { rule: 'rate-limit', detail: 'too many requests in ten minutes' })
		return
	}
	next()
}

/** Counts received bytes against the window as they arrive; true when the window still has room. */
function countBytes(req: Request, bytes: number): boolean {
	const subject = subjectOf(req)
	const now = Date.now()
	let w = byteWindows.get(subject)
	if (!w || now - w.start >= TEN_MINUTES) {
		w = { start: now, bytes: 0 }
		byteWindows.set(subject, w)
	}
	w.bytes += bytes
	return w.bytes <= uploadLimits.bytesPerWindow
}

export const pathOf = (req: Request): string => {
	const p = req.params.path as unknown as string | string[]
	return Array.isArray(p) ? p.join('/') : String(p)
}

/** The uploaded course of the request, or a 404 answer. */
export function uploadedCourse(req: Request, res: Response): UploadedCourse | null {
	const course = courseStore().get(String(req.params.id))
	if (!course) {
		sendError(res, 404, { rule: 'course-unknown', detail: 'no uploaded course with this id' })
		return null
	}
	return course
}

const ORDER_DETAIL = 'order must be an integer from 0 to 9999'
const validOrder = (v: unknown): v is number =>
	typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 9999

const guideOf = (v: unknown): GuideMode | null =>
	(GUIDE_MODES as readonly unknown[]).includes(v) ? (v as GuideMode) : null

export function courseView(c: ReturnType<typeof courses>['courses'][number]) {
	const up = courseStore().get(c.id)
	return {
		id: c.id,
		name: c.name,
		order: c.order,
		guide: c.guide,
		source: c.source ?? 'builtin',
		current: c.current ?? null,
		versions: (up?.versions ?? []).map((v) => ({
			stand: v.stand,
			at: v.at,
			by: v.by,
			// what DELETE …/versions/:stand would accept: not current, and no course board records it
			deletable: v.stand !== c.current && !kursBoards().standBenutzt(v.stand),
		})),
		archived: c.archived ?? false,
		manifestUrl: courses().manifestUrl(c.id),
	}
}

export function createCourseUploadRouter(): Router {
	const router = Router()
	const read = requireScope('read')
	const write = [requireScope('content:write'), uploadsOn, storeWritable, countRequest]
	const switchCurrent = [requireScope('content:write'), storeWritable, countRequest]

	router.get('/', read, (_req, res) => {
		res.setHeader('Cache-Control', 'no-store')
		res.json({ uploads: uploadsEnabled(), courses: courses().courses.map(courseView) })
	})

	router.post('/', ...write, (req, res) => {
		const body = (req.body ?? {}) as Record<string, unknown>
		const bad = (detail: string, rule = 'course-invalid') => sendError(res, 400, { rule, detail })
		const id = body.id
		if (typeof id !== 'string' || id.length > 40 || modulNamenFehler([id]).length > 0) {
			return bad(
				'id must be lower case letters, digits and single hyphens (at most 40), and no reserved folder name',
			)
		}
		if (courseStore().get(id)) {
			return sendError(res, 409, {
				rule: 'course-exists',
				detail: 'an uploaded course with this id exists',
			})
		}
		if (courseStore().list().length >= MAX_UPLOADED_COURSES) {
			return sendError(res, 409, {
				rule: 'courses-limit',
				detail: `this installation holds at most ${MAX_UPLOADED_COURSES} uploaded courses`,
			})
		}
		if (typeof body.name !== 'string' || body.name.trim() === '' || body.name.length > 100) {
			return bad('name must be 1 to 100 characters')
		}
		const guide = body.guide === undefined ? 'none' : guideOf(body.guide)
		if (guide === null) return bad(`guide must be one of ${GUIDE_MODES.join(', ')}`)
		let order = body.order
		if (order === undefined)
			order = Math.min(9999, Math.max(0, ...courses().courses.map((c) => c.order)) + 1)
		if (!validOrder(order)) return bad(ORDER_DETAIL)
		const course = courseStore().create({ id, name: body.name.trim(), order, guide })
		req.log?.info({ course: id }, 'Uploaded course created')
		res.status(201).json(courseView(courses().courses.find((c) => c.id === course.id)!))
	})

	router.patch('/:id', ...write, (req, res) => {
		const course = uploadedCourse(req, res)
		if (!course) return
		const body = (req.body ?? {}) as Record<string, unknown>
		if (
			body.name !== undefined &&
			(typeof body.name !== 'string' || body.name.trim() === '' || body.name.length > 100)
		) {
			return sendError(res, 400, {
				rule: 'course-invalid',
				detail: 'name must be 1 to 100 characters',
			})
		}
		if (body.order !== undefined && !validOrder(body.order)) {
			return sendError(res, 400, { rule: 'course-invalid', detail: ORDER_DETAIL })
		}
		if (body.archived !== undefined && typeof body.archived !== 'boolean') {
			return sendError(res, 400, {
				rule: 'course-invalid',
				detail: 'archived must be true or false',
			})
		}
		courseStore().update(course.id, (c) => {
			if (typeof body.name === 'string') c.name = body.name.trim()
			if (typeof body.order === 'number') c.order = body.order
			if (typeof body.archived === 'boolean') c.archived = body.archived
		})
		res.json(courseView(courses().courses.find((c) => c.id === course.id)!))
	})

	router.get('/:id/draft', read, async (req, res) => {
		const course = uploadedCourse(req, res)
		if (!course) return
		const state = await loadDraft(course.id)
		res.setHeader('Cache-Control', 'no-store')
		res.json({ revision: state.revision, updatedAt: state.updatedAt, files: state.files })
	})

	router.put('/:id/draft/files/*path', ...write, async (req, res) => {
		const course = uploadedCourse(req, res)
		if (!course) return
		const file = pathOf(req)
		if (course.archived) {
			return sendError(res, 409, {
				rule: 'course-archived',
				file,
				detail: 'an archived course takes no uploads',
			})
		}
		const badPath = checkPackPath(file)
		if (badPath) return sendError(res, 422, { ...badPath, file })
		const kind = kindOf(file)
		if (kind === null) {
			return sendError(res, 422, {
				rule: 'file-not-allowed',
				file,
				detail: 'no file of this name or type belongs in a pack here',
			})
		}
		const limit = limitOfKind(kind)
		if (Number(req.headers['content-length'] ?? 0) > limit) {
			return sendError(res, 413, { rule: 'file-too-large', file, detail: `at most ${limit} bytes` })
		}
		const subject = subjectOf(req)
		if ((runningUploads.get(subject) ?? 0) >= PARALLEL_UPLOADS) {
			res.setHeader('Retry-After', '5')
			return sendError(res, 429, {
				rule: 'too-many-uploads',
				file,
				detail: `at most ${PARALLEL_UPLOADS} uploads of one key may run at the same time`,
			})
		}
		runningUploads.set(subject, (runningUploads.get(subject) ?? 0) + 1)
		try {
			// the window of bytes is counted while the file streams in: a flood stops at the limit, not after it
			const received = await receive(course.id, req, limit, file, (n) => countBytes(req, n))
			let result
			try {
				result = await checkFile(checkPool(), {
					op: 'file',
					course: course.id,
					path: file,
					tmp: received.tmp,
				})
			} catch (err) {
				await rm(received.tmp, { force: true })
				throw err
			}
			if (result.findings.length > 0) {
				await rm(received.tmp, { force: true })
				const first = result.findings[0]
				return res.status(422).json({
					error: first.rule,
					rule: first.rule,
					file: first.file,
					line: first.line,
					detail: first.detail,
					findings: result.findings,
				})
			}
			const state = await putFile(course.id, file, received, result.serialized)
			const entry = state.files[file]
			res.json({
				path: file,
				sha256: entry.sha256,
				received: entry.received,
				bytes: entry.bytes,
				revision: state.revision,
			})
		} catch (err) {
			if (err instanceof DraftError && err.rule === 'rate-limit-bytes') {
				res.setHeader('Retry-After', '600')
			}
			handle(req, res, err, file)
		} finally {
			const left = (runningUploads.get(subject) ?? 1) - 1
			if (left > 0) runningUploads.set(subject, left)
			else runningUploads.delete(subject)
		}
	})

	router.delete('/:id/draft/files/*path', ...write, async (req, res) => {
		const course = uploadedCourse(req, res)
		if (!course) return
		const file = pathOf(req)
		const state = await deleteFile(course.id, file)
		if (state === false) {
			return sendError(res, 404, {
				rule: 'file-unknown',
				file,
				detail: 'this file is not in the draft',
			})
		}
		res.json({ path: file, revision: state.revision })
	})

	addPublishRoutes(router, { write, switchCurrent, uploadedCourse, sendError, handle, courseView })
	return router
}

/** Maps what can go wrong while a file is received and checked to an answer. */
export function handle(req: Request, res: Response, err: unknown, file?: string): void {
	if (res.headersSent) return
	if (err instanceof DraftError) {
		sendError(res, err.status, { rule: err.rule, file: err.file ?? file, detail: err.message })
	} else if (err instanceof CheckTimeoutError) {
		sendError(res, 422, { rule: 'check-timeout', file, detail: err.message })
	} else if (err instanceof CheckResourceError) {
		sendError(res, 422, { rule: 'check-resources', file, detail: err.message })
	} else if (err instanceof CheckQueueFullError) {
		res.setHeader('Retry-After', '5')
		sendError(res, 429, { rule: 'check-queue-full', file, detail: err.message })
	} else if (err instanceof CourseStoreBrokenError) {
		sendError(res, 503, { rule: 'registry-broken', file, detail: err.message })
	} else if (err instanceof CourseInputError) {
		sendError(res, 400, { rule: 'course-invalid', detail: err.message })
	} else {
		req.log?.error({ err }, 'Course upload failed')
		sendError(res, 500, {
			rule: 'internal',
			file,
			detail: 'the server could not handle this request',
		})
	}
}
