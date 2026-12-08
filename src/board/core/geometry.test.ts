import { describe, expect, it } from 'vitest'
import {
	boxContains,
	boxContainsPoint,
	boxesIntersect,
	getShapePageBounds,
	getShapePagePosition,
	getTopShapeAt,
	hitTestShape,
	unionBoxes,
	type GeometryContext,
} from './geometry'
import { arrow, draw, geo, note } from './test-helpers'
import { EMPTY_TEXT_WIDTH_EM, FONT_SIZES, LINE_HEIGHT, type AnyShape, type RichText } from './types'

const frames = [{ id: 'frame:1', x: 1000, y: 500, w: 1200, h: 900 }]

function ctxOf(...shapes: AnyShape[]): GeometryContext {
	return { frames, shapes: new Map(shapes.map((s) => [s.id, s])) }
}

describe('Seiten-Bounds', () => {
	it('löst den Eltern-Frame auf', () => {
		const n = note({ id: 'shape:n', parentId: 'frame:1', x: 50, y: 60 })
		expect(getShapePagePosition(n, frames)).toEqual({ x: 1050, y: 560 })
		expect(getShapePageBounds(n, ctxOf(n))).toEqual({ x: 1050, y: 560, w: 200, h: 200 })
	})

	it('behandelt unbekannte Frames wie die Seite', () => {
		const n = note({ id: 'shape:n', parentId: 'frame:weg', x: 50, y: 60 })
		expect(getShapePagePosition(n, frames)).toEqual({ x: 50, y: 60 })
	})

	it('skaliert Notes', () => {
		const n = note({ id: 'shape:n' })
		const scaled = { ...n, props: { ...n.props, scale: 2 } } as AnyShape
		expect(getShapePageBounds(scaled, ctxOf(scaled))).toMatchObject({ w: 400, h: 400 })
	})

	it('berechnet Zeichnungen aus den Punkten', () => {
		const d = draw({ id: 'shape:d', x: 100, y: 100, points: [0, 0, 50, -20, -10, 30] })
		expect(getShapePageBounds(d, ctxOf(d))).toEqual({ x: 90, y: 80, w: 60, h: 50 })
	})

	it('schätzt Texthöhen über die Zeilen und nimmt gemessene Höhen', () => {
		const text: AnyShape = {
			...note({ id: 'shape:t' }),
			type: 'text',
			props: {
				w: 300,
				color: 'black',
				size: 'm',
				autoSize: true,
				richText: {
					type: 'doc',
					content: [
						{ type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }] },
						{ type: 'paragraph' },
					],
				},
			},
		}
		expect(getShapePageBounds(text, ctxOf(text)).h).toBeCloseTo(3 * FONT_SIZES.m * LINE_HEIGHT)
		const measured = { ...ctxOf(text), textHeights: new Map([['shape:t', 77]]) }
		expect(getShapePageBounds(text, measured).h).toBe(77)
	})

	it('gibt leeren Texten eine Mindestgröße (Platzhalter), auch ohne Breite und mit zu kleiner Messung', () => {
		const fs = FONT_SIZES.m
		const textOf = (w: number, richText: RichText): AnyShape => ({
			...note({ id: 'shape:leer', x: 100, y: 100 }),
			type: 'text',
			props: { w, color: 'black', size: 'm', autoSize: true, richText },
		})
		const leer = textOf(0, { type: 'doc', content: [{ type: 'paragraph' }] })
		expect(getShapePageBounds(leer, ctxOf(leer))).toEqual({
			x: 100,
			y: 100,
			w: fs * EMPTY_TEXT_WIDTH_EM,
			h: fs * LINE_HEIGHT,
		})
		const zuKlein = { ...ctxOf(leer), textHeights: new Map([['shape:leer', 10]]) }
		expect(getShapePageBounds(leer, zuKlein).h).toBeCloseTo(fs * LINE_HEIGHT)
		// Getroffen auch am rechten Ende des Platzhalters
		expect(hitTestShape(leer, { x: 100 + fs * 2, y: 100 + fs / 2 }, ctxOf(leer), 0)).toBe(true)
		// Nur Leerzeichen gilt als leer; mit Inhalt bleibt die Breite des Inhalts (mindestens eine Schriftgröße)
		const blank = textOf(0, textDocOf('   '))
		expect(getShapePageBounds(blank, ctxOf(blank)).w).toBeCloseTo(fs * EMPTY_TEXT_WIDTH_EM)
		const kurz = textOf(10, textDocOf('i'))
		expect(getShapePageBounds(kurz, ctxOf(kurz)).w).toBeCloseTo(fs)
		const lang = textOf(900, textDocOf('Langer Text'))
		expect(getShapePageBounds(lang, ctxOf(lang)).w).toBe(900)
	})
})

function textDocOf(text: string): RichText {
	return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}

describe('Datei-Shapes', () => {
	it('Rahmen von file und video ist w × h', () => {
		for (const type of ['file', 'video'] as const) {
			const s = {
				id: `shape:${type}`,
				type,
				pageId: 'page:automation',
				parentId: null,
				x: 10,
				y: 20,
				index: 'a1',
				props: { w: 960, h: 800, src: '/board/assets/k1/a.csv', name: 'a.csv', bytes: 1 },
				meta: {},
			} as AnyShape
			expect(getShapePageBounds(s, ctxOf(s))).toEqual({ x: 10, y: 20, w: 960, h: 800 })
		}
	})
})

