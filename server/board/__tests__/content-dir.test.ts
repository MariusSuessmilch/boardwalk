/**
 * BOARD_CONTENT_DIR: the test content root. The server reads its course index, trainer guides and the files of frozen
 * slide sets from it; production never does.
 */
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contentDir } from '../content-dir.js'

const BUILT = resolve(__dirname, '../../../tests/content/built')

describe('contentDir', () => {
	it('is null without the variable or with an empty one', () => {
		expect(contentDir({})).toBeNull()
		expect(contentDir({ BOARD_CONTENT_DIR: '' })).toBeNull()
	})

	it('resolves the variable to an absolute path', () => {
		expect(contentDir({ BOARD_CONTENT_DIR: 'tests/content/built' })).toBe(
			resolve('tests/content/built'),
		)
	})

	it('ignores the variable when NODE_ENV is production', () => {
		expect(contentDir({ BOARD_CONTENT_DIR: BUILT, NODE_ENV: 'production' })).toBeNull()
	})
})

describe('the server modules with the variable set', () => {
	afterEach(() => {
		vi.unstubAllEnvs()
		vi.resetModules()
	})

	it('read the index, the guides and the slide files from the test root', async () => {
		vi.stubEnv('BOARD_CONTENT_DIR', BUILT)
		vi.resetModules()
		const courses = await import('../courses.js')
		const guides = await import('../leitfaden.js')
		expect(courses.COURSE_INDEX_FILE).toBe(join(BUILT, 'server/board-content/courses.json'))
		expect(guides.LEITFADEN_DIR).toBe(join(BUILT, 'server/board-content'))
		const registry = courses.loadCourseRegistry()
		expect(registry.ok).toBe(true)
		expect(registry.courses.map((c) => c.id)).toEqual(['sample', 'sample-wide'])
		expect(registry.defaultCourse()).toBe('sample')
		expect(registry.rootFolderCourse()).toBeNull()
		expect(new guides.LeitfadenStore().get('sample')).not.toBeNull()
		const { standardQuelle } = await import('../inhalte.js')
		const manifest = await standardQuelle({}).lies('sample', 'manifest.json')
		expect(JSON.parse(manifest.toString()).modul).toBe('sample')
	})

	it('read the repository when NODE_ENV is production', async () => {
		vi.stubEnv('BOARD_CONTENT_DIR', BUILT)
		vi.stubEnv('NODE_ENV', 'production')
		vi.resetModules()
		const courses = await import('../courses.js')
		expect(courses.COURSE_INDEX_FILE).not.toContain('tests/content')
	})

	it('read the repository without the variable', async () => {
		vi.resetModules()
		const courses = await import('../courses.js')
		expect(courses.COURSE_INDEX_FILE).toMatch(/server\/board-content\/courses\.json$/)
		expect(courses.COURSE_INDEX_FILE).not.toContain('tests/content')
	})
})
