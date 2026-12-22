/**
 * A steady interval, also in a background tab: browsers slow the timers of a hidden page down to one run per minute,
 * the timers of a worker keep their pace. Falls back to a normal interval where there is no worker.
 */
export function steadyInterval(run: () => void, ms: number): () => void {
	try {
		const worker = new Worker(new URL('./tick-worker.ts', import.meta.url), { type: 'module' })
		worker.onmessage = run
		worker.postMessage(ms)
		return () => worker.terminate()
	} catch {
		const id = setInterval(run, ms)
		return () => clearInterval(id)
	}
}
