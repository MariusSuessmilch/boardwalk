import { describe, expect, it } from 'vitest'
import { MAX_ZOOM, screenToPage } from '../core'
import { applyPinch, applyWheel, interpolateCamera, type WheelLike } from './input'

const viewport = { w: 1000, h: 800 }
const camera = { x: 100, y: 200, z: 0.5 }
const wheel = (e: Partial<WheelLike>): WheelLike => ({
	deltaX: 0,
	deltaY: 0,
	deltaMode: 0,
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
	...e,
})

describe('applyWheel', () => {
	it('vertikales Rad zoomt am Zeiger (Punkt bleibt stehen)', () => {
		const point = { x: 300, y: 250 }
		const before = screenToPage(camera, point)
		const zoomedIn = applyWheel(camera, wheel({ deltaY: -100 }), point, viewport)
		expect(zoomedIn.z).toBeGreaterThan(camera.z)
		const after = screenToPage(zoomedIn, point)
		expect(after.x).toBeCloseTo(before.x)
		expect(after.y).toBeCloseTo(before.y)
		expect(applyWheel(camera, wheel({ deltaY: 100 }), point, viewport).z).toBeLessThan(camera.z)
	})

	it('horizontales Scrollen und Shift+Rad verschieben, ohne zu zoomen', () => {
		const right = applyWheel(camera, wheel({ deltaX: 50 }), { x: 0, y: 0 }, viewport)
		expect(right).toEqual({ x: 100 + 50 / 0.5, y: 200, z: 0.5 })
		const shift = applyWheel(
			camera,
			wheel({ deltaY: 50, shiftKey: true }),
			{ x: 0, y: 0 },
			viewport,
		)
		expect(shift).toEqual(right)
	})

	it('Pinch (Strg+Rad) zoomt feiner als das Mausrad, Zeilen-Modus wird umgerechnet', () => {
		const point = { x: 500, y: 400 }
		const pinch = applyWheel(camera, wheel({ deltaY: -10, ctrlKey: true }), point, viewport)
		expect(pinch.z).toBeCloseTo(0.5 * Math.exp(0.1))
		const lines = applyWheel(camera, wheel({ deltaY: -3, deltaMode: 1 }), point, viewport)
		const pixels = applyWheel(camera, wheel({ deltaY: -48 }), point, viewport)
		expect(lines.z).toBeCloseTo(pixels.z)
	})

	it('respektiert die Zoom-Grenzen der Kamera', () => {
		const near = { x: 0, y: 0, z: MAX_ZOOM }
		expect(applyWheel(near, wheel({ deltaY: -1000 }), { x: 0, y: 0 }, viewport).z).toBe(MAX_ZOOM)
	})
})

describe('applyPinch', () => {
	it('zoomt um die Fingermitte und verschiebt mit ihr', () => {
		const from: [{ x: number; y: number }, { x: number; y: number }] = [
			{ x: 400, y: 400 },
			{ x: 600, y: 400 },
		]
		const to: typeof from = [
			{ x: 300, y: 450 },
			{ x: 700, y: 450 },
		]
		const before = screenToPage(camera, { x: 500, y: 400 })
		const next = applyPinch(camera, from, to)
		expect(next.z).toBeCloseTo(1)
		const after = screenToPage(next, { x: 500, y: 450 })
		expect(after.x).toBeCloseTo(before.x)
		expect(after.y).toBeCloseTo(before.y)
	})
})

describe('interpolateCamera', () => {
	const to = { x: 5000, y: -300, z: 2 }

	it('beginnt und endet exakt', () => {
		const start = interpolateCamera(camera, to, 0, viewport)
		expect(start.x).toBeCloseTo(camera.x)
		expect(start.y).toBeCloseTo(camera.y)
		expect(start.z).toBeCloseTo(camera.z)
		expect(interpolateCamera(camera, to, 1, viewport)).toEqual(to)
		expect(interpolateCamera(camera, to, 1.5, viewport)).toEqual(to)
	})

	it('zoomt logarithmisch: Halbzeit ist das geometrische Mittel', () => {
		const mid = interpolateCamera(camera, to, 0.5, viewport)
		expect(mid.z).toBeCloseTo(Math.sqrt(camera.z * to.z))
	})
})
