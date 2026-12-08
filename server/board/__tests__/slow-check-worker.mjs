// A check worker for tests: `{ sleepMs }` blocks the worker thread like a hostile slide would.
import { parentPort } from 'node:worker_threads'

parentPort.on('message', ({ id, job }) => {
	const end = Date.now() + (job.sleepMs ?? 0)
	while (Date.now() < end) {
		/* busy on purpose */
	}
	parentPort.postMessage({ id, result: { findings: [], ranAt: Date.now() } })
})
