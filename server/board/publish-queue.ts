/**
 * server/board/publish-queue.ts: one publish at a time per server. A publish hashes every file of the draft and links
 * or copies it into the version, which is disk and CPU work the rest of the server should not wait for in parallel.
 * Further publishes wait in a queue of at most `MAX_WAITING`; beyond that the route answers 429.
 */

export const MAX_WAITING = 8

export class PublishQueueFullError extends Error {
	constructor() {
		super(
			`${MAX_WAITING} publishes are already waiting for the one that is running; try again later`,
		)
	}
}

export class PublishQueue {
	private running = false
	private readonly waiting: Array<() => void> = []

	constructor(private readonly maxWaiting = MAX_WAITING) {}

	/** Publishes that run or wait. */
	get size(): number {
		return this.waiting.length + (this.running ? 1 : 0)
	}

	async run<T>(task: () => Promise<T>): Promise<T> {
		if (this.running) {
			if (this.waiting.length >= this.maxWaiting) throw new PublishQueueFullError()
			await new Promise<void>((resolve) => this.waiting.push(resolve))
		} else {
			this.running = true
		}
		try {
			return await task()
		} finally {
			const next = this.waiting.shift()
			if (next)
				next() // the slot passes on without being free in between
			else this.running = false
		}
	}
}

export const publishQueue = new PublishQueue()
