// Worker thread of the upload checks (upload-check.ts). Registers the TypeScript loader, then answers jobs one by one.
import { parentPort } from 'node:worker_threads'
import { register } from 'tsx/esm/api'

register()
const impl = await import('./upload-check-impl.ts')

parentPort.on('message', ({ id, job }) => {
	try {
		parentPort.postMessage({ id, result: impl.run(job) })
	} catch (err) {
		parentPort.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
	}
})
