/** The version builder: links, the copy when linking fails, rewriting, and the files a version holds. */
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const linking = vi.hoisted(() => ({ failWith: null as string | null }))
vi.mock('node:fs/promises', async (importOriginal) => {
	const real = await importOriginal<typeof import('node:fs/promises')>()
	return {
		...real,
		link: async (from: string, to: string) => {
			if (linking.failWith) {
				throw Object.assign(new Error(linking.failWith), { code: linking.failWith })
			}
			return real.link(from, to)
		},
	}
})

import { buildVersion, MARKER_FILE, versionPaths } from '../course-version.js'

let dir: string
const STAND = 'demo@0123456789ab'

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'course-version-'))
	linking.failWith = null
	const put = (p: string, text: string) => {
		const full = join(dir, 'draft', ...p.split('/'))
		mkdirSync(join(full, '..'), { recursive: true })
		writeFileSync(full, text)
	}
	put('manifest.json', '{"u":"/board-content/demo/docs/a.txt"}')
	put('slides/a.html', '<img src="/board-content/demo/assets/x.png">')
	put('docs/a.txt', 'plain')
	put('assets/x.png', 'png')
	put('leitfaden.json', '{"secret":true}')
	put('import-bericht.json', '{}')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const hashes = () =>
	Object.fromEntries(
		[
			'manifest.json',
			'slides/a.html',
			'docs/a.txt',
			'assets/x.png',
			'leitfaden.json',
			'import-bericht.json',
		].map((p) => [p, 'a'.repeat(64)]),
	)
const build = () =>
	buildVersion({
		course: 'demo',
		stand: STAND,
		draftDir: join(dir, 'draft'),
		hashes: hashes(),
		root: join(dir, 'inhalte'),
	})
const inVersion = (p: string) => join(dir, 'inhalte', STAND, ...p.split('/'))

describe('versionPaths', () => {
	it('keeps the manifest, the public guide and everything in a folder; drops the other root files', () => {
		expect(
			versionPaths([
				'manifest.json',
				'leitfaden.json',
				'import-bericht.json',
				'leitfaden-oeffentlich.json',
				'slides/a.html',
			]),
		).toEqual(['leitfaden-oeffentlich.json', 'manifest.json', 'slides/a.html'])
	})
})

describe('buildVersion', () => {
	it('links the files it does not rewrite and rewrites the ones that carry pack addresses', async () => {
		await build()
		expect(lstatSync(inVersion('docs/a.txt')).ino).toBe(
			lstatSync(join(dir, 'draft', 'docs', 'a.txt')).ino,
		)
		expect(lstatSync(inVersion('assets/x.png')).nlink).toBe(2)
		expect(readFileSync(inVersion('manifest.json'), 'utf8')).toContain(
			`/board/inhalt/${STAND}/docs/a.txt`,
		)
		expect(readFileSync(inVersion('slides/a.html'), 'utf8')).toContain(
			`/board/inhalt/${STAND}/assets/x.png`,
		)
		// the draft's own manifest is untouched (the rewrite is a new file)
		expect(readFileSync(join(dir, 'draft', 'manifest.json'), 'utf8')).toContain(
			'/board-content/demo/',
		)
		expect(() => lstatSync(inVersion('leitfaden.json'))).toThrow()
		expect(() => lstatSync(inVersion('import-bericht.json'))).toThrow()
		expect(JSON.parse(readFileSync(inVersion(MARKER_FILE), 'utf8'))).toMatchObject({
			course: 'demo',
			stand: STAND,
		})
	})

	it.each(['EXDEV', 'EPERM'])('copies the bytes when linking fails with %s', async (code) => {
		linking.failWith = code
		await build()
		expect(readFileSync(inVersion('docs/a.txt'), 'utf8')).toBe('plain')
		expect(lstatSync(inVersion('docs/a.txt')).ino).not.toBe(
			lstatSync(join(dir, 'draft', 'docs', 'a.txt')).ino,
		)
		expect(readFileSync(inVersion('assets/x.png'), 'utf8')).toBe('png')
	})

	it('another error of linking is an error, and no folder is left behind', async () => {
		linking.failWith = 'EACCES'
		await expect(build()).rejects.toThrow('EACCES')
		const left = (await import('node:fs')).readdirSync(join(dir, 'inhalte'))
		expect(left).toEqual([])
	})
})
