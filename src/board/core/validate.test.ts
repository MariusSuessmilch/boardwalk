import { generateKeyBetween } from 'fractional-indexing'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { getShapePageBounds, getTopShapeAt } from './geometry'
import { indexForNew } from './ordering'
import { BoardStore } from './store'
import { arrow, draw, geo, note, syncDocs } from './test-helpers'
import type { AnyShape } from './types'

/** Zwei verbundene Stores: B spielt den fremden (manipulierten) Client, A liest. */
function pair() {
	const docA = new Y.Doc()
	const docB = new Y.Doc()
	const a = new BoardStore(docA)
	const b = new BoardStore(docB)
	a.create(note({ id: 'shape:ok', index: 'a1' }))
	const sync = () => syncDocs(docA, docB)
	sync()
	return { a, b, sync }
}

/** Was Geometrie und Hit-Test über alle Shapes von A brauchen; darf nicht werfen. */
function exercise(store: BoardStore) {
	const ctx = { frames: [], shapes: store }
	for (const s of store.getAll()) getShapePageBounds(s, ctx)
	getTopShapeAt(store.getAll(), { x: 50, y: 50 }, ctx, 8)
	return indexForNew(store.getAll())
}

// Fremde Clients schreiben direkt ins Y.Doc; der Store prüft beim Lesen und blendet Kaputtes aus.
const broken: [string, (b: BoardStore) => void][] = [
	[
		'Pfeil-Ende null',
		(b) => {
			b.create(arrow({ id: 'shape:x', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }))
			;(b.shapes.get('shape:x')!.get('props') as Y.Map<unknown>).set('end', null)
		},
	],
	[
		'Pfeil-Anfang "x"',
		(b) => {
			b.create(arrow({ id: 'shape:x', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }))
			b.update('shape:x', { props: { start: 'x' } as never })
		},
	],
	[
		'Bindung ohne Anker',
		(b) => {
			b.create(arrow({ id: 'shape:x', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }))
			b.update('shape:x', { props: { end: { boundShapeId: 'shape:ok' } } as never })
		},
	],
	[
		'Zeichnung ohne props',
		(b) => {
			b.create(draw({ id: 'shape:x', points: [0, 0, 10, 10] }))
			b.shapes.get('shape:x')!.delete('props')
		},
	],
	['Punkte ungerader Länge', (b) => b.create(draw({ id: 'shape:x', points: [0, 0, 10] }))],
	['Punkte mit Text', (b) => b.create(draw({ id: 'shape:x', points: [0, 'a', 10, 10] as never }))],
	['x ist NaN', (b) => b.create(note({ id: 'shape:x', x: NaN }))],
	['y ist Text', (b) => b.create(note({ id: 'shape:x', y: '5' as never }))],
	['Breite unendlich', (b) => b.create(geo({ id: 'shape:x', w: Infinity }))],
	['unbekannter Typ', (b) => b.create({ ...note({ id: 'shape:x' }), type: 'kreis' as never })],
	['Eintrag ist kein Y.Map', (b) => b.shapes.set('shape:x', 'kaputt' as never)],
]

