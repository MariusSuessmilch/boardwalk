/**
 * Hash of the source of the test courses (tests/content/sample/). The build records it next to the built output
 * (tests/content/built/source-hash.json); tests/content/test-content.test.ts compares the two, so a changed source
 * without a rebuild fails without a browser.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

function filesBelow(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true })
		.flatMap((e) => (e.isDirectory() ? filesBelow(join(dir, e.name)) : [join(dir, e.name)]))
		.sort()
}

/** SHA-256 over the relative path and the content of every file below `dir`, in path order. */
export function sourceHash(dir: string): { hash: string; files: number } {
	const files = filesBelow(dir)
	const sum = createHash('sha256')
	for (const file of files) {
		sum.update(relative(dir, file).split(sep).join('/') + '\0')
		sum.update(readFileSync(file))
		sum.update('\0')
	}
	return { hash: sum.digest('hex'), files: files.length }
}
