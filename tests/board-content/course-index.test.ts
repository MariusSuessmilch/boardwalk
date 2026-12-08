/**
 * The course index (scripts/board-content/course-index.ts): rebuilt from all built courses, written to two places with
 * the same content, agrees with the manifests in the tree. A course whose source lies in this repository needs no
 * code, only `content-quellen/<id>/board.json`: a tiny fixture course is imported from a temporary folder.
 */

import { spawnSync } from 'node:child_process'
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium } from 'playwright'
import {
	buildCourseIndex,
	indexFiles,
	otherRootFolder,
	serializeCourseIndex,
	writeCourseIndex,
} from '../../scripts/board-content/course-index'

const ROOT = resolve(__dirname, '../..')
let tmp: string

beforeAll(() => {
	tmp = mkdtempSync(join(tmpdir(), 'course-index-'))
})
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

function manifest(root: string, id: string, course: object | undefined, name = id.toUpperCase()) {
	const dir = join(root, 'public', 'board-content', id)
	mkdirSync(dir, { recursive: true })
	writeFileSync(
		join(dir, 'manifest.json'),
		JSON.stringify({ version: 1, modul: id, page: { id: `page:${id}`, name }, course, frames: [] }),
	)
}

describe('the committed index', () => {
	it('is the same in both places and agrees with the manifests in the tree', () => {
		const [server, preview] = indexFiles(ROOT).map((f) => readFileSync(f, 'utf8'))
		expect(server).toBe(preview)
		expect(server).toBe(serializeCourseIndex(buildCourseIndex(ROOT)))
	})

	it('lists every built course and nothing else', () => {
		const base = join(ROOT, 'public', 'board-content')
		const built = readdirSync(base, { withFileTypes: true })
			.filter((d) => d.isDirectory() && existsSync(join(base, d.name, 'manifest.json')))
			.map((d) => d.name)
		expect(
			buildCourseIndex(ROOT)
				.courses.map((c) => c.id)
				.sort(),
		).toEqual(built.sort())
	})

	// With the overlay applied the index is the company's (checked in overlay/tests/board-content/).
	it.skipIf(existsSync(join(ROOT, '.overlay-manifest')))(
		'the engine tree alone lists exactly the demo, which is the default and has no root folder',
		() => {
			expect(buildCourseIndex(ROOT).courses).toEqual([
				{ id: 'demo', name: 'Boardwalk demo', order: 6, guide: 'public' },
			])
		},
	)
})

describe('building the index', () => {
	it('orders by order, lists only folders with a manifest, takes the name from the manifest', () => {
		const root = join(tmp, 'build')
		manifest(root, 'b', { order: 2, guide: 'none' }, 'Bee')
		manifest(root, 'a', { order: 1, guide: 'public', rootFolder: true, default: true }, 'Ay')
		mkdirSync(join(root, 'public', 'board-content', 'removed'), { recursive: true }) // content missing
		const index = writeCourseIndex(root)
		expect(index.courses).toEqual([
			{ id: 'a', name: 'Ay', order: 1, guide: 'public', rootFolder: true, default: true },
			{ id: 'b', name: 'Bee', order: 2, guide: 'none' },
		])
		const [one, two] = indexFiles(root).map((f) => readFileSync(f, 'utf8'))
		expect(one).toBe(two)
		// a course whose folder is gone is gone from the next index
		rmSync(join(root, 'public', 'board-content', 'b'), { recursive: true })
		expect(writeCourseIndex(root).courses.map((c) => c.id)).toEqual(['a'])
	})

	it('refuses a second root folder course and a manifest without the course block', () => {
		const root = join(tmp, 'refuse')
		manifest(root, 'a', { order: 1, guide: 'none', rootFolder: true })
		manifest(root, 'b', { order: 2, guide: 'none', rootFolder: true })
		expect(() => buildCourseIndex(root)).toThrow(/more than one course has "rootFolder"/)
		expect(otherRootFolder(root, 'b')).toBe('a')
		expect(otherRootFolder(root, 'a')).toBe('b')
		const old = join(tmp, 'old')
		manifest(old, 'a', undefined)
		expect(() => buildCourseIndex(old)).toThrow(/no "course" block/)
	})
})

