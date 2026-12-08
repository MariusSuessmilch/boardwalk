import { describe, expect, it } from 'vitest'
import type { Box } from '../../core'
import type { ContentFrame } from '../../content/types'
import {
	FREE_GAP,
	FREE_MARGIN,
	FREE_MAX_SCALE,
	FREE_MIN_SCALE,
	FREE_PAGE_HEIGHT,
	FREE_PAGE_WIDTH,
	freePages,
	type FreeShape,
} from './free-area'

function frame(id: string, gruppe: string, x: number, y: number): ContentFrame {
	return {
		id,
		miroFrameId: id,
		folie: `${gruppe}/${id}`,
		slug: `${gruppe}-${id}`,
		gruppe,
		titel: `Folie ${id}`,
		x,
		y,
		w: 3200,
		h: 2400,
		slide: { html: '', thumb: '', width: 1200, height: 900 },
		links: [],
		kopiertexte: [],
		elemente: [],
	}
}

/** Zwei Folien von Tag 1 nebeneinander (400 Lücke), darunter eine Folie von Tag 2. */
const FRAMES = [
	frame('a1', 'tag01', 0, 0),
	frame('a2', 'tag01', 3600, 0),
	frame('b1', 'tag02', 0, 5000),
]

const NOTE = 267
const shape = (id: string, x: number, y: number, w = NOTE, h = NOTE): FreeShape => ({
	id,
	box: { x, y, w, h },
})

const inside = (outer: Box, inner: Box) =>
	inner.x >= outer.x &&
	inner.y >= outer.y &&
	inner.x + inner.w <= outer.x + outer.w &&
	inner.y + inner.h <= outer.y + outer.h

describe('freePages: Zuordnung zur Gruppe', () => {
	it('ohne freie Shapes keine Seite', () => {
		expect(freePages([], FRAMES, 'tag01')).toEqual([])
	})

	it('jede Shape kommt zur Gruppe der Folie, die ihrem Mittelpunkt am nächsten liegt', () => {
		const shapes = [
			shape('über-a1', 1000, -600), // 467 über a1
			shape('über-b1', 1000, 4600), // Mitte 267 über b1, 2333 unter a1
		]
		const tag01 = freePages(shapes, FRAMES, 'tag01')
		const tag02 = freePages(shapes, FRAMES, 'tag02')
		expect(tag01.map((p) => p.ids)).toEqual([['über-a1']])
		expect(tag01[0].frame.id).toBe('a1')
		expect(tag02.map((p) => p.ids)).toEqual([['über-b1']])
		expect(tag02[0].frame.id).toBe('b1')
		expect(freePages(shapes, FRAMES, 'cowork')).toEqual([])
	})

	it('Gleichstand: die frühere Folie im Manifest', () => {
		// Mittelpunkt (3400, 1200): je 200 von a1 und a2
		const pages = freePages([shape('lücke', 3350, 1150, 100, 100)], FRAMES, 'tag01')
		expect(pages[0].frame.id).toBe('a1')
	})
})

describe('freePages: Bündelung', () => {
	it('nahe Shapes teilen sich eine Seite im Folienmaßstab, mittig im Ausschnitt', () => {
		const pages = freePages(
			[shape('n1', 1000, -800), shape('n2', 1000 + NOTE + 100, -800)],
			FRAMES,
			'tag01',
		)
		expect(pages).toHaveLength(1)
		const [page] = pages
		expect(page.ids).toEqual(['n1', 'n2'])
		expect(page.area).toEqual({ x: 1000, y: -800, w: 2 * NOTE + 100, h: NOTE })
		expect(page.scale).toBe(FREE_MAX_SCALE)
		expect([page.width, page.height, page.pageName]).toEqual([
			FREE_PAGE_WIDTH,
			FREE_PAGE_HEIGHT,
			`druck-${FREE_PAGE_WIDTH}x${FREE_PAGE_HEIGHT}`,
		])
		expect(page.view.x + page.view.w / 2).toBeCloseTo(page.area.x + page.area.w / 2)
		expect(page.view.y + page.view.h / 2).toBeCloseTo(page.area.y + page.area.h / 2)
		expect([page.nummer, page.anzahl, page.key]).toEqual([1, 1, 'frei-tag01-1'])
	})

	it('weiter als FREE_GAP auseinander: getrennte Seiten, nach Folie geordnet und durchnummeriert', () => {
		const rechts = shape('rechts-von-a2', 3600 + 3200 + 300, 1000)
		const links = shape('links-von-a1', -300 - NOTE, 1000)
		expect(rechts.box.x - (links.box.x + NOTE)).toBeGreaterThan(FREE_GAP)
		const pages = freePages([rechts, links], FRAMES, 'tag01')
		expect(pages.map((p) => [p.ids, p.frame.id, p.nummer, p.anzahl, p.key])).toEqual([
			[['links-von-a1'], 'a1', 1, 2, 'frei-tag01-1'],
			[['rechts-von-a2'], 'a2', 2, 2, 'frei-tag01-2'],
		])
	})

	it('eine lange Reihe wird auf mehrere Seiten verteilt, nie unter FREE_MIN_SCALE, jede Shape genau einmal', () => {
		const row = Array.from({ length: 40 }, (_, i) => shape(`r${i}`, i * 300, -600))
		const pages = freePages(row, FRAMES, 'tag01')
		expect(pages.length).toBeGreaterThan(1)
		const ids = pages.flatMap((p) => p.ids)
		expect(ids.sort()).toEqual(row.map((s) => s.id).sort())
		for (const page of pages) {
			expect(page.scale).toBeGreaterThanOrEqual(FREE_MIN_SCALE)
			expect(page.scale).toBeLessThanOrEqual(FREE_MAX_SCALE)
			for (const id of page.ids) {
				const box = row.find((s) => s.id === id)!.box
				expect(inside(page.view, box)).toBe(true)
			}
		}
	})

	it('eine einzelne Riesen-Shape bekommt eine eigene, kleiner skalierte Seite; die Nachbarn bleiben lesbar', () => {
		const riese = shape('riese', -9000, -1400, 20000, 300) // Mitte über a1
		const pages = freePages([riese, shape('klein', 1000, -1000)], FRAMES, 'tag01')
		expect(pages.map((p) => p.ids)).toEqual([['riese'], ['klein']])
		expect(pages[0].scale).toBeLessThan(FREE_MIN_SCALE)
		expect(inside(pages[0].view, riese.box)).toBe(true)
		expect(pages[1].scale).toBe(FREE_MAX_SCALE)
	})

	it('Ausschnitt lässt FREE_MARGIN Rand um die Shapes', () => {
		const [page] = freePages([shape('n', 1000, -800, 5000, 400)], FRAMES, 'tag01')
		expect(page.view.x).toBeLessThanOrEqual(page.area.x - FREE_MARGIN + 1e-6)
		expect(page.view.x + page.view.w).toBeGreaterThanOrEqual(
			page.area.x + page.area.w + FREE_MARGIN - 1e-6,
		)
		expect(page.scale).toBeLessThan(FREE_MAX_SCALE)
	})
})
