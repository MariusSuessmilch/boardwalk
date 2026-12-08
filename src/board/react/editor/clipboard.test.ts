import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { BoardStore, boxCenter, isArrowBinding } from '../../core'
import type { ShapeOf, Vec } from '../../core'
import { arrow, note } from '../../core/test-helpers'
import { CLIPBOARD_MARKER } from './clipboard'
import { DUPLICATE_OFFSET_PX } from './constants'
import { key, setup } from './test-utils'

const HASH = 'c'.repeat(64)

/** Board-JSON wie aus der Zwischenablage (auch von Hand gebaut, z. B. per DevTools). */
function payload(shapes: object[]): string {
	return JSON.stringify({ kind: 'kurs-board/shapes', version: 1, shapes })
}

const media = (type: 'image' | 'pdf-viewer', src: string, ref: string) => ({
	type,
	x: 0,
	y: 0,
	index: 'a1',
	props: type === 'image' ? { w: 100, h: 100, src } : { w: 100, h: 100, src, page: 1 },
	meta: {},
	ref,
})

describe('Einfügen: Asset-Quellen', () => {
	it('übernimmt nur Bilder und PDFs mit eigener Asset-URL (normalisiert)', () => {
		const { editor, store } = setup('trainer')
		const ids = editor.paste(
			payload([
				media('image', `/board/assets/k1/${HASH}.png`, 'shape:ok'),
				media('image', '/board/assets/../../auth/invite?token=x', 'shape:trav'),
				media('image', 'https://tracker.example/x.png', 'shape:fremd'),
				media('pdf-viewer', 'javascript:alert(1)', 'shape:js'),
				media('pdf-viewer', 'data:application/pdf;base64,JVBERi0=', 'shape:data'),
				media('pdf-viewer', `/board/assets/k1/${HASH}.pdf`, 'shape:pdf'),
			]),
			{ x: 0, y: 0 },
		)
		expect(ids).toHaveLength(2)
		const srcs = ids.map((id) => (store.get(id) as ShapeOf<'image'>).props.src)
		expect(srcs.sort()).toEqual([`/board/assets/k1/${HASH}.pdf`, `/board/assets/k1/${HASH}.png`])
		expect(editor.paste(payload([media('image', 'javascript:alert(1)', 'shape:x')]))).toEqual([])
	})
})

describe('Einfügen: Datei-Karten und Videos', () => {
	const datei = (type: 'file' | 'video', src: string, ref: string) => ({
		type,
		x: 0,
		y: 0,
		index: 'a1',
		props: { w: 960, h: 800, src, name: 'x', bytes: 5 },
		meta: {},
		ref,
	})

	it('file und video nur mit eigener Quelle der passenden Gruppe', () => {
		const { editor, store } = setup('teilnehmer')
		const ids = editor.paste(
			payload([
				datei('file', `/board/assets/k1/${HASH}.csv`, 'shape:csv'),
				datei('file', `/board/assets/k1/${HASH}.xlsx`, 'shape:xlsx'),
				datei('file', 'https://tracker.example/x.csv', 'shape:fremd'),
				datei('file', 'javascript:alert(1)', 'shape:js'),
				datei('file', `/board/assets/k1/${HASH}.mp4`, 'shape:falsche-gruppe'),
				datei('video', `/board/assets/k1/${HASH}.mp4`, 'shape:video'),
				datei('video', '/board/assets/../../auth/invite?token=x', 'shape:trav'),
				datei('video', `/board/assets/k1/${HASH}.csv`, 'shape:video-csv'),
			]),
			{ x: 0, y: 0 },
		)
		expect(ids).toHaveLength(3)
		const types = ids.map((id) => store.get(id)!.type).sort()
		expect(types).toEqual(['file', 'file', 'video'])
	})

	it('ein Bild mit .csv-Quelle fällt weg', () => {
		const { editor } = setup('teilnehmer')
		expect(
			editor.paste(payload([media('image', `/board/assets/k1/${HASH}.csv`, 'shape:x')]), {
				x: 0,
				y: 0,
			}),
		).toEqual([])
	})
})

