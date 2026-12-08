import type { Box, Camera, Size, Vec } from './types'

// Konvention: Bildschirmpunkte relativ zur linken oberen Ecke des Board-Elements (CSS-px).
// Kamera { x, y } ist der Seitenpunkt in dieser Ecke, z der Zoom (1 = 100 %).

export const MIN_ZOOM = 0.005
export const MAX_ZOOM = 8

export function clampZoom(z: number): number {
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
}

export function screenToPage(camera: Camera, point: Vec): Vec {
	return { x: point.x / camera.z + camera.x, y: point.y / camera.z + camera.y }
}

export function pageToScreen(camera: Camera, point: Vec): Vec {
	return { x: (point.x - camera.x) * camera.z, y: (point.y - camera.y) * camera.z }
}

/** Zoomt um `factor`; der Seitenpunkt unter `screenPoint` bleibt an derselben Stelle. */
export function zoomAt(camera: Camera, screenPoint: Vec, factor: number): Camera {
	const fixed = screenToPage(camera, screenPoint)
	const z = clampZoom(camera.z * factor)
	return { x: fixed.x - screenPoint.x / z, y: fixed.y - screenPoint.y / z, z }
}

/** Rand je Seite in Bildschirm-px. */
export interface Insets {
	top: number
	right: number
	bottom: number
	left: number
}

/**
 * Kamera, die `box` mit `padding` (Bildschirm-px) Rand einpasst: eine Zahl gilt rundum, `Insets` je Seite. Die Box
 * steht mittig in der Fläche innerhalb der Ränder.
 */
export function zoomToBounds(box: Box, viewport: Size, padding: number | Insets = 0): Camera {
	const p =
		typeof padding === 'number'
			? { top: padding, right: padding, bottom: padding, left: padding }
			: padding
	const inner = {
		w: Math.max(1, viewport.w - p.left - p.right),
		h: Math.max(1, viewport.h - p.top - p.bottom),
	}
	const z = clampZoom(Math.min(inner.w / box.w, inner.h / box.h))
	return {
		x: box.x + box.w / 2 - (p.left + inner.w / 2) / z,
		y: box.y + box.h / 2 - (p.top + inner.h / 2) / z,
		z,
	}
}

export function getViewportPageBounds(camera: Camera, viewport: Size): Box {
	return { x: camera.x, y: camera.y, w: viewport.w / camera.z, h: viewport.h / camera.z }
}

/** Verschiebt um `delta` Bildschirm-px; der Inhalt folgt dem Zeiger. */
export function pan(camera: Camera, delta: Vec): Camera {
	return { x: camera.x - delta.x / camera.z, y: camera.y - delta.y / camera.z, z: camera.z }
}
