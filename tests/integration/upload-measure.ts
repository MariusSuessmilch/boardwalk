/** Measuring helpers of the upload tests: files of a folder and the disk blocks it really occupies. */
import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** Relative paths (with `/`) of every file below `root`. */
export function walkFiles(root: string, relative = ''): string[] {
	const found: string[] = []
	for (const name of readdirSync(join(root, relative))) {
		const path = relative === '' ? name : `${relative}/${name}`
		if (lstatSync(join(root, path)).isDirectory()) found.push(...walkFiles(root, path))
		else found.push(path)
	}
	return found
}

/**
 * Bytes of disk the folder occupies: 512-byte blocks of every distinct inode once (a hard link counts once, so a
 * version that links its files costs nothing for them), not the apparent size.
 */
export function diskBytes(root: string, seen = new Set<string>()): number {
	let total = 0
	for (const p of walkFiles(root)) {
		const st = lstatSync(join(root, p))
		const id = `${st.dev}:${st.ino}`
		if (seen.has(id)) continue
		seen.add(id)
		total += st.blocks * 512
	}
	return total
}
