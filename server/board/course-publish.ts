/**
 * server/board/course-publish.ts: publishing a draft as an immutable version, and choosing the current version.
 *
 *   POST /api/v1/courses/:id/publish   `{ draftRevision, activate? }` -> `{ stand, previewUrl, removedFrames, findings: [] }`
 *   PUT  /api/v1/courses/:id/current   `{ stand | null }`
 *
 * Publishing checks the whole draft with the pack check (in the worker, 60 s), then builds `inhalte/<stand>/` with
 * `friereInhalteEin` from the draft folder. The version id covers the manifest and the list of `path sha256` of every
 * file, so two drafts with one manifest and different slide HTML get different ids. The staff trainer guide is not part
 * of the version (versions are readable by every session): it goes to `guides/<stand>.json`.
 * Nothing becomes current unless `activate` says so.
 */

import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Request, RequestHandler, Response, Router } from 'express'
import { dataDir, courseStore, type UploadedCourse } from './course-store.js'
import { draftDir, loadDraft, withDraftLock } from './course-drafts.js'
import { courses, type GuideMode } from './courses.js'
import { InhaltFehler, inhalteDir, standardQuelle } from './inhalte.js'
import { buildVersion, versionPaths } from './course-version.js'
import { kursBoards } from './kurs-boards.js'
import { PublishQueueFullError, publishQueue } from './publish-queue.js'
import { checkPackJob, checkPool } from './upload-check.js'
import type { ErrorBody } from './course-upload-routes.js'

export interface RemovedFrame {
	id: string
	title: string
}

export interface PublishHelpers {
	write: RequestHandler[]
	/** Like `write`, but also answers while `BOARD_UPLOADS=off`: taking a bad version back must stay possible. */
	switchCurrent: RequestHandler[]
	uploadedCourse(req: Request, res: Response): UploadedCourse | null
	sendError(
		res: Response,
		status: number,
		body: Omit<ErrorBody, 'error'> & { error?: string },
	): void
	handle(req: Request, res: Response, err: unknown, file?: string): void
	courseView(c: ReturnType<typeof courses>['courses'][number]): unknown
}

/** Versions one uploaded course may hold (deleting one that is not current makes room). */
export const MAX_VERSIONS = 200

const publishing = new Set<string>()

const sha256Of = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

function hashFile(file: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const hash = createHash('sha256')
		createReadStream(file)
			.on('data', (chunk) => hash.update(chunk))
			.on('error', reject)
			.on('end', () => resolve(hash.digest('hex')))
	})
}

/** Version id: the course, then 12 hex characters over the manifest and every `path sha256`, sorted by path. */
export function versionId(
	course: string,
	manifestSha: string,
	files: Record<string, string>,
): string {
	const lines = Object.keys(files)
		.sort()
		.map((p) => `${p} ${files[p]}`)
	return `${course}@${sha256Of(`${manifestSha}\n${lines.join('\n')}`).slice(0, 12)}`
}

interface FrameInfo {
	id: string
	titel?: string
}
const framesOf = (manifest: unknown): FrameInfo[] => {
	const frames = (manifest as { frames?: unknown })?.frames
	return Array.isArray(frames)
		? (frames as FrameInfo[]).filter((f) => typeof f?.id === 'string')
		: []
}

/** Frame ids of what is current for the course now (uploaded version or the built-in files); `null` if unreadable. */
async function currentFrames(course: string): Promise<FrameInfo[] | null> {
	try {
		const stand = courses().currentVersion(course)
		const bytes = stand
			? await readFile(path.join(inhalteDir(), stand, 'manifest.json'))
			: await standardQuelle().lies(course, 'manifest.json')
		return framesOf(JSON.parse(bytes.toString('utf8')))
	} catch {
		return null
	}
}

/** Frames of the current version that the new manifest no longer has. */
export function removedFramesOf(before: FrameInfo[] | null, after: FrameInfo[]): RemovedFrame[] {
	if (!before) return []
	const kept = new Set(after.map((f) => f.id))
	return before.filter((f) => !kept.has(f.id)).map((f) => ({ id: f.id, title: f.titel ?? f.id }))
}

