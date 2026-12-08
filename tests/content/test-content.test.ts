/**
 * The test courses `sample` and `sample-wide` (source tests/content/sample/, built output tests/content/built/): the
 * built output matches its source, has the layout of the real tree and carries what the browser suites exercise. Needs
 * no browser: the build (tests/content/build.ts) is what needs one.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkPackFolder } from '../../server/content/check-pack'
import type { BoardContentManifest, LeitfadenDatei } from '../../src/board/content/types'
import { sourceHash } from './source-hash'

const TESTS = resolve(__dirname)
const SOURCE = join(TESTS, 'sample')
const BUILT = join(TESTS, 'built')
const json = <T>(path: string) => JSON.parse(readFileSync(join(BUILT, path), 'utf8')) as T
const manifest = (course: string) =>
	json<BoardContentManifest>(`public/board-content/${course}/manifest.json`)

describe('test courses', () => {
	it('the built output is up to date with its source (rebuild: tsx tests/content/build.ts)', () => {
		const recorded = json<{ hash: string; files: number }>('source-hash.json')
		const now = sourceHash(SOURCE)
		expect(now.hash, 'tests/content/sample/ changed after the last build').toBe(recorded.hash)
		expect(now.files).toBe(recorded.files)
	})

	it('has both index files, identical, with `sample` as default and no root folder course', () => {
		const server = readFileSync(join(BUILT, 'server/board-content/courses.json'), 'utf8')
		const preview = readFileSync(join(BUILT, 'public/board-content/courses.json'), 'utf8')
		expect(preview).toBe(server)
		const index = JSON.parse(server) as { courses: Record<string, unknown>[] }
		expect(index.courses.map((c) => c.id)).toEqual(['sample', 'sample-wide'])
		expect(index.courses.find((c) => c.id === 'sample')).toMatchObject({
			name: 'Sample course',
			guide: 'staff',
			default: true,
		})
		expect(index.courses.find((c) => c.id === 'sample-wide')).toMatchObject({ guide: 'none' })
		expect(index.courses.some((c) => c.rootFolder)).toBe(false)
	})

	it('sample: 14 slides of 1600 x 900 in two named rows', () => {
		const m = manifest('sample')
		expect(m.frames).toHaveLength(14)
		expect(new Set(m.frames.map((f) => `${f.slide.width}x${f.slide.height}`))).toEqual(
			new Set(['1600x900']),
		)
		expect(m.gruppenNamen).toEqual({ basics: 'Basics', features: 'Features' })
		expect(m.schriften?.length).toBeGreaterThan(0)
	})

	it('sample-wide: 3 slides of 1920 x 1080, no guide', () => {
		const m = manifest('sample-wide')
		expect(m.frames).toHaveLength(3)
		expect(new Set(m.frames.map((f) => `${f.slide.width}x${f.slide.height}`))).toEqual(
			new Set(['1920x1080']),
		)
		expect(existsSync(join(BUILT, 'server/board-content/sample-wide/leitfaden.json'))).toBe(false)
	})

	it('sample carries what the suites need', () => {
		const m = manifest('sample')
		const by = (slug: string) => m.frames.find((f) => f.slug === slug)!
		expect(by('basics-03-copy-texts').kopiertexte).toHaveLength(2)
		expect(by('basics-04-download').kopiertexte[0]).toMatchObject({
			art: 'datei',
			dateiname: 'sample-data.csv',
		})
		expect(by('features-08-quiz').quiz).toHaveLength(1)
		expect(by('features-08-quiz').quiz![0].anzahl).toBe(6)
		expect(by('features-09-interactive').interaktiv).toHaveLength(1)
		expect(by('features-10-large-file').interaktiv![0].dateien?.length).toBe(1)
		expect(m.wege).toHaveLength(1)
		expect(m.wege![0].oben.frames).toHaveLength(1)
		expect(m.wege![0].unten.frames).toHaveLength(1)
	})

	it('the trainer guide is staff only, in notes mode, and misses exactly one slide', () => {
		expect(existsSync(join(BUILT, 'public/board-content/sample/leitfaden-oeffentlich.json'))).toBe(
			false,
		)
		const guide = json<LeitfadenDatei>('server/board-content/sample/leitfaden.json')
		const m = manifest('sample')
		expect(guide.folien).toHaveLength(m.frames.length - 1)
		const missing = m.frames.filter((f) => !guide.folien.some((g) => g.frameId === f.id))
		expect(missing.map((f) => f.slug)).toEqual(['basics-06-no-guide-note'])
	})

	it.each(['sample', 'sample-wide'])(
		'%s passes the content checks with zero findings',
		(course) => {
			const folder = join(BUILT, 'public/board-content', course)
			const guide = join(BUILT, 'server/board-content', course, 'leitfaden.json')
			expect(checkPackFolder(course, folder, existsSync(guide) ? guide : null)).toEqual([])
		},
	)
})
