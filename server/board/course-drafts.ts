/**
 * server/board/course-drafts.ts: the draft of an uploaded course, `<AUTH_DATA_DIR>/drafts/<id>/`.
 *
 * The folder has exactly the layout of a built course (manifest.json, slides/, thumbs/ ...), so a publish can hand it
 * to the same freezing code as a built one. Beside it, in the folder `.state` (a name no pack path can have: pack
 * paths do not start with a dot), lie `draft.json` (revision, update time, and per file `sha256` of the stored bytes,
 * `received` = sha256 of the bytes that arrived, and `bytes`) and `.tmp/` for uploads that are being received. Nothing
 * in `.tmp/` survives a restart.
 *
 * All changes of one course go through one lock; the checks and the receiving of a file happen outside it.
 * A draft file is only ever replaced by a rename of a temporary file (`installDraftFile`), never written in place.
 */

import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { checkPackPath, checkPathCollisions } from '../content/paths.js'
import { classifyPackFile, SIZE_LIMITS, type FileKind } from '../content/files-check.js'
import { lenientAllowances } from './upload-check-impl.js'
import { dataDir } from './course-store.js'

const MIB = 1024 * 1024

/** What a version may hold (design C.4): files without the large kinds, and the large ones separately. */
export const VERSION_LIMIT = 100 * MIB
export const LARGE_FILES_LIMIT = 1024 * MIB
const LARGE_KINDS: readonly FileKind[] = ['video', 'interactive-file']

export interface DraftFile {
	/** sha256 of the stored bytes (for a slide: of the serialisation that was checked) */
	sha256: string
	/** sha256 of the bytes as they arrived */
	received: string
	bytes: number
}
export interface DraftState {
	revision: number
	updatedAt: string
	files: Record<string, DraftFile>
}

export class DraftError extends Error {
	constructor(
		readonly status: number,
		readonly rule: string,
		message: string,
		readonly file?: string,
	) {
		super(message)
	}
}

export const draftsRoot = () => path.join(dataDir(), 'drafts')
export const draftDir = (id: string) => path.join(draftsRoot(), id)
const stateDir = (id: string) => path.join(draftDir(id), '.state')
const tmpDir = (id: string) => path.join(stateDir(id), 'tmp')

const states = new Map<string, DraftState>()
const locks = new Map<string, Promise<unknown>>()
const loads = new Map<string, Promise<DraftState>>()

/** Tests: forget what is cached (a restart). */
export function resetDrafts(): void {
	states.clear()
	locks.clear()
	loads.clear()
}

/** Runs `fn` after every earlier change of this course. */
export function withDraftLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
	const run = (locks.get(id) ?? Promise.resolve()).then(fn, fn)
	locks.set(
		id,
		run.catch(() => undefined),
	)
	return run
}

/**
 * The state of a draft. The first load after a start is one cached promise per course: whatever was being received when
 * the process stopped is removed once, before anything new arrives, and two first requests never remove each other's
 * temporary files.
 */
export function loadDraft(id: string): Promise<DraftState> {
	const cached = states.get(id)
	if (cached) return Promise.resolve(cached)
	let loading = loads.get(id)
	if (!loading) {
		loading = readDraft(id).then(
			(state) => {
				states.set(id, state)
				loads.delete(id)
				return state
			},
			(err) => {
				loads.delete(id)
				throw err
			},
		)
		loads.set(id, loading)
	}
	return loading
}

async function readDraft(id: string): Promise<DraftState> {
	let state: DraftState = { revision: 0, updatedAt: new Date(0).toISOString(), files: {} }
	try {
		state = JSON.parse(await readFile(path.join(stateDir(id), 'draft.json'), 'utf8')) as DraftState
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
	}
	// whatever was being received when the process stopped is gone
	await rm(tmpDir(id), { recursive: true, force: true })
	return state
}

async function saveDraft(id: string, state: DraftState): Promise<void> {
	await mkdir(stateDir(id), { recursive: true })
	const file = path.join(stateDir(id), 'draft.json')
	const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
	await writeFile(temp, JSON.stringify(state))
	await rename(temp, file)
}

/**
 * The only way bytes get into a draft file: a temporary file of this draft is renamed over the target. A draft file is
 * never written in place, so it gets a new inode every time. A published version hard-links the draft's files
 * (course-version.ts) and relies on exactly that: replacing a draft file leaves the bytes of every version alone.
 */
async function installDraftFile(id: string, tmp: string, target: string): Promise<void> {
	if (!tmp.startsWith(tmpDir(id) + path.sep)) {
		throw new Error(`a draft file is installed from the temporary folder of its draft only: ${tmp}`)
	}
	await rename(tmp, target)
}

export interface Receiving {
	tmp: string
	received: string
	bytes: number
}

/** The kind a path will have, judged before the manifest is known (the whole check at publish decides for real). */
export function kindOf(file: string): FileKind | null {
	return classifyPackFile(file, lenientAllowances(file))
}

/**
 * Streams a request body into a temporary file of the draft and hashes it on the way. Stops at `limit` bytes
 * (`file-too-large`, 413) and leaves no file behind when the body breaks off.
 */