describe('Treffer-Test', () => {
	it('trifft Zeichnungen nur nahe der Linie', () => {
		const d = draw({ id: 'shape:d', x: 100, y: 100, points: [0, 0, 100, 0, 100, 100] })
		const ctx = ctxOf(d)
		expect(hitTestShape(d, { x: 150, y: 104 }, ctx, 4)).toBe(true)
		expect(hitTestShape(d, { x: 150, y: 110 }, ctx, 4)).toBe(false)
		expect(hitTestShape(d, { x: 150, y: 150 }, ctx, 4)).toBe(false)
		expect(hitTestShape(d, { x: 196, y: 150 }, ctx, 4)).toBe(true)
	})

	it('trifft einen Punkt-Strich', () => {
		const d = draw({ id: 'shape:d', x: 10, y: 10, points: [0, 0] })
		expect(hitTestShape(d, { x: 13, y: 10 }, ctxOf(d), 4)).toBe(true)
	})

	it('trifft Pfeile über den Abstand zur Linie', () => {
		const a = arrow({ id: 'shape:a', x: 0, y: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 100 } })
		const ctx = ctxOf(a)
		expect(hitTestShape(a, { x: 50, y: 53 }, ctx, 3)).toBe(true)
		expect(hitTestShape(a, { x: 50, y: 60 }, ctx, 3)).toBe(false)
		expect(hitTestShape(a, { x: 120, y: 120 }, ctx, 3)).toBe(false)
	})

	it('zählt das Innere ungefüllter Formen nur mit hollow (Standard)', () => {
		const r = geo({ id: 'shape:r', w: 100, h: 100, fill: 'none' })
		const ctx = ctxOf(r)
		expect(hitTestShape(r, { x: 50, y: 50 }, ctx, 2)).toBe(true)
		expect(hitTestShape(r, { x: 50, y: 50 }, ctx, 2, { hollow: false })).toBe(false)
		expect(hitTestShape(r, { x: 1, y: 50 }, ctx, 2, { hollow: false })).toBe(true)
	})

	it('trifft Ellipsen nicht in den Ecken der Bounds', () => {
		const e = geo({ id: 'shape:e', w: 100, h: 100, geo: 'ellipse' })
		const ctx = ctxOf(e)
		expect(hitTestShape(e, { x: 50, y: 50 }, ctx, 0)).toBe(true)
		expect(hitTestShape(e, { x: 5, y: 5 }, ctx, 2)).toBe(false)
	})

	it('trifft Flächen mit Toleranz außerhalb des Randes', () => {
		const n = note({ id: 'shape:n' })
		expect(hitTestShape(n, { x: 203, y: 100 }, ctxOf(n), 4)).toBe(true)
		expect(hitTestShape(n, { x: 210, y: 100 }, ctxOf(n), 4)).toBe(false)
	})
})

describe('oberste Shape am Punkt', () => {
	it('wählt den höchsten index', () => {
		const unten = note({ id: 'shape:unten', index: 'a1' })
		const oben = note({ id: 'shape:oben', index: 'a2', x: 50 })
		const ctx = ctxOf(unten, oben)
		expect(getTopShapeAt([oben, unten], { x: 100, y: 100 }, ctx, 0)?.id).toBe('shape:oben')
		expect(getTopShapeAt([oben, unten], { x: 20, y: 100 }, ctx, 0)?.id).toBe('shape:unten')
		expect(getTopShapeAt([oben, unten], { x: 900, y: 100 }, ctx, 0)).toBeUndefined()
	})

	it('lässt Notes in einem ungefüllten Rahmen anklickbar', () => {
		const rahmen = geo({ id: 'shape:rahmen', index: 'a9', w: 800, h: 800, fill: 'none' })
		const innen = geo({
			id: 'shape:innen',
			index: 'a8',
			x: 400,
			y: 400,
			w: 300,
			h: 300,
			fill: 'none',
		})
		const n = note({ id: 'shape:n', index: 'a1', x: 100, y: 100 })
		const all = [rahmen, innen, n]
		const ctx = ctxOf(...all)
		expect(getTopShapeAt(all, { x: 150, y: 150 }, ctx, 2)?.id).toBe('shape:n')
		expect(getTopShapeAt(all, { x: 1, y: 400 }, ctx, 2)?.id).toBe('shape:rahmen')
		expect(getTopShapeAt(all, { x: 500, y: 500 }, ctx, 2)?.id).toBe('shape:innen')
		expect(getTopShapeAt(all, { x: 350, y: 600 }, ctx, 2)?.id).toBe('shape:rahmen')
	})
})

describe('Box-Funktionen', () => {
	const a = { x: 0, y: 0, w: 100, h: 100 }
	it('schneidet und enthält', () => {
		expect(boxesIntersect(a, { x: 90, y: 90, w: 50, h: 50 })).toBe(true)
		expect(boxesIntersect(a, { x: 101, y: 0, w: 50, h: 50 })).toBe(false)
		expect(boxContains(a, { x: 10, y: 10, w: 90, h: 90 })).toBe(true)
		expect(boxContains(a, { x: 10, y: 10, w: 91, h: 90 })).toBe(false)
		expect(boxContainsPoint(a, { x: 100, y: 0 })).toBe(true)
		expect(boxContainsPoint(a, { x: 100.1, y: 0 })).toBe(false)
	})

	it('vereinigt Boxen', () => {
		expect(unionBoxes([a, { x: -10, y: 50, w: 20, h: 100 }])).toEqual({
			x: -10,
			y: 0,
			w: 110,
			h: 150,
		})
		expect(unionBoxes([])).toBeUndefined()
	})
})