describe('a course without code: content-quellen/<id>/board.json', () => {
	const ID = 'fixturekurs'
	let source: string
	let out: string

	function importCourse(extraBoard: object = {}, id = ID) {
		writeFileSync(
			join(source, 'content-quellen', id, 'board.json'),
			JSON.stringify({
				board: id,
				abgeglichen_am: '2026-11-22',
				name: 'Fixture course',
				order: 7,
				guide: 'staff',
				gruppen: ['main'],
				frames: [
					{
						frame: `${id}-01`,
						titel: 'One',
						x: 0,
						y: 0,
						breite: 4267,
						höhe: 2400,
						gruppe: 'main',
						folie: 'main/01-one',
					},
				],
				...extraBoard,
			}),
		)
		const git = (...args: string[]) =>
			spawnSync('git', [
				'-C',
				source,
				'-c',
				'user.email=t@example.com',
				'-c',
				'user.name=t',
				...args,
			])
		git('add', '-A')
		git('commit', '-qm', 'fixture', '--allow-empty')
		return spawnSync(
			join(ROOT, 'node_modules/.bin/tsx'),
			[join(ROOT, 'scripts/board-content/import.ts'), '--modul', id, '--quelle', source],
			{ env: { ...process.env, BOARD_CONTENT_ROOT: out }, encoding: 'utf8' },
		)
	}

	beforeAll(() => {
		source = join(tmp, 'source')
		out = join(tmp, 'out')
		const dir = join(source, 'content-quellen', ID, 'main', '01-one')
		mkdirSync(dir, { recursive: true })
		writeFileSync(
			join(dir, 'folie.html'),
			`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="folie-mass" content="1600x900"><title>One</title>
<style>body{margin:0;width:1600px;height:900px;background:#fff;font:64px sans-serif;display:flex;align-items:center;justify-content:center}</style></head>
<body><h1>One slide</h1></body></html>`,
		)
		writeFileSync(
			join(dir, 'leitfaden.md'),
			'---\ndepth: mention\nduration: 1min\n---\n\n# Show\n\n- Say hello.\n',
		)
		spawnSync('git', ['init', '-q', source])
		// an existing course in the output tree, to see that the index is rebuilt from all of them
		manifest(out, 'existing', { order: 1, guide: 'none', default: true }, 'Existing')
		writeCourseIndex(out)
		// the committed index must not be touched by this test
		cpSync(indexFiles(ROOT)[0], join(tmp, 'committed-before.json'))
	})

	// the import renders the slide in a headless browser; CI has none installed, so this runs on machines that do
	const browser = (() => {
		try {
			return existsSync(chromium.executablePath())
		} catch {
			return false
		}
	})()
	it.skipIf(!browser)(
		'imports a course that is in no table and finds it in the index, next to the existing one',
		() => {
			const res = importCourse()
			expect(res.status, res.stdout + res.stderr).toBe(0)
			const m = JSON.parse(
				readFileSync(join(out, 'public/board-content', ID, 'manifest.json'), 'utf8'),
			)
			expect(m.page.name).toBe('Fixture course')
			expect(m.course).toEqual({ order: 7, guide: 'staff' })
			const [server, preview] = indexFiles(out).map((f) => readFileSync(f, 'utf8'))
			expect(server).toBe(preview)
			expect(JSON.parse(server).courses).toEqual([
				{ id: 'existing', name: 'Existing', order: 1, guide: 'none', default: true },
				{ id: ID, name: 'Fixture course', order: 7, guide: 'staff' },
			])
			expect(existsSync(join(out, 'server/board-content', ID, 'leitfaden.json'))).toBe(true)
			expect(readFileSync(indexFiles(ROOT)[0], 'utf8')).toBe(
				readFileSync(join(tmp, 'committed-before.json'), 'utf8'),
			)
		},
		180_000,
	)

	it.skipIf(!browser)(
		'imports a course whose board.json lies in a folder of the source named with --ordner',
		() => {
			const id = 'anders'
			const folder = join(source, 'woanders', 'kurs')
			cpSync(join(source, 'content-quellen', ID, 'main'), join(folder, 'main'), { recursive: true })
			writeFileSync(
				join(folder, 'board.json'),
				JSON.stringify({
					board: id,
					abgeglichen_am: '2026-11-22',
					name: 'Elsewhere',
					order: 8,
					guide: 'none',
					gruppen: ['main'],
					frames: [
						{
							frame: `${id}-01`,
							titel: 'One',
							x: 0,
							y: 0,
							breite: 4267,
							höhe: 2400,
							gruppe: 'main',
							folie: 'main/01-one',
						},
					],
				}),
			)
			const git = (...args: string[]) =>
				spawnSync('git', [
					'-C',
					source,
					'-c',
					'user.email=t@example.com',
					'-c',
					'user.name=t',
					...args,
				])
			git('add', '-A')
			git('commit', '-qm', 'elsewhere', '--allow-empty')
			const res = spawnSync(
				join(ROOT, 'node_modules/.bin/tsx'),
				[
					join(ROOT, 'scripts/board-content/import.ts'),
					'--modul',
					id,
					'--ordner',
					'woanders/kurs',
					'--quelle',
					source,
				],
				{ env: { ...process.env, BOARD_CONTENT_ROOT: out }, encoding: 'utf8' },
			)
			expect(res.status, res.stdout + res.stderr).toBe(0)
			const m = JSON.parse(
				readFileSync(join(out, 'public/board-content', id, 'manifest.json'), 'utf8'),
			)
			expect(m.page.name).toBe('Elsewhere')
			expect(m.course).toEqual({ order: 8, guide: 'none' })
		},
		180_000,
	)

	it('refuses a second course with rootFolder before building anything', () => {
		manifest(out, 'rooted', { order: 2, guide: 'none', rootFolder: true })
		const res = importCourse({ rootFolder: true })
		expect(res.status).toBe(1)
		expect(res.stdout).toMatch(/Kurs rooted hat schon rootFolder/)
		rmSync(join(out, 'public/board-content/rooted'), { recursive: true })
	}, 180_000)

	it('a course without name, order and guide and without a table entry is an error', () => {
		mkdirSync(join(source, 'content-quellen', 'halb'), { recursive: true })
		writeFileSync(
			join(source, 'content-quellen', 'halb', 'board.json'),
			JSON.stringify({ frames: [] }),
		)
		const res = spawnSync(
			join(ROOT, 'node_modules/.bin/tsx'),
			[join(ROOT, 'scripts/board-content/import.ts'), '--modul', 'halb', '--quelle', source],
			{ env: { ...process.env, BOARD_CONTENT_ROOT: out }, encoding: 'utf8' },
		)
		expect(res.status).not.toBe(0)
		expect(res.stderr).toMatch(/fehlen name, order, guide/)
	}, 60_000)
})
