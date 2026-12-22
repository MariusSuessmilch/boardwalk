/**
 * Runs the content checks (server/content/) over built course packs.
 *
 *   npm run content:check                      every course under public/board-content/ and the test courses
 *                                              under tests/content/built/public/board-content/
 *   npm run content:check -- karriere einstieg   only these courses (a name that is not under public/board-content/
 *                                              is looked up among the test courses)
 *
 * With BOARD_CONTENT_DIR=<dir> it checks the courses the import has written there, as the import and the servers do.
 *
 * Exit code 1 when there is any finding. Files are read, never changed.
 */
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPackFolder } from '../server/content/check-pack'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
/** The repository's courses and the test courses (tests/content/built/), each with its pack and guide folders. */
const other = process.env.BOARD_CONTENT_DIR
const trees = (other ? [other] : [root, join(root, 'tests/content/built')]).map((r) => ({
	packs: join(r, 'public/board-content'),
	guides: join(r, 'server/board-content'),
}))
const coursesOf = (packs: string) =>
	existsSync(packs)
		? readdirSync(packs, { withFileTypes: true })
				.filter((d) => d.isDirectory())
				.map((d) => d.name)
				.sort()
		: []

const requested = process.argv.slice(2)
const targets = requested.length
	? requested.map((course) => ({
			course,
			tree: trees.find((t) => existsSync(join(t.packs, course))) ?? trees[0],
		}))
	: trees.flatMap((tree) => coursesOf(tree.packs).map((course) => ({ course, tree })))

let total = 0
for (const { course, tree } of targets) {
	const folder = join(tree.packs, course)
	if (!existsSync(folder)) {
		console.log(`${course}: no pack at ${folder}`)
		total++
		continue
	}
	const guide = join(tree.guides, course, 'leitfaden.json')
	const findings = checkPackFolder(course, folder, existsSync(guide) ? guide : null)
	console.log(`${course}: ${findings.length === 0 ? 'ok' : `${findings.length} finding(s)`}`)
	for (const f of findings)
		console.log(`  ${f.rule}  ${f.file}${f.line ? `:${f.line}` : ''}  ${f.detail}`)
	total += findings.length
}
process.exit(total === 0 ? 0 : 1)