describe('Fremde Shape-Daten', () => {
	it.each(broken)('blendet aus, statt das Board zu stoppen: %s', (_, manipulate) => {
		const { a, b, sync } = pair()
		b.transact(() => manipulate(b), 'devtools')
		sync()
		expect(a.get('shape:x')).toBeUndefined()
		expect(a.getAll().map((s) => s.id)).toEqual(['shape:ok'])
		expect(a.getByPage('page:automation').map((s) => s.id)).toEqual(['shape:ok'])
		expect(() => exercise(a)).not.toThrow()
		// nur ausgeblendet, nicht gelöscht
		expect(a.shapes.has('shape:x')).toBe(true)
	})

	it('zeigt eine reparierte Shape wieder an', () => {
		const { a, b, sync } = pair()
		b.create(arrow({ id: 'shape:x', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }))
		b.update('shape:x', { props: { end: null } as never })
		sync()
		expect(a.get('shape:x')).toBeUndefined()
		b.update('shape:x', { props: { end: { x: 5, y: 5 } } })
		sync()
		expect(a.get('shape:x')).toMatchObject({ props: { end: { x: 5, y: 5 } } })
	})

	it.each([['a10'], ['zzzz'], [''], ['b'], ['a1!'], [5]])(
		'ersetzt einen ungültigen index (%j) durch einen gültigen',
		(bad) => {
			const { a, b, sync } = pair()
			b.create(note({ id: 'shape:x', index: 'a2' }))
			b.update('shape:x', { index: bad as string })
			sync()
			const shape = a.get('shape:x')!
			expect(shape).toBeDefined()
			expect(shape.index).not.toBe(bad)
			expect(() => generateKeyBetween(shape.index, null)).not.toThrow()
			expect(() => exercise(a)).not.toThrow()
			expect(a.getAll()).toHaveLength(2)
		},
	)

	it('setzt unbekannte Farben, Größen und Füllungen auf Standardwerte', () => {
		const { a, b, sync } = pair()
		b.create(geo({ id: 'shape:x' }))
		b.update('shape:x', {
			props: { color: 'pink', size: 'riesig', fill: 7, geo: 'stern' } as never,
		})
		b.create(note({ id: 'shape:y', index: 'a3' }))
		b.update('shape:y', { props: { color: null, scale: -1 } as never })
		sync()
		expect(a.get('shape:x')!.props).toMatchObject({
			color: 'black',
			size: 'm',
			fill: 'none',
			geo: 'rectangle',
		})
		expect(a.get('shape:y')!.props).toMatchObject({ color: 'yellow', scale: 1 })
	})

	it('ersetzt kaputten Rich Text und entfernt falsch typisierte Autor-Angaben', () => {
		const { a, b, sync } = pair()
		b.create(note({ id: 'shape:x' }))
		b.update('shape:x', {
			props: { richText: { type: 'doc', content: 5 } } as never,
			meta: { authorName: { böse: true }, authorId: 'u1' } as never,
		})
		sync()
		const shape = a.get('shape:x')!
		expect(shape.props).toMatchObject({ richText: { type: 'doc', content: [] } })
		expect(shape.meta).toEqual({ authorId: 'u1' })
		expect(() => exercise(a)).not.toThrow()
	})

	it('liefert gültige Shapes unverändert', () => {
		const store = new BoardStore(new Y.Doc())
		const shapes: AnyShape[] = [
			note({ id: 'shape:n', parentId: 'frame:1', x: 1, y: 2, index: 'a1' }),
			geo({ id: 'shape:g', index: 'a2', fill: 'semi', geo: 'ellipse' }),
			draw({ id: 'shape:d', index: 'a3', points: [0, 0, 1, 1] }),
			arrow({
				id: 'shape:p',
				index: 'a4',
				start: { x: 0, y: 0 },
				end: {
					boundShapeId: 'shape:n',
					normalizedAnchor: { x: 0.5, y: 0.5 },
					fallback: { x: 3, y: 4 },
				},
			}),
		]
		for (const s of shapes) store.create(s)
		for (const s of shapes) expect(store.get(s.id)).toEqual(s)
	})
})

describe('Notizblock', () => {
	const pad = (props: Record<string, unknown> = {}): AnyShape =>
		({
			...note({ id: 'shape:block', index: 'a2' }),
			type: 'note-pad',
			props: {
				w: 200,
				h: 240,
				color: 'blue',
				size: 'l',
				scale: 2,
				richText: { type: 'doc', content: [{ type: 'paragraph' }] },
				...props,
			},
		}) as AnyShape

	it('liefert einen gültigen Block unverändert, Geometrie wie eine Note', () => {
		const store = new BoardStore(new Y.Doc())
		store.create(pad())
		expect(store.get('shape:block')).toEqual(pad())
		expect(getShapePageBounds(store.get('shape:block')!, { frames: [], shapes: store })).toEqual({
			x: 0,
			y: 0,
			w: 400,
			h: 480,
		})
	})

	it.each([
		['Breite NaN', { w: NaN }],
		['Höhe als Text', { h: '200' }],
		['Breite fehlt', { w: undefined }],
	])('blendet ungültige Maße aus: %s', (_, props) => {
		const { a, b, sync } = pair()
		b.create(pad(props))
		sync()
		expect(a.get('shape:block')).toBeUndefined()
		expect(() => exercise(a)).not.toThrow()
	})

	it('setzt kaputte Stile, Skalierung und Vorlage auf Standardwerte', () => {
		const { a, b, sync } = pair()
		b.create(pad({ color: 'gold', size: 'riesig', scale: -3, richText: { content: 'x' } }))
		sync()
		expect(a.get('shape:block')!.props).toMatchObject({
			color: 'yellow',
			size: 'm',
			scale: 1,
			richText: { type: 'doc', content: [] },
		})
	})
})

describe('Bild: optionale Vorschau', () => {
	const image = (props: Record<string, unknown>): AnyShape =>
		({
			id: 'shape:bild',
			type: 'image',
			pageId: 'page:automation',
			parentId: null,
			x: 0,
			y: 0,
			index: 'a2',
			props: { w: 100, h: 50, src: '/board/assets/k1/a.png', ...props },
			meta: {},
		}) as AnyShape

	it('übernimmt previewSrc als Text, ohne Vorschau bleibt das Bild gültig', () => {
		const { a } = pair()
		a.create(image({ previewSrc: '/board/assets/k1/b.webp' }))
		expect(a.get('shape:bild')?.props).toMatchObject({ previewSrc: '/board/assets/k1/b.webp' })
		a.delete('shape:bild')
		a.create(image({}))
		expect(a.get('shape:bild')?.props).not.toHaveProperty('previewSrc')
	})

	it('kaputte Vorschau fällt weg, das Bild bleibt', () => {
		const { a, b, sync } = pair()
		b.create(image({ previewSrc: 42 }))
		sync()
		const shape = a.get('shape:bild')
		expect(shape?.props).toMatchObject({ src: '/board/assets/k1/a.png' })
		expect(shape?.props).not.toHaveProperty('previewSrc')
	})
})

