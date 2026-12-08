/**
 * `npm run test:overlay`: applies the content folder, runs the tests that live in its `tests/` folder (they need the
 * installation's adapter and content, so they are not part of the generic test run), and removes the content again.
 * If it was applied before this run, it stays applied.
 *
 * The folder is chosen as in `npm run overlay`: `--from <folder>`, else `BOARDWALK_CONTENT_FOLDER`, else `overlay/`.
 * Other arguments go to vitest (for example `-- --reporter=verbose`).
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const bin = (name: string) => join(root, 'node_modules', '.bin', name)

const args = process.argv.slice(2)
const flag = args.indexOf('--from')
const given = flag === -1 ? process.env.BOARDWALK_CONTENT_FOLDER : args[flag + 1]
const vitestArgs =
	flag === -1 ? args : args.filter((_, index) => index !== flag && index !== flag + 1)
const source = given ? resolve(process.cwd(), given) : join(root, 'overlay')

function testFiles(directory: string): string[] {
	if (!existsSync(directory)) return []
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name)
		if (entry.isDirectory()) return testFiles(path)
		return /\.test\.tsx?$/.test(entry.name)
			? [
					path
						.slice(source.length + 1)
						.split(sep)
						.join('/'),
				]
			: []
	})
}

function run(command: string, args: string[]): number {
	return spawnSync(command, args, { cwd: root, stdio: 'inherit' }).status ?? 1
}

if (!existsSync(source) || !statSync(source).isDirectory()) {
	if (given) {
		console.error(`test:overlay: ${source} is not a folder`)
		process.exit(1)
	}
	console.log(
		'test:overlay: no content folder (no --from, no BOARDWALK_CONTENT_FOLDER, no overlay/), nothing to test',
	)
	process.exit(0)
}
const files = testFiles(join(source, 'tests'))
if (!files.length) {
	console.log(`test:overlay: no tests under ${join(source, 'tests')}`)
	process.exit(0)
}
const wasApplied = existsSync(join(root, '.overlay-manifest'))
let status = run(bin('tsx'), ['scripts/apply-overlay.ts', '--from', source])
if (status === 0) {
	status = run(bin('vitest'), ['run', ...files, ...vitestArgs])
}
if (!wasApplied) run(bin('tsx'), ['scripts/apply-overlay.ts', '--clean'])
process.exit(status)
