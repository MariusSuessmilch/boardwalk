import { boxContains, boxesIntersect, getViewportPageBounds } from '../core'
import type { Box, Camera, Size } from '../core'
import {
	CULL_MARGIN,
	HTML_KEEP_MARGIN,
	LOD_HTML_DOWN,
	LOD_HTML_UP,
	LOD_HTML_WINDOW_SHARE,
	THUMB_SMALL_PX,
} from './constants'

/** Detailstufe einer Folie: kleines (unter THUMB_SMALL_PX) oder großes Vorschaubild oder HTML im Shadow DOM. */
export type Lod = 'thumb-s' | 'thumb' | 'html'

export interface ViewFrame {
	id: string
	/** Rahmen des Frames (Seite). */
	box: Box
	/** Alles, was zum Frame gehört (Pillen, Karten, Elemente außerhalb); fürs Culling. */
	extent: Box
}

export interface ViewState {
	/** IDs der zu rendernden Frames in Eingabereihenfolge. */
	ids: string[]
	lod: Record<string, Lod>
}

export const EMPTY_VIEW: ViewState = { ids: [], lod: {} }

/**
 * Hysterese: hoch auf HTML erst bei `LOD_HTML_UP` und nur im Bild; zurück aufs Vorschaubild erst unter
 * `LOD_HTML_DOWN` oder wenn der Frame auch den Halte-Rand verlassen hat. Unter `THUMB_SMALL_PX` das kleine
 * Vorschaubild. `factor` senkt beide Schwellen in einem schmalen Fenster (`LOD_HTML_WINDOW_SHARE`).
 */
export function nextLod(
	prev: Lod,
	screenWidth: number,
	inView: boolean,
	inKeep: boolean,
	factor = 1,
): Lod {
	const html =
		prev === 'html'
			? screenWidth >= LOD_HTML_DOWN * factor && inKeep
			: screenWidth >= LOD_HTML_UP * factor && inView
	if (html) return 'html'
	return screenWidth < THUMB_SMALL_PX ? 'thumb-s' : 'thumb'
}

/**
 * Keep-alive-Liste (LRU, zuletzt benutzt am Ende): `current` kommt ans Ende, die übrigen bleiben in ihrer
 * Reihenfolge. Über `max` fallen die am längsten unbenutzten; `current` fällt nie heraus.
 */
export function keepAlive(
	prev: readonly string[],
	current: readonly string[],
	max: number,
): string[] {
	const now = new Set(current)
	const rest = prev.filter((id) => !now.has(id))
	const room = Math.max(0, max - current.length)
	return [...rest.slice(Math.max(0, rest.length - room)), ...current]
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((id, i) => id === b[i])
}

export function expandBox(box: Box, fraction: number): Box {
	const dx = box.w * fraction
	const dy = box.h * fraction
	return { x: box.x - dx, y: box.y - dy, w: box.w + 2 * dx, h: box.h + 2 * dy }
}

/** Welche Frames gerendert werden und in welcher Detailstufe. `prev` liefert die Hysterese. */
export function computeView(
	frames: readonly ViewFrame[],
	camera: Camera,
	viewport: Size,
	prev: ViewState['lod'],
): ViewState {
	const view = getViewportPageBounds(camera, viewport)
	const cull = expandBox(view, CULL_MARGIN)
	const keep = expandBox(view, HTML_KEEP_MARGIN)
	const factor = Math.min(1, (viewport.w * LOD_HTML_WINDOW_SHARE) / LOD_HTML_UP)
	const ids: string[] = []
	const lod: Record<string, Lod> = {}
	for (const f of frames) {
		if (!boxesIntersect(f.extent, cull)) continue
		ids.push(f.id)
		const inView = boxesIntersect(f.box, view)
		const inKeep = inView || boxesIntersect(f.box, keep)
		lod[f.id] = nextLod(prev[f.id] ?? 'thumb', f.box.w * camera.z, inView, inKeep, factor)
	}
	return { ids, lod }
}

export function sameView(a: ViewState, b: ViewState): boolean {
	if (a.ids.length !== b.ids.length) return false
	for (let i = 0; i < a.ids.length; i++) {
		const id = a.ids[i]
		if (id !== b.ids[i] || a.lod[id] !== b.lod[id]) return false
	}
	return true
}

/**
 * Zoom in Stufen von 2^(1/4) (rund 19 %). Die Detailstufen der Shapes richten sich danach, damit die Shape-Ebene
 * beim Zoomen nur an diesen Stufen neu rendert, nicht bei jeder Auswertung.
 */
export function zoomStep(z: number): number {
	return 2 ** (Math.round(Math.log2(z) * 4) / 4)
}

/**
 * Bereich (Seite), in dem freie Shapes gerendert werden: Bild plus `CULL_MARGIN` je Seite. Er bleibt stehen,
 * solange das Bild darin liegt und nicht viel kleiner geworden ist (Hysterese), damit Verschieben und Zoomen
 * nicht bei jedem Bild neu rendern.
 */
export function nextShapeArea(prev: Box | null, camera: Camera, viewport: Size): Box {
	const view = getViewportPageBounds(camera, viewport)
	const fresh = expandBox(view, CULL_MARGIN)
	if (prev && boxContains(prev, view) && prev.w <= fresh.w * 2) return prev
	return fresh
}
