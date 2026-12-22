import { describe, expect, it } from 'vitest'
import { LOD_HTML_DOWN, LOD_HTML_UP, THUMB_SMALL_PX } from './constants'
import {
	computeView,
	keepAlive,
	nextLod,
	nextShapeArea,
	sameView,
	zoomStep,
	type ViewFrame,
} from './view'

const viewport = { w: 1000, h: 800 }

function vf(id: string, x: number, y: number, w = 1000, h = 750): ViewFrame {
	const box = { x, y, w, h }
	return { id, box, extent: box }
}

describe('nextLod (Hysterese)', () => {
	it('zeigt die eingepasste Folie auf einem Smartphone als HTML, damit ihre Knöpfe da sind', () => {
		const frame = {
			id: 'f',
			box: { x: 0, y: 0, w: 1000, h: 560 },
			extent: { x: 0, y: 0, w: 1000, h: 560 },
		}
		const phone = { w: 390, h: 844 }
		expect(computeView([frame], { x: 0, y: 0, z: 0.298 }, phone, {}).lod.f).toBe('html')
		expect(computeView([frame], { x: 0, y: 0, z: 0.16 }, phone, { f: 'html' }).lod.f).toBe('thumb')
		expect(computeView([frame], { x: 0, y: 0, z: 0.298 }, { w: 1280, h: 800 }, {}).lod.f).toBe(
			'thumb',
		)
	})

	it('schaltet erst ab LOD_HTML_UP hoch und erst unter LOD_HTML_DOWN zurück', () => {
		expect(nextLod('thumb', LOD_HTML_UP - 1, true, true)).toBe('thumb')
		expect(nextLod('thumb', LOD_HTML_UP, true, true)).toBe('html')
		// Zwischen den Schwellen bleibt der bisherige Zustand.
		const between = (LOD_HTML_UP + LOD_HTML_DOWN) / 2
		expect(nextLod('thumb', between, true, true)).toBe('thumb')
		expect(nextLod('html', between, true, true)).toBe('html')
		expect(nextLod('html', LOD_HTML_DOWN - 1, true, true)).toBe('thumb')
	})

	it('unter THUMB_SMALL_PX das kleine Vorschaubild, auch beim Zurückfallen aus HTML', () => {
		expect(nextLod('thumb', THUMB_SMALL_PX - 1, true, true)).toBe('thumb-s')
		expect(nextLod('thumb-s', THUMB_SMALL_PX, true, true)).toBe('thumb')
		expect(nextLod('html', THUMB_SMALL_PX - 1, true, true)).toBe('thumb-s')
	})

	it('HTML nur im Bild; beim Verlassen erst außerhalb des Halte-Rands zurück', () => {
		expect(nextLod('thumb', 800, false, true)).toBe('thumb')
		expect(nextLod('html', 800, false, true)).toBe('html')
		expect(nextLod('html', 800, false, false)).toBe('thumb')
	})
})