/** Pfeil von Note A (100, 100) zu Note B (1000, 100), beide Enden gebunden. */
function boundArrowScene() {
	const ctx = setup('teilnehmer')
	ctx.store.create(note({ id: 'shape:a', x: 100, y: 100, index: 'a1' }))
	ctx.store.create(note({ id: 'shape:b', x: 1000, y: 100, index: 'a2' }))
	ctx.store.create(
		arrow({
			id: 'shape:pfeil',
			x: 0,
			y: 0,
			index: 'a3',
			start: { boundShapeId: 'shape:a', normalizedAnchor: { x: 0.5, y: 0.5 } },
			end: { boundShapeId: 'shape:b', normalizedAnchor: { x: 0.5, y: 0.5 } },
		}),
	)
	return ctx
}

const shift = (p: Vec, d: number): Vec => ({ x: p.x + d, y: p.y + d })

describe('Kopieren gebundener Pfeile', () => {
	it('Cmd+D ohne die Ziele: Kopie mit freien Enden, um den Versatz neben dem Original', () => {
		const { editor, store } = boundArrowScene()
		const orig = editor.getArrowTerminals(store.get('shape:pfeil') as ShapeOf<'arrow'>)
		editor.select(['shape:pfeil'])
		editor.keyDown(key('d', { metaKey: true }))
		const [id] = editor.state.selectedIds
		const copy = store.get(id) as ShapeOf<'arrow'>
		expect(isArrowBinding(copy.props.start)).toBe(false)
		expect(isArrowBinding(copy.props.end)).toBe(false)
		const t = editor.getArrowTerminals(copy)
		expect(t.start).toEqual(shift(orig.start, DUPLICATE_OFFSET_PX))
		expect(t.end).toEqual(shift(orig.end, DUPLICATE_OFFSET_PX))
	})

	it('mit einem Ziel: Bindung an die mitkopierte Shape wird umgehängt, die andere wird frei', () => {
		const { editor, store } = boundArrowScene()
		const orig = editor.getArrowTerminals(store.get('shape:pfeil') as ShapeOf<'arrow'>)
		editor.select(['shape:a', 'shape:pfeil'])
		const ids = editor.duplicateSelected()
		const copy = ids.map((id) => store.get(id)!).find((s) => s.type === 'arrow') as ShapeOf<'arrow'>
		const noteCopy = ids.find((id) => store.get(id)!.type === 'note')
		expect(copy.props.start).toMatchObject({ boundShapeId: noteCopy })
		expect(isArrowBinding(copy.props.end)).toBe(false)
		expect(editor.getArrowTerminals(copy).end).toEqual(shift(orig.end, DUPLICATE_OFFSET_PX))
	})

	it('Einfügen in einen neuen Arbeitsinhalt: Pfeil behält seine Länge, Mitte am Zielpunkt', () => {
		const { editor, store } = boundArrowScene()
		const orig = editor.getArrowTerminals(store.get('shape:pfeil') as ShapeOf<'arrow'>)
		editor.select(['shape:pfeil'])
		const json = editor.copySelected()!
		editor.setStore(new BoardStore(new Y.Doc()))
		const [id] = editor.paste(CLIPBOARD_MARKER + json, { x: 3000, y: 3000 })
		const pasted = editor.getShape(id) as ShapeOf<'arrow'>
		const t = editor.getArrowTerminals(pasted)
		expect(t.end.x - t.start.x).toBeCloseTo(orig.end.x - orig.start.x)
		expect(t.end.y - t.start.y).toBeCloseTo(orig.end.y - orig.start.y)
		expect(boxCenter(editor.getPageBounds(pasted))).toEqual({ x: 3000, y: 3000 })
	})

	it('Pfeil mit beiden Zielen: Mitte der eingefügten Gruppe am Zielpunkt', () => {
		const { editor, store } = boundArrowScene()
		editor.select(['shape:a', 'shape:b', 'shape:pfeil'])
		const ids = editor.paste(editor.copySelected(), { x: 3000, y: 3000 })
		expect(ids).toHaveLength(3)
		const pasted = ids.map((id) => store.get(id)!)
		const arrowCopy = pasted.find((s) => s.type === 'arrow') as ShapeOf<'arrow'>
		expect(isArrowBinding(arrowCopy.props.start) && isArrowBinding(arrowCopy.props.end)).toBe(true)
		const bounds = editor.getSelectionBounds()!
		expect(boxCenter(bounds).x).toBeCloseTo(3000)
		expect(boxCenter(bounds).y).toBeCloseTo(3000)
	})
})

