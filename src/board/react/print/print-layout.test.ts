import { describe, expect, it } from 'vitest'
import type { ContentFrame } from '../../content/types'
import { pageRules, parsePrintPath, printAddress, printPages } from './print-layout'

describe('printAddress', () => {
	it('leads to the row of a board, with its frozen slides and the print dialog', () => {
		const url = new URL(
			printAddress('k-1', 'tour', 'demo', 'demo@0123456789ab'),
			'http://board.example',
		)
		expect(parsePrintPath(url.pathname)).toEqual({ roomId: 'k-1', gruppe: 'tour' })
		expect(Object.fromEntries(url.searchParams)).toEqual({
			modul: 'demo',
			stand: 'demo@0123456789ab',
			drucken: '1',
		})
		expect(printAddress('vorlage', 'tour', 'demo', null)).not.toContain('stand')
	})
})

function frame(id: string, w: number, h: number, slideW: number, slideH: number): ContentFrame {
	return {
		id,
		miroFrameId: id,
		folie: `tag01/${id}`,
		slug: `tag01-${id}`,
		gruppe: 'tag01',
		titel: id,
		x: 0,
		y: 0,
		w,
		h,
		slide: { html: '', thumb: '', width: slideW, height: slideH },
		links: [],
		kopiertexte: [],
		elemente: [],
	}
}

describe('parsePrintPath', () => {
	it('liest Raum und Gruppe', () => {
		expect(parsePrintPath('/neu/druck/001/tag01')).toEqual({ roomId: '001', gruppe: 'tag01' })
		expect(parsePrintPath('/neu/druck/E2E-1_x/cowork/')).toEqual({
			roomId: 'E2E-1_x',
			gruppe: 'cowork',
		})
	})

	it.each([
		'/neu',
		'/neu/druck/001',
		'/neu/druck/001/tag01/x',
		'/neu/druck/../tag01',
		'/neu/druck/a.b/tag01',
	])('weist %j ab', (path) => {
		expect(parsePrintPath(path)).toBeNull()
	})
})

describe('printPages / pageRules', () => {
	it('Seite in Folienbreite, Höhe im Seitenverhältnis des Frames, eine @page-Regel je Größe', () => {
		const pages = printPages([
			frame('a', 3200, 2400, 1200, 900),
			frame('b', 3200, 2401, 1200, 900),
			frame('c', 20534, 5200, 7700, 1950),
			frame('d', 3200, 2400, 1200, 900),
		])
		expect(pages.map((p) => [p.width, p.height, p.pageName])).toEqual([
			[1200, 900, 'druck-1200x900'],
			[1200, 900, 'druck-1200x900'],
			[7700, 1950, 'druck-7700x1950'],
			[1200, 900, 'druck-1200x900'],
		])
		expect(pages[0].scale).toBeCloseTo(0.375)
		const css = pageRules(pages)
		expect(css).toContain('@page { margin: 0; }')
		expect(css).toContain('@page druck-1200x900 { size: 1200px 900px; margin: 0; }')
		expect(css).toContain('@page druck-7700x1950 { size: 7700px 1950px; margin: 0; }')
		expect(css.match(/@page druck-/g)).toHaveLength(2)
	})
})
