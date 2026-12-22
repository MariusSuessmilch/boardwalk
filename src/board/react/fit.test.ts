import { describe, expect, it } from 'vitest'
import { getViewportPageBounds, pageToScreen, zoomToBounds, type Camera } from '../core'
import { followCamera } from '../sync/follow'
import { FIT_INSETS, FIT_INSETS_TOUCH, fitInsets } from './fit'

const slide = { x: 67300, y: 66300, w: 3200, h: 2400 }

/** Bildschirm-Rechteck der Folie bei dieser Kamera. */
function onScreen(camera: Camera) {
	const tl = pageToScreen(camera, { x: slide.x, y: slide.y })
	const br = pageToScreen(camera, { x: slide.x + slide.w, y: slide.y + slide.h })
	return { l: tl.x, t: tl.y, r: br.x, b: br.y }
}

/** Kamera der eingepassten Folie. */
function fitted(viewport: { w: number; h: number }, coarse: boolean, leitfaden: boolean) {
	return zoomToBounds(slide, viewport, fitInsets(viewport, { coarse, leitfaden }))
}

const placed = (viewport: { w: number; h: number }, coarse: boolean, leitfaden: boolean) =>
	onScreen(fitted(viewport, coarse, leitfaden))

describe('fitInsets', () => {
	it('Maus: oben Platz für Panels und Titel, unten für Navigation, seitlich für die Werkzeugleiste', () => {
		expect(fitInsets({ w: 1440, h: 900 }, { coarse: false, leitfaden: false })).toEqual({
			top: 104,
			right: 96,
			bottom: 84,
			left: 96,
		})
	})

	it('Touch: Panels 52 px hoch, oben und unten je 8 px mehr', () => {
		expect(fitInsets({ w: 1180, h: 820 }, { coarse: true, leitfaden: false })).toEqual(
			FIT_INSETS_TOUCH,
		)
	})

	it('offener Leitfaden: rechts seine Breite plus Rand und Luft (360 px, bis 1320 px Fenster 330 px)', () => {
		expect(fitInsets({ w: 1440, h: 900 }, { coarse: false, leitfaden: true }).right).toBe(
			16 + 360 + 32,
		)
		expect(fitInsets({ w: 1280, h: 800 }, { coarse: false, leitfaden: true }).right).toBe(
			16 + 330 + 32,
		)
	})

	it('Leitfaden in schmalen Fenstern nicht freihalten, wenn die Folie unter die halbe Breite fiele', () => {
		expect(fitInsets({ w: 768, h: 1024 }, { coarse: true, leitfaden: true })).toEqual(
			FIT_INSETS_TOUCH,
		)
	})

	it('Smartphone hochkant: die ganze Breite für die Folie, unten auch die Reihe der Werkzeuge frei', () => {
		expect(fitInsets({ w: 390, h: 844 }, { coarse: true, leitfaden: false })).toMatchObject({
			left: 16,
			right: 16,
			bottom: 92 + 52 + 8,
		})
	})

	it('Smartphone quer: die Folie nutzt die Höhe zwischen Kopf und Navigation', () => {
		expect(fitInsets({ w: 844, h: 390 }, { coarse: true, leitfaden: false })).toEqual({
			top: 76,
			bottom: 76,
			left: 124,
			right: 124,
		})
	})

	it('niedriges Laptop-Fenster: seitlich Platz für zwei Spalten Werkzeuge', () => {
		expect(fitInsets({ w: 960, h: 540 }, { coarse: false, leitfaden: false })).toEqual({
			...FIT_INSETS,
			left: 124,
			right: 124,
		})
	})

	it('eingepasste Folie liegt frei von Kopf-Panels (unten 60 px), Navigation (oben 840 px) und Leitfaden', () => {
		const r = placed({ w: 1440, h: 900 }, false, false)
		expect(r.t).toBeGreaterThanOrEqual(FIT_INSETS.top - 0.5)
		expect(r.t - 22).toBeGreaterThan(60) // Platz für eine Titelzeile über der Folie
		expect(r.b).toBeLessThanOrEqual(900 - FIT_INSETS.bottom + 0.5)
		expect((r.l + r.r) / 2).toBeCloseTo(720)
		const mitLeitfaden = placed({ w: 1440, h: 900 }, false, true)
		expect(mitLeitfaden.r).toBeLessThanOrEqual(1440 - 16 - 360 - 32 + 0.5)
		expect(mitLeitfaden.l).toBeGreaterThanOrEqual(96 - 0.5)
	})

	it('Folgen: Teilnehmer übernehmen den ganzen Ausschnitt; die Folie steht gleich groß gleich, sonst maßstäblich frei', () => {
		const trainer = { w: 1440, h: 900 }
		// Präsentierende: Leitfaden wird beim Präsentieren nicht freigehalten (BoardPage), Folie mittig
		const shared = getViewportPageBounds(fitted(trainer, false, false), trainer)
		const gleich = onScreen(followCamera(shared, trainer))
		expect(gleich.t).toBeCloseTo(placed(trainer, false, false).t)
		expect(gleich.l).toBeCloseTo(placed(trainer, false, false).l)
		// Notebook (Maus, Panels bis 60 px) und iPad (Touch, Panels bis 68 px): Titelzeile frei, unten frei
		for (const [viewport, panelBottom, navTop] of [
			[{ w: 1280, h: 800 }, 60, 800 - 60],
			[{ w: 1180, h: 820 }, 68, 820 - 68],
		] as const) {
			const r = onScreen(followCamera(shared, viewport))
			expect(r.t - 22).toBeGreaterThan(panelBottom)
			expect(r.b).toBeLessThan(navTop)
		}
	})
})