describe('Einfügen: fehlende oder doppelte ref', () => {
	const geoShape = (x: number, ref?: string) => ({
		type: 'geo',
		x,
		y: 0,
		index: 'a1',
		props: {
			geo: 'rectangle',
			w: 100,
			h: 100,
			color: 'black',
			fill: 'none',
			size: 'm',
			richText: { type: 'doc', content: [] },
		},
		meta: {},
		...(ref === undefined ? {} : { ref }),
	})

	it('ohne ref: jede Shape bekommt eine eigene ID, alle werden eingefügt', () => {
		const { editor, store } = setup()
		const ids = editor.paste(payload([geoShape(0), geoShape(200), geoShape(400, '')]), {
			x: 500,
			y: 500,
		})
		expect(ids).toHaveLength(3)
		expect(new Set(ids).size).toBe(3)
		expect(store.getAll()).toHaveLength(3)
	})

	it('doppelte ref: alle eingefügt, Pfeil-Bindung an die mehrdeutige ref wird frei', () => {
		const { editor, store } = setup()
		const bound = { boundShapeId: 'shape:x', normalizedAnchor: { x: 0.5, y: 0.5 } }
		const ids = editor.paste(
			payload([
				geoShape(0, 'shape:x'),
				geoShape(200, 'shape:x'),
				{
					type: 'arrow',
					x: 0,
					y: 0,
					index: 'a2',
					props: {
						start: bound,
						end: { x: 300, y: 0 },
						color: 'black',
						size: 's',
						richText: { type: 'doc', content: [] },
					},
					meta: {},
					ref: 'shape:p',
				},
			]),
			{ x: 500, y: 500 },
		)
		expect(ids).toHaveLength(3)
		expect(new Set(ids).size).toBe(3)
		const arrowCopy = ids.map((id) => store.get(id)!).find((s) => s.type === 'arrow')
		expect(isArrowBinding((arrowCopy as ShapeOf<'arrow'>).props.start)).toBe(false)
	})
})

describe('Einfügen: Bindung an eine Shape außerhalb der Einfügung', () => {
	it('wird frei – am gemerkten Ausweich-Ende, sonst an der Pfeil-Position', () => {
		const { editor, store } = setup()
		const arrowShape = (start: object) => ({
			type: 'arrow',
			x: 0,
			y: 0,
			index: 'a1',
			props: {
				start,
				end: { x: 600, y: 0 },
				color: 'black',
				size: 's',
				richText: { type: 'doc', content: [] },
			},
			meta: {},
			ref: 'shape:p',
		})
		const anchor = { x: 0.5, y: 0.5 }
		const [withFallback] = editor.paste(
			payload([
				arrowShape({
					boundShapeId: 'shape:weg',
					normalizedAnchor: anchor,
					fallback: { x: 200, y: 0 },
				}),
			]),
			{ x: 400, y: 0 },
		)
		expect((store.get(withFallback) as ShapeOf<'arrow'>).props.start).toEqual({ x: 200, y: 0 })
		const [without] = editor.paste(
			payload([arrowShape({ boundShapeId: 'shape:weg', normalizedAnchor: anchor })]),
			{ x: 300, y: 0 },
		)
		expect((store.get(without) as ShapeOf<'arrow'>).props.start).toEqual({ x: 0, y: 0 })
		// Mitte der Einfügung am Zielpunkt (Rahmen wie die eingefügten Enden)
		expect(boxCenter(editor.getPageBounds(store.get(withFallback)!)).x).toBeCloseTo(400)
		expect(boxCenter(editor.getPageBounds(store.get(without)!)).x).toBeCloseTo(300)
	})
})
