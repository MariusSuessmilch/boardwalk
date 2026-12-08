/**
 * Builds the test courses: runs the normal import for `sample` and `sample-wide` from tests/content/sample/ into
 * tests/content/built/ (the same layout as the repository: public/board-content/, server/board-content/) and records
 * the hash of the source next to it.
 *
 *   ./node_modules/.bin/tsx tests/content/build.ts
 *
 * Needs a Playwright browser (the import renders every slide). Run it after any change below tests/content/sample/ and
 * commit the result; the unit test fails when the built output is older than its source.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sourceHash } from './source-hash'

const ROOT = resolve(import.meta.dirname, '../..')
const SOURCE = join(ROOT, 'tests/content/sample')
const BUILT = join(ROOT, 'tests/content/built')
const COURSES = ['sample', 'sample-wide']

rmSync(BUILT, { recursive: true, force: true })
for (const course of COURSES) {
	const run = spawnSync(
		join(ROOT, 'node_modules/.bin/tsx'),
		[join(ROOT, 'scripts/board-content/import.ts'), '--modul', course, '--quelle', SOURCE],
		{ cwd: ROOT, stdio: 'inherit', env: { ...process.env, BOARD_CONTENT_DIR: BUILT } },
	)
	if (run.status !== 0) {
		console.error(`Import of ${course} failed (exit ${run.status})`)
		process.exit(run.status ?? 1)
	}
}
// The import report names the checkout it ran in; keep the committed output free of local paths.
for (const course of COURSES) {
	const report = join(BUILT, 'public/board-content', course, 'import-bericht.json')
	writeFileSync(report, readFileSync(report, 'utf8').split(ROOT).join('<repo>'))
}
const { hash, files } = sourceHash(SOURCE)
writeFileSync(join(BUILT, 'source-hash.json'), JSON.stringify({ hash, files }, null, '\t') + '\n')
console.log(`Source hash ${hash.slice(0, 12)} over ${files} files`)
