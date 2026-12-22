import { describe, expect, it } from 'vitest'
import { pageToScreen, zoomToBounds } from '../core'
import type { Box, Size } from '../core'
import type { ContentDoc, ContentFrame, ContentVideo } from '../content/types'
import { fitInsets } from './fit'
import { layoutFrame, navigationBox } from './layout'

/** Sprung auf eine Folie: Karten unter (Kopiertexte) und über ihr (Videos) kommen ganz ins Bild, frei von den Leisten. */

const doc = (n: number): ContentDoc => ({
	titel: `Stufe ${n}`,
	url: `/docs/s-${n}.txt`,
	herkunft: 'quelle',
	format: 'text',
})

const VIDEO: ContentVideo = {
	baustein: '02-marktpositionierung',
	titel: 'Marktpositionierung: Kette',
	laenge: 200,
	video: '/v.mp4',
	poster: '/v.webp',
	untertitel: '/v.vtt',
	breite: 1920,
	hoehe: 1080,
	folien: [],
}

function frame(extra: Partial<ContentFrame> = {}): ContentFrame {
	return {
		id: 'frame:x',
		miroFrameId: 'x',
		folie: 'tag01/15-prompt',
		slug: 'tag01-15-prompt',
		gruppe: 'tag01',
		titel: 'Ein Prompt in drei Stufen',
		x: 49000,
		y: 0,
		w: 3200,
		h: 2400,
		slide: { html: '/s.html', thumb: '/t.webp', width: 1200, height: 900 },
		links: [],
		kopiertexte: [],
		elemente: [],
		...extra,
	}
}

/** Bildschirm-Rechteck einer Seiten-Box bei dieser Kamera. */
function aufDemSchirm(box: Box, camera: { x: number; y: number; z: number }) {
	const a = pageToScreen(camera, { x: box.x, y: box.y })
	const b = pageToScreen(camera, { x: box.x + box.w, y: box.y + box.h })
	return { links: a.x, oben: a.y, rechts: b.x, unten: b.y }
}

/** Leisten des Boards (chrome.css): unten mittig die Navigation, links die Werkzeugleiste (16 + 44 px). */
function leisten(viewport: Size) {
	return {
		navigationOben: viewport.h - 16 - 44,
		werkzeugeRechts: 16 + 44,
	}
}

describe('navigationBox', () => {
	it('ohne Karten genau der Frame (Einpassen wie bisher)', () => {
		const f = frame({
			links: [{ url: 'https://x', label: 'x', lage: 'unter', herkunft: 'quelle' }],
		})
		expect(navigationBox(layoutFrame(f))).toEqual({ x: 49000, y: 0, w: 3200, h: 2400 })
	})

	it('mit Kopiertext-Karten: bis zur Unterkante der Karten', () => {
		const layout = layoutFrame(frame({ kopiertexte: [doc(1), doc(2), doc(3)] }))
		const unten = Math.max(...layout.docs.map((d) => d.box.y + d.box.h))
		expect(navigationBox(layout)).toEqual({ x: 49000, y: 0, w: 3200, h: unten })
	})

	it('Datei-Karten (Herunterladen) zählen wie Kopiertext-Karten, in der Reihe neben ihnen', () => {
		const datei: ContentDoc = {
			titel: 'Kundenliste',
			url: '/docs/s-2.csv',
			herkunft: 'quelle',
			art: 'datei',
			dateiname: 'kunden.csv',
			bytes: 900,
		}
		const nurDatei = layoutFrame(frame({ kopiertexte: [datei] }))
		expect(nurDatei.docs.map((d) => d.doc)).toEqual([datei])
		const unten = nurDatei.docs[0].box.y + nurDatei.docs[0].box.h
		expect(navigationBox(nurDatei)).toEqual({ x: 49000, y: 0, w: 3200, h: unten })
		const gemischt = layoutFrame(frame({ kopiertexte: [doc(1), datei, doc(3), doc(4)] }))
		expect(gemischt.docs.map((d) => d.doc.titel)).toEqual([
			'Stufe 1',
			'Kundenliste',
			'Stufe 3',
			'Stufe 4',
		])
		const rechts = Math.max(...gemischt.docs.map((d) => d.box.x + d.box.w))
		const unterkante = gemischt.docs[0].box.y + gemischt.docs[0].box.h
		expect(navigationBox(gemischt)).toEqual({ x: 49000, y: 0, w: rechts, h: unterkante })
	})

	it('Kopiertexte mit Box auf der Folie (Kopier-Symbol) haben keine Karte und zählen nicht', () => {
		const layout = layoutFrame(frame({ kopiertexte: [{ ...doc(1), anker: 1 }] }))
		expect(navigationBox(layout)).toEqual({ x: 49000, y: 0, w: 3200, h: 2400 })
	})

	it('die Video-Karte über der Folie zählt nicht: Die Folie bliebe sonst nach dem Sprung zu klein', () => {
		const layout = layoutFrame(frame({ videos: [VIDEO] }))
		expect(layout.videos).toHaveLength(1)
		expect(navigationBox(layout)).toEqual({ x: 49000, y: 0, w: 3200, h: 2400 })
	})
})

describe('Einpassen auf das Sprungziel', () => {
	it.each([[{ w: 1440, h: 900 }], [{ w: 1280, h: 720 }]])(
		'bei %o stehen Folie und Karten ganz im Bild und frei von Navigation und Werkzeugleiste',
		(viewport) => {
			for (const extra of [
				{ kopiertexte: [doc(1), doc(2), doc(3)] },
				{ videos: [VIDEO], kopiertexte: [doc(1)] },
			]) {
				const layout = layoutFrame(frame(extra))
				const camera = zoomToBounds(
					navigationBox(layout),
					viewport,
					fitInsets(viewport, { coarse: false, leitfaden: false }),
				)
				const { navigationOben, werkzeugeRechts } = leisten(viewport)
				const karten = layout.docs.map((d) => d.box)
				for (const box of [{ x: 0, y: 0, w: layout.frame.w, h: layout.frame.h }, ...karten]) {
					const s = aufDemSchirm(
						{ ...box, x: box.x + layout.frame.x, y: box.y + layout.frame.y },
						camera,
					)
					expect(s.oben).toBeGreaterThanOrEqual(0)
					expect(s.unten).toBeLessThanOrEqual(navigationOben)
					expect(s.links).toBeGreaterThan(werkzeugeRechts)
					expect(s.rechts).toBeLessThanOrEqual(viewport.w)
				}
			}
		},
	)

	it('vorher (nur der Frame) schnitt die Kopiertext-Karten bei 1440 × 900 unten ab', () => {
		const viewport = { w: 1440, h: 900 }
		const layout = layoutFrame(frame({ kopiertexte: [doc(1)] }))
		const f = layout.frame
		const camera = zoomToBounds(
			{ x: f.x, y: f.y, w: f.w, h: f.h },
			viewport,
			fitInsets(viewport, { coarse: false, leitfaden: false }),
		)
		const karte = layout.docs[0].box
		const s = aufDemSchirm({ ...karte, x: karte.x + f.x, y: karte.y + f.y }, camera)
		expect(s.unten).toBeGreaterThan(viewport.h)
	})
})
