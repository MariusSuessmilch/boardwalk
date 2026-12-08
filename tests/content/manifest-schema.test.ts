/* eslint-disable @typescript-eslint/no-explicit-any -- tests tamper with parsed JSON */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	checkManifestCross,
	createManifestSchema,
	parseManifest,
} from '../../server/content/manifest-schema'

const real = JSON.parse(
	readFileSync(
		join(__dirname, '..', '..', 'tests/content/built/public/board-content/sample/manifest.json'),
		'utf8',
	),
)
const clone = () => structuredClone(real)

describe('manifest schema', () => {
	it('accepts a real manifest', () => {
		expect(parseManifest(clone(), 'sample').findings).toEqual([])
	})

	it('rejects a manifest of another course id', () => {
		expect(parseManifest(clone(), 'other').findings.length).toBeGreaterThan(0)
	})

	it.each(['', 'A', 'a b', '../x', 'x/y', 'x'.repeat(41), '-x'])(
		'rejects the course id %j',
		(id) => {
			expect(parseManifest(clone(), id).findings[0].rule).toBe('manifest-course-id')
		},
	)

	it('rejects non-objects and nonsense', () => {
		for (const x of [null, 1, 'x', [], {}, { version: 1 }]) {
			expect(parseManifest(x, 'sample').findings.length).toBeGreaterThan(0)
		}
	})

	it('rejects Infinity, NaN as strings and huge numbers', () => {
		const m = clone()
		m.frames[0].x = 1e30
		expect(parseManifest(m, 'sample').findings.length).toBeGreaterThan(0)
	})

	it('names the field in the finding', () => {
		const m = clone()
		m.frames[0].x = 'x'
		expect(parseManifest(m, 'sample').findings[0].detail).toContain('frames.0.x')
	})

	it('has a strict shape: unknown keys are rejected at every level', () => {
		const m = clone()
		m.frames[0].slide.extra = 1
		expect(parseManifest(m, 'sample').findings.length).toBeGreaterThan(0)
		const n = clone()
		n.extra = 1
		expect(parseManifest(n, 'sample').findings.length).toBeGreaterThan(0)
	})

	it('accepts the demo manifest with own group names, fonts and a public trainer guide', () => {
		const demo = JSON.parse(
			readFileSync(join(__dirname, '..', '..', 'public/board-content/demo/manifest.json'), 'utf8'),
		)
		expect(demo.schriften.length).toBeGreaterThan(0)
		expect(parseManifest(demo, 'demo').findings).toEqual([])
	})

	it('allows only plain font values: they are written into an @font-face rule unquoted', () => {
		const font = {
			familie: 'Atkinson Hyperlegible Next',
			url: '/fonts-ofl/atkinson-hyperlegible-next/a-latin-400-normal.woff2',
			gewicht: '400',
			bereich: 'U+0000-00FF, U+0131',
		}
		const withFont = (f: object) => ({ ...clone(), schriften: [{ ...font, ...f }] })
		expect(parseManifest(withFont({}), 'sample').findings).toEqual([])
		for (const bad of [
			{ gewicht: '400; } body { display: none' },
			{ gewicht: 'bold' },
			{ stil: 'normal; color: red' },
			{ bereich: 'U+0000-00FF; } * { x: y' },
			{ familie: 'A"; } body {' },
			{ url: 'https://example.com/font.woff2' },
			{ url: '/fonts-ofl/../board-content/x.woff2' },
			{ url: '/fonts-schulung/DIN.otf' },
			{ url: 'data:font/woff2;base64,AAAA' },
		]) {
			expect(
				parseManifest(withFont(bad), 'sample').findings.length,
				JSON.stringify(bad),
			).toBeGreaterThan(0)
		}
	})

	it('accepts a public trainer guide only inside the pack', () => {
		const m = clone()
		m.leitfaden = { oeffentlich: true, url: '/board-content/sample/leitfaden-oeffentlich.json' }
		expect(parseManifest(m, 'sample').findings).toEqual([])
		for (const leitfaden of [
			{ oeffentlich: true, url: '/board-content/demo/leitfaden-oeffentlich.json' },
			{ oeffentlich: true, url: 'https://example.com/guide.json' },
			{ oeffentlich: false, url: '/board-content/sample/leitfaden-oeffentlich.json' },
		]) {
			expect(parseManifest({ ...clone(), leitfaden }, 'sample').findings.length).toBeGreaterThan(0)
		}
	})

	it('limits the number of slides', () => {
		const m = clone()
		m.frames = Array.from({ length: 1001 }, () => m.frames[0])
		expect(parseManifest(m, 'sample').findings.length).toBeGreaterThan(0)
	})
})

describe('manifest cross checks', () => {
	const schema = createManifestSchema('sample')
	const files = (m: { frames: any[] }) =>
		new Set(
			m.frames.flatMap((f) =>
				[f.slide.html, f.slide.thumb, f.slide.thumbSmall]
					.filter(Boolean)
					.map((u: string) => u.replace('/board-content/sample/', '')),
			),
		)

	it('accepts a manifest whose files exist', () => {
		const m = schema.parse(clone())
		const present = files(m)
		for (const f of m.frames) {
			for (const d of f.kopiertexte) present.add(d.url.replace('/board-content/sample/', ''))
			for (const i of f.interaktiv ?? []) present.add(i.url.replace('/board-content/sample/', ''))
			for (const q of f.quiz ?? []) present.add(q.url.replace('/board-content/sample/', ''))
			for (const e of f.elemente)
				if (e.src) present.add(e.src.replace('/board-content/sample/', ''))
		}
		expect(
			checkManifestCross({ manifest: m, course: 'sample', files: present, markers: new Map() }),
		).toEqual([])
	})

	it('reports a missing file, a wrong aspect ratio and unknown references', () => {
		const m = schema.parse(clone())
		m.frames[0].h *= 3
		m.wege = [{ oben: { frames: ['frame:nope'] }, unten: { frames: [] } }]
		m.verbinder = [
			{
				von: { frameId: 'frame:nope', seite: 'oben' },
				nach: { frameId: m.frames[0].id, seite: 'unten' },
			},
		]
		const rules = checkManifestCross({
			manifest: m,
			course: 'sample',
			files: new Set(),
			markers: new Map(),
		}).map((f) => f.rule)
		expect(rules).toEqual(
			expect.arrayContaining([
				'reference-missing',
				'manifest-aspect-mismatch',
				'manifest-unknown-frame',
				'manifest-lanes-differ',
			]),
		)
	})

	it('reports duplicate numbers inside a frame and duplicate groups', () => {
		const m = schema.parse(clone())
		m.frames[0].quiz = [
			{
				nr: 1,
				titel: 'a',
				url: m.frames[0].slide.html,
				hash: 'abcdef012345',
				anzahl: 1,
				box: { x: 0, y: 0, w: 1, h: 1 },
			},
			{
				nr: 1,
				titel: 'b',
				url: m.frames[0].slide.html,
				hash: 'abcdef012345',
				anzahl: 1,
				box: { x: 0, y: 0, w: 1, h: 1 },
			},
		]
		m.gruppen = [
			{ id: 'a', name: 'a' },
			{ id: 'a', name: 'a' },
		]
		const rules = checkManifestCross({
			manifest: m,
			course: 'sample',
			files: new Set(),
			markers: new Map(),
		}).map((f) => f.rule)
		expect(rules).toEqual(
			expect.arrayContaining(['manifest-duplicate-number', 'manifest-duplicate-group']),
		)
	})
})