describe('computeView', () => {
	const frames = [
		vf('im-bild', 100, 100),
		vf('im-rand', 1100, 0), // rechts neben dem Bild, innerhalb von 0,5 Bildbreite
		vf('weit-weg', 5000, 5000),
		vf('links-im-rand', -1400, 0),
	]

	it('rendert nur, was Bild plus Rand schneidet (Reihenfolge bleibt)', () => {
		const view = computeView(frames, { x: 0, y: 0, z: 1 }, viewport, {})
		expect(view.ids).toEqual(['im-bild', 'im-rand', 'links-im-rand'])
	})

	it('HTML nur für breite Frames im Bild, Rand-Frames als Vorschaubild', () => {
		const view = computeView(frames, { x: 0, y: 0, z: 1 }, viewport, {})
		expect(view.lod).toEqual({ 'im-bild': 'html', 'im-rand': 'thumb', 'links-im-rand': 'thumb' })
	})

	it('Übersicht: alles im Bild, kleine Frames bleiben Vorschaubild', () => {
		const view = computeView(frames, { x: 0, y: 0, z: 0.1 }, viewport, {})
		expect(view.ids).toHaveLength(4)
		// 100 px breit: kleines Vorschaubild
		expect(Object.values(view.lod).every((l) => l === 'thumb-s')).toBe(true)
		const knapp = computeView(frames, { x: 0, y: 0, z: (LOD_HTML_UP - 1) / 1000 }, viewport, {})
		expect(knapp.lod['im-bild']).toBe('thumb')
	})

	it('nutzt den vorherigen Zustand für die Hysterese', () => {
		const z = (LOD_HTML_UP + LOD_HTML_DOWN) / 2 / 1000
		const camera = { x: 0, y: 0, z }
		expect(computeView(frames, camera, viewport, {}).lod['im-bild']).toBe('thumb')
		expect(computeView(frames, camera, viewport, { 'im-bild': 'html' }).lod['im-bild']).toBe('html')
	})

	it('cullt über die Ausdehnung (z. B. Karten unter dem Frame), nicht nur den Rahmen', () => {
		const tall: ViewFrame = {
			id: 'mit-karten',
			box: { x: 0, y: -3000, w: 1000, h: 750 },
			extent: { x: 0, y: -3000, w: 1000, h: 2700 },
		}
		const view = computeView([tall], { x: 0, y: 0, z: 1 }, viewport, {})
		expect(view.ids).toEqual(['mit-karten'])
		expect(view.lod['mit-karten']).toBe('thumb')
	})

	it('sameView vergleicht IDs und Detailstufen', () => {
		const a = { ids: ['x', 'y'], lod: { x: 'thumb', y: 'html' } as const }
		expect(sameView(a, { ids: ['x', 'y'], lod: { x: 'thumb', y: 'html' } })).toBe(true)
		expect(sameView(a, { ids: ['x', 'y'], lod: { x: 'html', y: 'html' } })).toBe(false)
		expect(sameView(a, { ids: ['x'], lod: { x: 'thumb' } })).toBe(false)
	})
})

describe('nextShapeArea (Hysterese)', () => {
	it('bleibt stehen, solange das Bild darin liegt, und wird beim Verlassen oder starken Hineinzoomen neu', () => {
		const first = nextShapeArea(null, { x: 0, y: 0, z: 1 }, viewport)
		expect(first).toEqual({ x: -500, y: -400, w: 2000, h: 1600 })
		// Kleines Verschieben: derselbe Bereich (gleiches Objekt).
		expect(nextShapeArea(first, { x: 300, y: 200, z: 1 }, viewport)).toBe(first)
		// Bild verlässt den Bereich: neu um das Bild.
		const moved = nextShapeArea(first, { x: 600, y: 0, z: 1 }, viewport)
		expect(moved).toEqual({ x: 100, y: -400, w: 2000, h: 1600 })
		// Starkes Hineinzoomen: Bereich wäre viel zu groß, also neu.
		const zoomed = nextShapeArea(first, { x: 0, y: 0, z: 4 }, viewport)
		expect(zoomed.w).toBe(500)
	})
})

describe('zoomStep', () => {
	it('rundet auf Stufen von 2^(1/4); kleine Zoom-Änderungen ergeben dieselbe Stufe', () => {
		expect(zoomStep(1)).toBe(1)
		expect(zoomStep(0.5)).toBe(0.5)
		expect(zoomStep(0.11)).toBe(zoomStep(0.112))
		expect(zoomStep(0.11)).not.toBe(zoomStep(0.14))
		for (const z of [0.01, 0.05, 0.3, 2, 7]) {
			expect(Math.abs(Math.log2(zoomStep(z) / z))).toBeLessThanOrEqual(0.125 + 1e-9)
		}
	})
})

describe('keepAlive (LRU)', () => {
	it('hängt die aktuellen ans Ende, behält die übrigen und lässt über der Grenze die ältesten fallen', () => {
		expect(keepAlive([], ['a', 'b'], 3)).toEqual(['a', 'b'])
		expect(keepAlive(['a', 'b'], ['c'], 3)).toEqual(['a', 'b', 'c'])
		expect(keepAlive(['a', 'b', 'c'], ['a'], 3)).toEqual(['b', 'c', 'a'])
		expect(keepAlive(['a', 'b', 'c'], ['d'], 3)).toEqual(['b', 'c', 'd'])
	})

	it('die aktuellen fallen nie heraus, auch über der Grenze', () => {
		expect(keepAlive(['x'], ['a', 'b', 'c'], 2)).toEqual(['a', 'b', 'c'])
	})
})
