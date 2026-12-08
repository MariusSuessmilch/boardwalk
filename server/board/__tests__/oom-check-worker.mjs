// A check worker for tests: allocates until its heap limit is hit, like a file that makes the checker use too much memory.
import { parentPort } from 'node:worker_threads'

parentPort.on('message', () => {
	const keep = []
	for (;;) keep.push(new Array(1_000_000).fill(Math.random()))
})
