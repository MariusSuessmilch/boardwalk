import { getParentOrigin, getShapePagePosition, pageToScreen, unionBoxes } from '../../core'
import type { AnyShape, Box, ShapePatch, Vec } from '../../core'
import { getShapeDef } from '../shapes/defs'
import type { BoardEditor } from './BoardEditor'
import type { ResizeHandle } from './types'

export const HANDLES: readonly ResizeHandle[] = [
	'top_left',
	'top',
	'top_right',
	'right',
	'bottom_right',
	'bottom',
	'bottom_left',
	'left',
]

/** Trefferradius der Eck-Griffe bzw. Abstand zur Kante (Bildschirm-px). */
const CORNER_HIT_PX = 8
const EDGE_HIT_PX = 5
/** Kleinste Kantenlänge der Auswahl beim Skalieren (Bildschirm-px). */
const MIN_SIZE_PX = 12

/** Richtung je Achse: -1 links/oben, 1 rechts/unten, 0 unbeteiligt. */
export function handleAxes(handle: ResizeHandle): { hx: -1 | 0 | 1; hy: -1 | 0 | 1 } {
	const hx = handle.includes('left') ? -1 : handle.includes('right') ? 1 : 0
	const hy = handle.startsWith('top') ? -1 : handle.startsWith('bottom') ? 1 : 0
	return { hx, hy }
}

export function handlePoint(bounds: Box, handle: ResizeHandle): Vec {
	const { hx, hy } = handleAxes(handle)
	return { x: bounds.x + ((hx + 1) / 2) * bounds.w, y: bounds.y + ((hy + 1) / 2) * bounds.h }
}

export function isCorner(handle: ResizeHandle): boolean {
	const { hx, hy } = handleAxes(handle)
	return hx !== 0 && hy !== 0
}

export function handleCursor(handle: ResizeHandle): string {
	switch (handle) {
		case 'top_left':
		case 'bottom_right':
			return 'nwse-resize'
		case 'top_right':
		case 'bottom_left':
			return 'nesw-resize'
		case 'top':
		case 'bottom':
			return 'ns-resize'
		default:
			return 'ew-resize'
	}
}

function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const len = dx * dx + dy * dy
	const t = len === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
	return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Griff der Auswahl unter dem Bildschirmpunkt (Ecken vor Kanten). */
export function getHandleAt(editor: BoardEditor, screen: Vec): ResizeHandle | null {
	const bounds = editor.getSelectionBounds()
	if (!bounds) return null
	const camera = editor.camera.camera
	const at = (h: ResizeHandle) => pageToScreen(camera, handlePoint(bounds, h))
	for (const h of HANDLES) {
		if (!isCorner(h)) continue
		const p = at(h)
		if (Math.hypot(screen.x - p.x, screen.y - p.y) <= CORNER_HIT_PX) return h
	}
	const edges: [ResizeHandle, ResizeHandle, ResizeHandle][] = [
		['top', 'top_left', 'top_right'],
		['right', 'top_right', 'bottom_right'],
		['bottom', 'bottom_left', 'bottom_right'],
		['left', 'top_left', 'bottom_left'],
	]
	for (const [edge, a, b] of edges) {
		if (distanceToSegment(screen, at(a), at(b)) <= EDGE_HIT_PX) return edge
	}
	return null
}

interface Snapshot {
	shape: AnyShape
	page: Vec
}

/**
 * Skalieren der Auswahl über einen Griff; die gegenüberliegende Seite bleibt stehen. Enthält die Auswahl eine
 * proportionale Shape (Note) oder ist Shift gedrückt, skaliert alles gleichmäßig; an einer Kante bleibt die
 * andere Achse mittig. Kein Spiegeln: Über den Anker hinaus wird auf eine Mindestgröße begrenzt.
 */
export class Resize {
	private readonly editor: BoardEditor
	private readonly ids: readonly string[]
	private readonly handle: ResizeHandle
	private readonly origin: Vec
	private readonly bounds: Box
	private readonly snapshots: Snapshot[]
	private readonly aspectLocked: boolean

	constructor(editor: BoardEditor, ids: readonly string[], handle: ResizeHandle, origin: Vec) {
		this.editor = editor
		this.ids = ids
		this.handle = handle
		this.origin = origin
		const shapes = ids
			.map((id) => editor.store.get(id))
			.filter((s): s is AnyShape => s !== undefined && getShapeDef(s) !== undefined)
		this.snapshots = shapes.map((shape) => ({
			shape,
			page: getShapePagePosition(shape, editor.frames),
		}))
		this.bounds = unionBoxes(shapes.map((s) => editor.getPageBounds(s))) ?? {
			x: origin.x,
			y: origin.y,
			w: 1,
			h: 1,
		}
		this.aspectLocked = shapes.some((s) => getShapeDef(s)?.aspectLocked)
	}

	update(point: Vec, { shift }: { shift: boolean }) {
		const { bounds: b, editor } = this
		const { hx, hy } = handleAxes(this.handle)
		const dx = point.x - this.origin.x
		const dy = point.y - this.origin.y
		let left = b.x
		let right = b.x + b.w
		let top = b.y
		let bottom = b.y + b.h
		if (hx === -1) left += dx
		if (hx === 1) right += dx
		if (hy === -1) top += dy
		if (hy === 1) bottom += dy
		const min = MIN_SIZE_PX / editor.zoom
		let sx = hx === 0 ? 1 : Math.max(min, right - left) / (b.w || 1)
		let sy = hy === 0 ? 1 : Math.max(min, bottom - top) / (b.h || 1)
		if (this.aspectLocked || shift) {
			const s = hx === 0 ? sy : hy === 0 ? sx : Math.max(sx, sy)
			sx = s
			sy = s
		}
		// Anker: gegenüberliegende Seite, an einer Kante die Mitte der anderen Achse.
		const ax = hx === -1 ? b.x + b.w : hx === 1 ? b.x : b.x + b.w / 2
		const ay = hy === -1 ? b.y + b.h : hy === 1 ? b.y : b.y + b.h / 2
		this.apply((snap) => ({
			page: { x: ax + (snap.page.x - ax) * sx, y: ay + (snap.page.y - ay) * sy },
			patch: getShapeDef(snap.shape)!.resize(snap.shape, sx, sy),
		}))
	}

	/** Zurück zum Start (Escape); ein schon gedrosselt geschriebener Zwischenstand wird überschrieben. */
	cancel() {
		this.apply((snap) => ({
			page: snap.page,
			patch: getShapeDef(snap.shape)!.resize(snap.shape, 1, 1),
		}))
		this.editor.commitPreview()
	}

	end() {
		this.editor.commitPreview()
		this.editor.assignParents(this.ids)
	}

	/** Neuer Stand als Vorschau (lokal jedes Bild, im Store gedrosselt; Endstand bei `end`). */
	private apply(fn: (snap: Snapshot) => { page: Vec; patch: ShapePatch }) {
		const { store, frames } = this.editor
		const patches = new Map<string, ShapePatch>()
		for (const snap of this.snapshots) {
			const current = store.get(snap.shape.id)
			if (!current) continue
			const { page, patch } = fn(snap)
			const parent = getParentOrigin(current.parentId, frames)
			patches.set(snap.shape.id, { ...patch, x: page.x - parent.x, y: page.y - parent.y })
		}
		this.editor.setPreview(patches)
	}
}