export async function receive(
	id: string,
	body: Readable,
	limit: number,
	file: string,
	/** Called with the size of every chunk as it arrives; `false` stops the upload (the byte window of the key is used up). */
	onBytes?: (bytes: number) => boolean,
): Promise<Receiving> {
	await loadDraft(id) // clears what an earlier process left in .tmp before anything new is put there
	await mkdir(tmpDir(id), { recursive: true })
	const tmp = path.join(tmpDir(id), randomBytes(8).toString('hex'))
	const hash = createHash('sha256')
	let bytes = 0
	const out = createWriteStream(tmp, { flags: 'wx' })
	const closed = new Promise<void>((resolve) => out.once('close', () => resolve()))
	try {
		await new Promise<void>((resolve, reject) => {
			let done = false
			const fail = (err: Error) => {
				if (done) return
				done = true
				body.unpipe(out)
				out.destroy()
				reject(err)
			}
			body.on('data', (chunk: Buffer) => {
				bytes += chunk.length
				if (onBytes && !onBytes(chunk.length)) {
					fail(new DraftError(429, 'rate-limit-bytes', 'too many bytes in ten minutes', file))
					return
				}
				if (bytes > limit) {
					fail(new DraftError(413, 'file-too-large', `more than ${limit} bytes`, file))
					return
				}
				hash.update(chunk)
			})
			body.on('error', fail)
			body.on('aborted', () =>
				fail(new DraftError(400, 'upload-interrupted', 'upload broke off', file)),
			)
			body.on('close', () => {
				if (!done && !body.readableEnded) {
					fail(new DraftError(400, 'upload-interrupted', 'upload broke off', file))
				}
			})
			out.on('error', fail)
			out.on('finish', () => {
				if (done) return
				done = true
				resolve()
			})
			body.pipe(out)
		})
	} catch (err) {
		// the file may still be opening: wait until the stream is closed, then remove what it created
		out.destroy()
		await closed
		await rm(tmp, { force: true })
		throw err
	}
	return { tmp, received: hash.digest('hex'), bytes }
}

export function sha256(bytes: Buffer | string): string {
	return createHash('sha256').update(bytes).digest('hex')
}

/** Sizes of the draft as publish counts them: without the large kinds, and the large kinds alone. */
export function sizesOf(
	files: Record<string, DraftFile>,
	except?: string,
): { small: number; large: number } {
	let small = 0
	let large = 0
	for (const [p, f] of Object.entries(files)) {
		if (p === except) continue
		if (LARGE_KINDS.includes(kindOf(p) as FileKind)) large += f.bytes
		else small += f.bytes
	}
	return { small, large }
}

/** Largest body a file of this kind may have, so a request can be refused before it is read. */
export function limitOfKind(kind: FileKind): number {
	return SIZE_LIMITS[kind]
}

/**
 * Moves a checked temporary file into the draft. `stored` replaces the received bytes (the serialisation of a slide).
 * Throws `DraftError` for limits and path collisions; the temporary file is always gone afterwards.
 */
export async function putFile(
	id: string,
	file: string,
	received: Receiving,
	stored?: string,
): Promise<DraftState> {
	try {
		let bytes = received.bytes
		let sha = received.received
		if (stored !== undefined) {
			const buffer = Buffer.from(stored, 'utf8')
			await writeFile(received.tmp, buffer)
			bytes = buffer.length
			sha = sha256(buffer)
		}
		return await withDraftLock(id, async () => {
			const state = await loadDraft(id)
			const kind = kindOf(file) as FileKind
			const others = sizesOf(state.files, file)
			const large = LARGE_KINDS.includes(kind)
			if (large ? others.large + bytes > LARGE_FILES_LIMIT : others.small + bytes > VERSION_LIMIT) {
				throw new DraftError(
					413,
					large ? 'large-files-too-large' : 'version-too-large',
					large
						? `large files of a course may take ${LARGE_FILES_LIMIT} bytes`
						: `a version without large files may take ${VERSION_LIMIT} bytes`,
					file,
				)
			}
			const collision = checkPathCollisions([
				...Object.keys(state.files).filter((p) => p !== file),
				file,
			])
			if (collision.length > 0) {
				throw new DraftError(422, collision[0].rule, collision[0].detail, file)
			}
			const target = path.join(draftDir(id), ...file.split('/'))
			await mkdir(path.dirname(target), { recursive: true })
			await installDraftFile(id, received.tmp, target)
			const next: DraftState = {
				revision: state.revision + 1,
				updatedAt: new Date().toISOString(),
				files: { ...state.files, [file]: { sha256: sha, received: received.received, bytes } },
			}
			await saveDraft(id, next)
			states.set(id, next)
			return next
		})
	} finally {
		await rm(received.tmp, { force: true })
	}
}

/** Removes a file from the draft; `false` when it was not there. */
export async function deleteFile(id: string, file: string): Promise<DraftState | false> {
	return withDraftLock(id, async () => {
		const state = await loadDraft(id)
		// an own entry only: `constructor`, `__proto__` and `toString` are not files of the draft
		if (!Object.hasOwn(state.files, file) || checkPackPath(file) !== null) return false
		const files = { ...state.files }
		delete files[file]
		const next: DraftState = {
			revision: state.revision + 1,
			updatedAt: new Date().toISOString(),
			files,
		}
		await rm(path.join(draftDir(id), ...file.split('/')), { force: true })
		await saveDraft(id, next)
		states.set(id, next)
		return next
	})
}
