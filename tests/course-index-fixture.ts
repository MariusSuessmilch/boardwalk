/**
 * The course index of the unit tests. The engine tree ships only the demo course, and tests should not depend on which
 * courses a tree has, so they use these neutral courses: `primary` is the root-folder course and the default, `intro`
 * and `lab` have no trainer guide, `second` and `trail` a staff-only one, `demo` a public one.
 *
 * `src/test-kurs-index.ts` (the vitest setup) installs it in the test process. A test that starts `server/sync.ts` as a
 * separate process writes it into a content directory with `writeTestContentDir` and passes that as `BOARD_CONTENT_DIR`
 * (the server ignores the variable under `NODE_ENV=production`, so such a test sets another value).
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(__dirname, '..')

export const TEST_COURSE_INDEX = {
	version: 1,
	courses: [
		{ id: 'intro', name: 'Intro', order: 1, guide: 'none' },
		{ id: 'primary', name: 'Primary', order: 2, guide: 'staff', rootFolder: true, default: true },
		{ id: 'second', name: 'Second', order: 3, guide: 'staff' },
		{ id: 'trail', name: 'Trail', order: 4, guide: 'staff' },
		{ id: 'lab', name: 'Lab', order: 5, guide: 'none' },
		{ id: 'demo', name: 'Boardwalk demo', order: 6, guide: 'public' },
	],
}

/**
 * A temporary content directory laid out like the repository, with the test index, for each course in `guides` a
 * minimal trainer guide, and for each course in `packs` a copy of the shipped slide pack (only the demo is shipped).
 * The caller removes it (`rmSync(dir, { recursive: true, force: true })`).
 */
export function writeTestContentDir(guides: string[] = [], packs: string[] = []): string {
	const dir = mkdtempSync(join(tmpdir(), 'test-content-'))
	const server = join(dir, 'server', 'board-content')
	mkdirSync(server, { recursive: true })
	writeFileSync(join(server, 'courses.json'), JSON.stringify(TEST_COURSE_INDEX))
	for (const course of guides) {
		mkdirSync(join(server, course), { recursive: true })
		writeFileSync(
			join(server, course, 'leitfaden.json'),
			JSON.stringify({ version: 1, modul: course, folien: [] }),
		)
	}
	for (const course of packs) {
		cpSync(
			join(ROOT, 'public', 'board-content', course),
			join(dir, 'public', 'board-content', course),
			{ recursive: true },
		)
	}
	return dir
}
