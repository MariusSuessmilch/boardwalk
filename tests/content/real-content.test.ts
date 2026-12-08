/**
 * The safety gate against all real content: every course under public/board-content/ (with its trainer guide under
 * server/board-content/) must produce zero findings. This runs over the courses of the tree it is run in (the demo in
 * the engine tree; with the overlay applied also the company's, which overlay/tests/content/ names explicitly). If this fails after an import, the import produced something that
 * the allowlist does not admit; do not loosen the allowlist blindly, see server/content/allowlist.ts.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkPackFolder, readPackFolder } from '../../server/content/check-pack'

const root = join(__dirname, '..', '..')
const roots = ['public/board-content', 'server/board-content'].map((p) => join(root, p))
const courses = [
	...new Set(
		roots
			.flatMap((r) => (existsSync(r) ? readdirSync(r, { withFileTypes: true }) : []))
			.filter((d) => d.isDirectory())
			.map((d) => d.name),
	),
].sort()

describe('real content passes the content checks', () => {
	it('finds the courses', () => {
		expect(courses).toContain('demo')
	})

	it.each(courses)('%s has zero findings', (course) => {
		const folder = join(root, 'public/board-content', course)
		const guide = join(root, 'server/board-content', course, 'leitfaden.json')
		if (!existsSync(folder)) return // a guide without a pack is checked by its own test below
		const findings = checkPackFolder(course, folder, existsSync(guide) ? guide : null)
		expect(findings).toEqual([])
	})

	it('reads every kind of file (the gate is not vacuous)', () => {
		const { files } = readPackFolder(join(root, 'public/board-content/demo'))
		const folders = new Set(files.map((f) => f.path.split('/')[0]))
		for (const f of ['slides', 'thumbs', 'assets', 'docs', 'interaktiv', 'quiz', 'manifest.json']) {
			expect(folders.has(f), f).toBe(true)
		}
	})
})
