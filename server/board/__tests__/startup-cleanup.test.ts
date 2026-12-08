import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeLeftoverTemporaryFiles } from '../startup-cleanup.js'

let dir: string
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'startup-cleanup-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const file = (path: string, text = 'x') => {
	const full = join(dir, path)
	mkdirSync(join(full, '..'), { recursive: true })
	writeFileSync(full, text)
	return full
}

describe('leftovers of a stopped process', () => {
	it('removes every kind of temporary file and keeps all the data', () => {
		const leftovers = [
			file('inhalte/.tmp-abc123/manifest.json'),
			file('guides/demo@0123456789ab.json.tmp'),
			file('courses.json.0a1b2c3d4e5f.tmp'),
			file('drafts/one/.state/tmp/0123456789abcdef'),
			file('drafts/one/.state/draft.json.0a1b2c3d4e5f.tmp'),
		]
		const data = [
			file('inhalte/demo@0123456789ab/manifest.json'),
			file('inhalte/demo@0123456789ab/.version.json'),
			file('guides/demo@0123456789ab.json'),
			file('courses.json'),
			file('users.json'),
			file('drafts/one/.state/draft.json'),
			file('drafts/one/slides/a.html'),
			file('drafts/two/docs/a.txt'),
		]
		const removed = removeLeftoverTemporaryFiles(dir)
		for (const f of leftovers) expect(existsSync(f), f).toBe(false)
		for (const f of data) expect(existsSync(f), f).toBe(true)
		expect(removed.sort()).toEqual(
			[
				join(dir, 'inhalte/.tmp-abc123'),
				join(dir, 'guides/demo@0123456789ab.json.tmp'),
				join(dir, 'courses.json.0a1b2c3d4e5f.tmp'),
				join(dir, 'drafts/one/.state/tmp/0123456789abcdef'),
				join(dir, 'drafts/one/.state/draft.json.0a1b2c3d4e5f.tmp'),
			].sort(),
		)
	})

	it('does nothing in an empty or missing data directory', () => {
		expect(removeLeftoverTemporaryFiles(dir)).toEqual([])
		expect(removeLeftoverTemporaryFiles(join(dir, 'nope'))).toEqual([])
	})
})
