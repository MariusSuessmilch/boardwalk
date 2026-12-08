import { clampZoom, pan, zoomAt } from '../core'
import type { Camera, Size, Vec } from '../core'
import { PINCH_ZOOM_SPEED, WHEEL_ZOOM_SPEED } from './constants'

export interface WheelLike {
	deltaX: number
	deltaY: number
	deltaMode: number
	ctrlKey: boolean
	metaKey: boolean
	shiftKey: boolean
}

/**
 * Mausrad: vertikal zoomt am Zeiger, horizontal (deltaX oder Shift+Rad) verschiebt.
 * Strg/Cmd+Rad und Trackpad-Pinch (kommt als Strg+Rad) zoomen feiner.
 */
export function applyWheel(camera: Camera, e: WheelLike, point: Vec, viewport: Size): Camera {
	const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.h : 1
	const dx = e.deltaX * unit
	const dy = e.deltaY * unit
	if (e.ctrlKey || e.metaKey) return zoomAt(camera, point, Math.exp(-dy * PINCH_ZOOM_SPEED))
	if (e.shiftKey) return pan(camera, { x: -(dx || dy), y: 0 })
	let next = camera
	if (dx) next = pan(next, { x: -dx, y: 0 })
	if (dy) next = zoomAt(next, point, Math.exp(-dy * WHEEL_ZOOM_SPEED))
	return next
}

/** Zwei Finger: Zoom um die Mitte nach Abstandsverhältnis, Verschieben mit der Mitte. */
export function applyPinch(camera: Camera, from: [Vec, Vec], to: [Vec, Vec]): Camera {
	const mid = (p: [Vec, Vec]) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 })
	const dist = (p: [Vec, Vec]) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y)
	const a = mid(from)
	const b = mid(to)
	const d0 = dist(from)
	const factor = d0 > 0 ? dist(to) / d0 : 1
	return zoomAt(pan(camera, { x: b.x - a.x, y: b.y - a.y }), b, factor)
}

function ease(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/**
 * Kamera zwischen `from` und `to` bei Fortschritt t ∈ [0, 1]: Bildmitte linear, Zoom logarithmisch,
 * mit Ein- und Ausschwingen.
 */
export function interpolateCamera(from: Camera, to: Camera, t: number, viewport: Size): Camera {
	const k = ease(Math.min(1, Math.max(0, t)))
	if (k >= 1) return to
	const center = (c: Camera) => ({ x: c.x + viewport.w / 2 / c.z, y: c.y + viewport.h / 2 / c.z })
	const c0 = center(from)
	const c1 = center(to)
	const z = clampZoom(Math.exp(Math.log(from.z) + (Math.log(to.z) - Math.log(from.z)) * k))
	const cx = c0.x + (c1.x - c0.x) * k
	const cy = c0.y + (c1.y - c0.y) * k
	return { x: cx - viewport.w / 2 / z, y: cy - viewport.h / 2 / z, z }
}