describe('Datei-Shapes (file, video) und Download-Angaben', () => {
	const shape = (type: string, props: Record<string, unknown>, id = 'shape:datei'): AnyShape =>
		({
			id,
			type,
			pageId: 'page:automation',
			parentId: null,
			x: 0,
			y: 0,
			index: 'a3',
			props,
			meta: {},
		}) as AnyShape
	const SRC = '/board/assets/k1/a.csv'

	it('liest file und video mit Name und Größe', () => {
		const { a } = pair()
		a.create(shape('file', { w: 960, h: 800, src: SRC, name: 'liste.csv', bytes: 1234 }))
		a.create(shape('video', { w: 960, h: 600, src: SRC, name: 'clip.mp4', bytes: 99 }, 'shape:v'))
		expect(a.get('shape:datei')?.props).toMatchObject({ name: 'liste.csv', bytes: 1234 })
		expect(a.get('shape:v')?.type).toBe('video')
	})

	it('blendet file und video ohne src oder Maße aus', () => {
		const { a, b, sync } = pair()
		b.create(shape('file', { w: 960, h: 800, name: 'x.csv', bytes: 1 }, 'shape:ohne-src'))
		b.create(shape('video', { w: 'breit', h: 600, src: SRC }, 'shape:ohne-w'))
		sync()
		expect(a.get('shape:ohne-src')).toBeUndefined()
		expect(a.get('shape:ohne-w')).toBeUndefined()
	})

	it('blendet file und video mit Breite oder Höhe 0, negativ oder über 20000 aus', () => {
		const { a, b, sync } = pair()
		const maße: Array<[string, number, number]> = [
			['null', 0, 100],
			['negativ', 100, -5],
			['riesig', 20001, 100],
			['riesig-h', 100, 1e9],
		]
		for (const [n, w, h] of maße) {
			b.create(shape('file', { w, h, src: SRC }, `shape:f-${n}`))
			b.create(shape('video', { w, h, src: SRC }, `shape:v-${n}`))
		}
		b.create(shape('file', { w: 20000, h: 20000, src: SRC }, 'shape:grenze'))
		sync()
		for (const [n] of maße) {
			expect(a.get(`shape:f-${n}`)).toBeUndefined()
			expect(a.get(`shape:v-${n}`)).toBeUndefined()
		}
		expect(a.get('shape:grenze')).toBeDefined()
	})

	it('Name: kein String wird leer, lang wird gekürzt, Steuerzeichen fallen weg; bytes ungültig → 0', () => {
		const { a, b, sync } = pair()
		b.create(shape('file', { w: 1, h: 1, src: SRC, name: 42, bytes: Number.NaN }, 'shape:n1'))
		b.create(
			shape(
				'file',
				{ w: 1, h: 1, src: SRC, name: `${'a'.repeat(300)}.csv`, bytes: -5 },
				'shape:n2',
			),
		)
		b.create(shape('video', { w: 1, h: 1, src: SRC, name: 'ab‮csv.mp4', bytes: 12.4 }, 'shape:n3'))
		sync()
		expect(a.get('shape:n1')?.props).toMatchObject({ name: '', bytes: 0 })
		const lang = a.get('shape:n2')?.props as { name: string; bytes: number }
		expect([...lang.name].length).toBeLessThanOrEqual(120)
		expect(lang.name.endsWith('.csv')).toBe(true)
		expect(lang.bytes).toBe(0)
		expect(a.get('shape:n3')?.props).toMatchObject({ name: 'abcsv.mp4', bytes: 12 })
	})

	it('Bild und PDF behalten gültige Angaben, kaputte fallen weg, alte bleiben unverändert', () => {
		const { a, b, sync } = pair()
		b.create(shape('image', { w: 1, h: 1, src: SRC, name: 'foto.png', bytes: 10 }, 'shape:i1'))
		b.create(shape('image', { w: 1, h: 1, src: SRC, name: 7, bytes: 'viel' }, 'shape:i2'))
		b.create(shape('image', { w: 1, h: 1, src: SRC }, 'shape:i3'))
		b.create(
			shape('pdf-viewer', { w: 1, h: 1, src: SRC, page: 1, name: '', bytes: -1 }, 'shape:p1'),
		)
		sync()
		expect(a.get('shape:i1')?.props).toMatchObject({ name: 'foto.png', bytes: 10 })
		expect(a.get('shape:i2')?.props).not.toHaveProperty('name')
		expect(a.get('shape:i2')?.props).not.toHaveProperty('bytes')
		expect(a.get('shape:i3')?.props).toEqual({ w: 1, h: 1, src: SRC })
		expect(a.get('shape:p1')?.props).not.toHaveProperty('name')
		expect(a.get('shape:p1')?.props).not.toHaveProperty('bytes')
	})
})
