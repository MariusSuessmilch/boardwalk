import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	assetRootsOf,
	courseTable,
	guideSourceFor,
	loadAdapters,
	mergeFramesWith,
	videosWith,
	type GuideSource,
	type ImportAdapter,
} from '../../scripts/board-content/adapter'
import type { ModulKonfig } from '../../scripts/board-content/module'
import type { ContentFrame } from '../../src/board/content/types'

const konfig = (name: string): ModulKonfig => ({
	name,
	order: 1,
	seitenname: name,
	ordner: `content-quellen/${name}`,
	leitfaden: 'adapter',
})

const frame = (id: string): ContentFrame =>
	({ id, slug: id, kopiertexte: [], links: [], elemente: [] }) as unknown as ContentFrame

const quelleFuer = (directory: string): GuideSource => ({
	label: 'guide',
	unit: 'parts',
	directory,
	build: () => {
		throw new Error('not used')
	},
	check: () => [],
	importCommand: () => 'x',
})

describe('hooks of several adapters', () => {
	const a: ImportAdapter = {
		name: 'a',
		courses: { eins: konfig('eins') },
		guide: (k) => (k.name === 'eins' ? quelleFuer('build/a') : undefined),
		assetRoots: () => [{ ordner: '/q/logos', ziel: 'logos' }],
		mergeFrames: (ctx) => ({
			frames: ctx.frames.map((f) => ({ ...f, titel: `${f.titel ?? ''}a` })),
			dateien: [{ datei: 'docs/a.txt', text: 'a' }],
			verbinder: [],
			hinweise: ['hint a'],
			docsBericht: { extern: 1 },
		}),
		videos: async (ctx) => ({ frames: ctx.frames, meldungen: ['video a'], uebernommen: ['a'] }),
	}
	const b: ImportAdapter = {
		name: 'b',
		courses: { eins: { ...konfig('eins'), order: 9 }, zwei: konfig('zwei') },
		guide: () => quelleFuer('build/b'),
		assetRoots: () => [{ ordner: '/q/fonts', ziel: 'fonts' }],
		mergeFrames: (ctx) => ({
			frames: ctx.frames.map((f) => ({ ...f, titel: `${f.titel ?? ''}b` })),
			dateien: [],
			verbinder: [],
			hinweise: ['hint b'],
			docsBericht: { extern: 2 },
		}),
	}

	it('merges the course tables, the first adapter wins for an id', () => {
		const tabelle = courseTable([a, b])
		expect(Object.keys(tabelle)).toEqual(['eins', 'zwei'])
		expect(tabelle.eins.order).toBe(1)
	})

	it('the first adapter that returns a guide source wins, none means undefined', () => {
		expect(guideSourceFor([a, b], konfig('eins'))?.directory).toBe('build/a')
		expect(guideSourceFor([a, b], konfig('zwei'))?.directory).toBe('build/b')
		expect(guideSourceFor([a], konfig('zwei'))).toBeUndefined()
		expect(guideSourceFor([], konfig('eins'))).toBeUndefined()
	})

	it('concatenates asset roots', () => {
		expect(assetRootsOf([a, b], '/q').map((w) => w.ziel)).toEqual(['logos', 'fonts'])
		expect(assetRootsOf([], '/q')).toEqual([])
	})

	it('applies merge hooks one after the other and adds up the counts', () => {
		const ctx = { modul: 'm', ausgabe: '/o', basisUrl: '/board-content/m/', frames: [frame('f')] }
		const r = mergeFramesWith([a, b], ctx)!
		expect((r.frames[0] as { titel?: string }).titel).toBe('ab')
		expect(r.dateien).toHaveLength(1)
		expect(r.hinweise).toEqual(['hint a', 'hint b'])
		expect(r.docsBericht).toEqual({ extern: 3 })
		expect(mergeFramesWith([], ctx)).toBeNull()
	})

	it('applies video hooks in turn; without a hook nothing is taken and the frames stay', async () => {
		const frames = [frame('f')]
		const ctx = { quelle: '/q', konfig: konfig('eins'), frames, ausgabe: '/o', basisUrl: '/b/' }
		expect(await videosWith([a, b], ctx)).toEqual({
			frames,
			meldungen: ['video a'],
			uebernommen: ['a'],
		})
		expect(await videosWith([], ctx)).toEqual({ frames, meldungen: [], uebernommen: [] })
	})
})

describe('loadAdapters', () => {
	let tmp: string
	beforeAll(() => {
		tmp = mkdtempSync(join(tmpdir(), 'adapter-test-'))
		mkdirSync(join(tmp, 'script'))
		writeFileSync(join(tmp, 'eins.ts'), "export default { name: 'eins', courses: {} }\n")
		writeFileSync(join(tmp, 'liste.ts'), "export default [{ name: 'l1' }, { name: 'l2' }]\n")
		writeFileSync(join(tmp, 'kaputt.ts'), 'export default { courses: {} }\n')
		writeFileSync(
			join(tmp, 'script', 'adapters.local.ts'),
			"export default [{ name: 'standard' }]\n",
		)
	})
	afterAll(() => rmSync(tmp, { recursive: true, force: true }))

	it('without --adapter and without a default file there are no adapters', async () => {
		expect(await loadAdapters([], tmp)).toEqual([])
	})

	it('reads the default list next to the import and then every --adapter file in order', async () => {
		const adapters = await loadAdapters(
			['--modul', 'x', '--adapter', join(tmp, 'eins.ts'), '--adapter', join(tmp, 'liste.ts')],
			join(tmp, 'script'),
		)
		expect(adapters.map((a) => a.name)).toEqual(['standard', 'eins', 'l1', 'l2'])
	})

	it('reports a missing file, a missing argument and an export that is no adapter', async () => {
		await expect(loadAdapters(['--adapter', join(tmp, 'gibt-es-nicht.ts')], tmp)).rejects.toThrow(
			/not found/,
		)
		await expect(loadAdapters(['--adapter'], tmp)).rejects.toThrow(/needs a file/)
		await expect(loadAdapters(['--adapter', join(tmp, 'kaputt.ts')], tmp)).rejects.toThrow(
			/must be an adapter/,
		)
	})
})
