/**
 * server/board/upload-check.ts: runs the checks of `server/content/` for the upload API, off the event loop.
 *
 * A hostile slide can keep the checker busy for seconds. Every check therefore runs in a worker thread with a hard
 * wall-clock limit (5 s per file, 60 s per publish): a worker that exceeds it is terminated and the job is rejected
 * with the rule `check-timeout`. At most two checks run at the same time; the rest wait in a bounded queue, and a full
 * queue is answered with 429 by the routes (`CheckQueueFullError`).
 */

import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import type { CheckJob, FileCheckResult, PackCheckResult } from './upload-check-impl.js'

export const FILE_CHECK_MS = 5_000
export const PACK_CHECK_MS = 60_000

export class CheckTimeoutError extends Error {
	constructor(readonly ms: number) {
		super(`the check took longer than ${ms} ms`)
	}
}
export class CheckQueueFullError extends Error {}
/** The check used more memory than a worker may (`WORKER_HEAP_MB`) and was stopped. */
export class CheckResourceError extends Error {
	constructor() {
		super(`the check needed more than ${WORKER_HEAP_MB} MB of memory`)
	}
}

/** Heap a check worker may use; beyond it the worker is stopped, the server is not. */
export const WORKER_HEAP_MB = 256

interface Pending {
	resolve(value: unknown): void
	reject(error: Error): void
	timer: NodeJS.Timeout
}
interface Slot {
	worker: Worker
	busy: Pending | null
	id: number
}
interface Waiting {
	job: unknown
	ms: number
	resolve(value: unknown): void
	reject(error: Error): void
}

export interface CheckPoolOptions {
	/** Worker script; tests pass a slow one */
	workerFile?: string
	maxConcurrent?: number
	maxQueued?: number
}

export class CheckPool {
	private readonly workerFile: string
	private readonly max: number
	private readonly maxQueued: number
	private readonly slots: Slot[] = []
	private readonly queue: Waiting[] = []
	private nextId = 1
	private closed = false

	constructor(options: CheckPoolOptions = {}) {
		this.workerFile =
			options.workerFile ?? fileURLToPath(new URL('./upload-check-worker.mjs', import.meta.url))
		this.max = options.maxConcurrent ?? 2
		this.maxQueued = options.maxQueued ?? 64
	}

	/** Runs one job; rejects with `CheckTimeoutError` or `CheckQueueFullError`. */
	run<T>(job: unknown, ms: number): Promise<T> {
		if (this.closed) return Promise.reject(new Error('check pool closed'))
		return new Promise<T>((resolve, reject) => {
			const waiting: Waiting = { job, ms, resolve: resolve as (v: unknown) => void, reject }
			const free = this.slots.find((s) => s.busy === null)
			if (free) return this.start(free, waiting)
			if (this.slots.length < this.max) return this.start(this.spawn(), waiting)
			if (this.queue.length >= this.maxQueued) {
				reject(new CheckQueueFullError('too many checks are waiting'))
				return
			}
			this.queue.push(waiting)
		})
	}

	private spawn(): Slot {
		// execArgv empty: the worker registers the TypeScript loader itself, whatever the parent was started with
		const worker = new Worker(this.workerFile, {
			execArgv: [],
			resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
		})
		const slot: Slot = { worker, busy: null, id: 0 }
		worker.on('message', (msg: { id: number; result?: unknown; error?: string }) => {
			const pending = slot.busy
			if (!pending || msg.id !== slot.id) return
			clearTimeout(pending.timer)
			slot.busy = null
			if (msg.error !== undefined) pending.reject(new Error(msg.error))
			else pending.resolve(msg.result)
			this.next(slot)
		})
		const lost = (reason: Error) => {
			const pending = slot.busy
			slot.busy = null
			const at = this.slots.indexOf(slot)
			if (at >= 0) this.slots.splice(at, 1)
			if (pending) {
				clearTimeout(pending.timer)
				pending.reject(reason)
			}
			this.pump()
		}
		worker.on('error', (err) =>
			lost(
				(err as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY'
					? new CheckResourceError()
					: err,
			),
		)
		worker.on('exit', () => lost(new Error('the check worker stopped')))
		this.slots.push(slot)
		return slot
	}

	private start(slot: Slot, waiting: Waiting): void {
		const id = this.nextId++
		slot.id = id
		const timer = setTimeout(() => {
			if (slot.busy === null || slot.id !== id) return
			const pending = slot.busy
			slot.busy = null
			const at = this.slots.indexOf(slot)
			if (at >= 0) this.slots.splice(at, 1)
			void slot.worker.terminate()
			pending.reject(new CheckTimeoutError(waiting.ms))
			this.pump()
		}, waiting.ms)
		slot.busy = { resolve: waiting.resolve, reject: waiting.reject, timer }
		slot.worker.postMessage({ id, job: waiting.job })
	}

	private next(slot: Slot): void {
		const waiting = this.queue.shift()
		if (waiting) this.start(slot, waiting)
	}

	private pump(): void {
		while (this.queue.length > 0 && this.slots.length < this.max) {
			this.start(this.spawn(), this.queue.shift()!)
		}
	}

	/** Stops all workers (end of a test, shutdown); waiting jobs are rejected. */
	async close(): Promise<void> {
		this.closed = true
		for (const w of this.queue.splice(0)) w.reject(new Error('check pool closed'))
		await Promise.all(
			this.slots.splice(0).map((s) => {
				if (s.busy) {
					clearTimeout(s.busy.timer)
					s.busy.reject(new Error('check pool closed'))
				}
				return s.worker.terminate()
			}),
		)
	}
}

let shared: CheckPool | null = null
/** The pool of this process (two workers). */
export function checkPool(): CheckPool {
	shared ??= new CheckPool()
	return shared
}
/** Tests: replace the shared pool (`null` closes and drops it). */
export async function setCheckPool(pool: CheckPool | null): Promise<void> {
	const old = shared
	shared = pool
	await old?.close()
}

export const checkFile = (pool: CheckPool, job: Extract<CheckJob, { op: 'file' }>) =>
	pool.run<FileCheckResult>(job, FILE_CHECK_MS)
export const checkPackJob = (pool: CheckPool, job: Extract<CheckJob, { op: 'pack' }>) =>
	pool.run<PackCheckResult>(job, PACK_CHECK_MS)
