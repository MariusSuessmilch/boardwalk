import { describe, expect, it } from 'vitest'
import {
	MAX_ZOOM,
	MIN_ZOOM,
	getViewportPageBounds,
	pageToScreen,
	pan,
	screenToPage,
	zoomAt,
	zoomToBounds,
} from './camera'
import { close } from './test-helpers'

const viewport = { w: 1000, h: 800 }

describe('camera', () => {
	it('rechnet Bildschirm → Seite → Bildschirm verlustfrei um', () => {
		const camera = { x: -340, y: 1250, z: 0.37 }
		for (const p of [
			{ x: 0, y: 0 },
			{ x: 512.5, y: 77 },
			{ x: 1000, y: 800 },
		]) {
			expect(close(pageToScreen(camera, screenToPage(camera, p)), p)).toBe(true)
		}
		expect(screenToPage(camera, { x: 0, y: 0 })).toEqual({ x: -340, y: 1250 })
		expect(close(pageToScreen(camera, { x: -340 + 100, y: 1250 }), { x: 37, y: 0 })).toBe(true)
	})

	it('zoomAt hält den Punkt unter dem Zeiger fest', () => {
		const camera = { x: 200, y: -50, z: 1.5 }
		const screen = { x: 640, y: 210 }
		const before = screenToPage(camera, screen)
		const zoomed = zoomAt(camera, screen, 1.8)
		expect(zoomed.z).toBeCloseTo(2.7)
		expect(close(screenToPage(zoomed, screen), before)).toBe(true)
	})

	it('begrenzt den Zoom auf 0,1–8 und hält den Punkt auch dann fest', () => {
		const screen = { x: 100, y: 100 }
		const camera = { x: 0, y: 0, z: 1 }
		const max = zoomAt(camera, screen, 100)
		expect(max.z).toBe(MAX_ZOOM)
		expect(close(screenToPage(max, screen), screenToPage(camera, screen))).toBe(true)
		expect(zoomAt(camera, screen, 0.001).z).toBe(MIN_ZOOM)
	})

	it('zoomToBounds passt die Box mit Rand ein und zentriert sie', () => {
		const box = { x: 1000, y: 2000, w: 1200, h: 900 }
		const camera = zoomToBounds(box, viewport, 50)
		expect(camera.z).toBeCloseTo(0.75)
		const bounds = getViewportPageBounds(camera, viewport)
		expect(bounds.x + bounds.w / 2).toBeCloseTo(1600)
		expect(bounds.y + bounds.h / 2).toBeCloseTo(2450)
		expect(pageToScreen(camera, { x: 1000, y: 2000 }).x).toBeCloseTo(50)
	})

	it('zoomToBounds mit ungleichen Rändern: Box mittig in der Fläche innerhalb der Ränder', () => {
		const box = { x: 1000, y: 2000, w: 1200, h: 900 }
		const insets = { top: 100, right: 300, bottom: 60, left: 100 }
		const camera = zoomToBounds(box, viewport, insets)
		const topLeft = pageToScreen(camera, { x: box.x, y: box.y })
		const bottomRight = pageToScreen(camera, { x: box.x + box.w, y: box.y + box.h })
		// Breite begrenzt: 600 px Fläche (100 … 700) für 1200 Einheiten; senkrecht mittig zwischen 100 und 740
		expect(camera.z).toBeCloseTo(0.5)
		expect(topLeft.x).toBeCloseTo(100)
		expect(bottomRight.x).toBeCloseTo(700)
		expect((topLeft.y + bottomRight.y) / 2).toBeCloseTo(420)
	})

	it('zoomToBounds begrenzt den Zoom', () => {
		expect(zoomToBounds({ x: 0, y: 0, w: 10, h: 10 }, viewport).z).toBe(MAX_ZOOM)
		expect(zoomToBounds({ x: 0, y: 0, w: 1e6, h: 1e6 }, viewport).z).toBe(MIN_ZOOM)
	})

	it('zeigt ein ganzes Board in Miro-Koordinaten (ca. 155k × 145k) ohne Begrenzung', () => {
		const board = { x: 60000, y: 59000, w: 155000, h: 145000 }
		const camera = zoomToBounds(board, { w: 1440, h: 900 })
		expect(camera.z).toBeGreaterThan(MIN_ZOOM)
		expect(camera.z).toBeCloseTo(900 / 145000)
	})

	it('liefert den sichtbaren Seitenausschnitt', () => {
		expect(getViewportPageBounds({ x: 10, y: 20, z: 2 }, viewport)).toEqual({
			x: 10,
			y: 20,
			w: 500,
			h: 400,
		})
	})

	it('pan verschiebt den Inhalt mit dem Zeiger', () => {
		const camera = { x: 100, y: 100, z: 2 }
		const grabbed = screenToPage(camera, { x: 300, y: 300 })
		const moved = pan(camera, { x: 40, y: -20 })
		expect(close(screenToPage(moved, { x: 340, y: 280 }), grabbed)).toBe(true)
		expect(moved.z).toBe(2)
	})
})