export function addPublishRoutes(router: Router, h: PublishHelpers): void {
	router.post('/:id/publish', ...h.write, async (req, res) => {
		const course = h.uploadedCourse(req, res)
		if (!course) return
		const body = (req.body ?? {}) as { draftRevision?: unknown; activate?: unknown }
		if (
			!Number.isInteger(body.draftRevision) ||
			(body.activate !== undefined && typeof body.activate !== 'boolean')
		) {
			return h.sendError(res, 400, {
				rule: 'publish-invalid',
				detail: 'send { draftRevision: <integer>, activate?: true|false }',
			})
		}
		if (publishing.has(course.id)) {
			return h.sendError(res, 409, {
				rule: 'publish-in-progress',
				detail: 'another publish of this course is running',
			})
		}
		publishing.add(course.id)
		try {
			// one publish at a time on this server; the running one holds the lock of the draft, so a file that
			// arrives meanwhile waits and lands after it
			const result = await publishQueue.run(() =>
				withDraftLock(course.id, () => publish(req, res, course, body)),
			)
			if (result) res.json(result)
		} catch (err) {
			if (err instanceof PublishQueueFullError) {
				res.setHeader('Retry-After', '30')
				return h.sendError(res, 429, { rule: 'publish-queue-full', detail: err.message })
			}
			h.handle(req, res, err)
		} finally {
			publishing.delete(course.id)
		}
	})

	async function publish(
		req: Request,
		res: Response,
		course: UploadedCourse,
		body: { draftRevision?: unknown; activate?: unknown },
	) {
		const state = await loadDraft(course.id)
		if (state.revision !== body.draftRevision) {
			h.sendError(res, 409, {
				rule: 'draft-changed',
				detail: `the draft is at revision ${state.revision}, not ${String(body.draftRevision)}`,
			})
			return null
		}
		const dir = draftDir(course.id)
		const paths = Object.keys(state.files).sort()
		if (!paths.includes('manifest.json')) {
			h.sendError(res, 422, {
				rule: 'manifest-missing',
				file: 'manifest.json',
				detail: 'a pack needs a manifest.json',
			})
			return null
		}
		// what is on disk is what draft.json says (a crash between two writes, or a hand edit, must not be published)
		const hashes: Record<string, string> = {}
		for (const p of paths) {
			const sha = await hashFile(path.join(dir, ...p.split('/'))).catch(() => null)
			if (sha !== state.files[p].sha256) {
				h.sendError(res, 409, {
					rule: 'draft-corrupt',
					file: p,
					detail: 'the file on disk differs from the draft record; upload it again',
				})
				return null
			}
			hashes[p] = sha
		}

		const checked = await checkPackJob(checkPool(), {
			op: 'pack',
			course: course.id,
			dir,
			files: paths,
		})
		if (checked.findings.length > 0) {
			const first = checked.findings[0]
			res.status(422).json({
				error: first.rule,
				rule: first.rule,
				file: first.file,
				line: first.line,
				detail: first.detail,
				findings: checked.findings,
			})
			return null
		}

		const manifestBytes = await readFile(path.join(dir, 'manifest.json'))
		const manifest = JSON.parse(manifestBytes.toString('utf8')) as {
			leitfaden?: { oeffentlich?: boolean }
		}
		const stand = versionId(course.id, hashes['manifest.json'], hashes)
		const known = courseStore().get(course.id)?.versions ?? []
		if (known.length >= MAX_VERSIONS && !known.some((v) => v.stand === stand)) {
			h.sendError(res, 409, {
				rule: 'versions-limit',
				detail: `a course may hold at most ${MAX_VERSIONS} versions; delete one that is not current first (DELETE /api/v1/courses/${course.id}/versions/<version>)`,
			})
			return null
		}
		const removedFrames = removedFramesOf(await currentFrames(course.id), framesOf(manifest))
		const guide: GuideMode = manifest.leitfaden?.oeffentlich
			? 'public'
			: paths.includes('leitfaden.json')
				? 'staff'
				: 'none'

		// every address of the manifest and of the slides must lead to a file the version will hold
		const inVersion = new Set(versionPaths(paths))
		const unlisted = checked.references.filter((r) => !inVersion.has(r))
		if (unlisted.length > 0) {
			const findings = unlisted.map((r) => ({
				rule: 'reference-not-in-version',
				file: r,
				detail: `${r} is referred to, but is not a file that a version holds (the staff guide, the import report and files outside the pack folders are not published)`,
			}))
			res.status(422).json({ error: findings[0].rule, ...findings[0], findings })
			return null
		}
		try {
			await buildVersion({ course: course.id, stand, draftDir: dir, hashes })
		} catch (err) {
			if (err instanceof InhaltFehler) {
				h.sendError(res, 422, { rule: 'version-build-failed', detail: err.message })
				return null
			}
			throw err
		}
		if (guide === 'staff') {
			const guides = path.join(dataDir(), 'guides')
			await mkdir(guides, { recursive: true })
			const target = path.join(guides, `${stand}.json`)
			const temp = `${target}.tmp`
			await writeFile(temp, await readFile(path.join(dir, 'leitfaden.json')))
			await rename(temp, target)
		}
		const activate = body.activate === true
		courseStore().update(course.id, (c) => {
			if (!c.versions.some((v) => v.stand === stand)) {
				c.versions.push({
					stand,
					at: new Date().toISOString(),
					by: req.user!.email,
					draftRevision: state.revision,
					guide,
				})
			}
			if (activate) c.current = stand
		})
		req.log?.info(
			{ course: course.id, stand, activate, removed: removedFrames.length },
			'Course version published',
		)
		return {
			stand,
			previewUrl: `/board/inhalt/${stand}/manifest.json`,
			current: activate,
			removedFrames,
			findings: [],
		}
	}

	/**
	 * Removes a version that is not current and that no course board records. The registry entry goes first (one
	 * synchronous step after the checks, so nothing can pick the version in between), then the folder and the staff
	 * guide. The marker protects the folder from the cleanup, so it is removed here on purpose.
	 */
	router.delete('/:id/versions/:stand', ...h.write, async (req, res) => {
		const course = h.uploadedCourse(req, res)
		if (!course) return
		const stand = String(req.params.stand)
		if (!course.versions.some((v) => v.stand === stand)) {
			return h.sendError(res, 404, {
				rule: 'version-unknown',
				detail: 'this version does not belong to this course',
			})
		}
		if (course.current === stand) {
			return h.sendError(res, 409, {
				rule: 'version-current',
				detail: 'this version is current; switch to another one or to the built-in files first',
			})
		}
		if (kursBoards().standBenutzt(stand)) {
			return h.sendError(res, 409, {
				rule: 'version-in-use',
				detail: 'a course board shows this version; delete that board first',
			})
		}
		if (publishing.has(course.id)) {
			return h.sendError(res, 409, {
				rule: 'publish-in-progress',
				detail: 'a publish of this course is running',
			})
		}
		try {
			courseStore().update(course.id, (c) => {
				c.versions = c.versions.filter((v) => v.stand !== stand)
			})
			await rm(path.join(inhalteDir(), stand), { recursive: true, force: true })
			await rm(path.join(dataDir(), 'guides', `${stand}.json`), { force: true })
		} catch (err) {
			return h.handle(req, res, err)
		}
		req.log?.info({ course: course.id, stand }, 'Course version deleted')
		res.json(h.courseView(courses().courses.find((c) => c.id === course.id)!))
	})

	router.put('/:id/current', ...h.switchCurrent, (req, res) => {
		const course = h.uploadedCourse(req, res)
		if (!course) return
		const stand = (req.body as { stand?: unknown } | undefined)?.stand
		if (stand !== null && typeof stand !== 'string') {
			return h.sendError(res, 400, {
				rule: 'current-invalid',
				detail: 'send { stand: "<version>" } or { stand: null }',
			})
		}
		if (stand !== null && !course.versions.some((v) => v.stand === stand)) {
			return h.sendError(res, 404, {
				rule: 'version-unknown',
				detail: 'this version does not belong to this course',
			})
		}
		if (stand !== null && !existsSync(path.join(inhalteDir(), stand))) {
			return h.sendError(res, 409, {
				rule: 'version-missing',
				detail: 'the files of this version are not on the server',
			})
		}
		courseStore().update(course.id, (c) => {
			c.current = stand
		})
		req.log?.info({ course: course.id, stand }, 'Current course version set')
		res.json(h.courseView(courses().courses.find((c) => c.id === course.id)!))
	})
}
