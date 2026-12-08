import { getArrowTerminals } from './arrows'
import { compareByIndex } from './ordering'
import {
	EMPTY_TEXT_WIDTH_EM,
	FONT_SIZES,
	LINE_HEIGHT,
	STROKE_WIDTHS,
	TEXT_MIN_WIDTH_EM,
} from './types'
import type { AnyShape, Box, FrameBox, RichText, Vec } from './types'

export interface GeometryContext {
	/** Content-Frames der Seite; das Array gilt als unveränderlich (Lookup wird gecacht). */
	frames: readonly FrameBox[]
	/** Quelle für gebundene Pfeil-Ziele, z. B. der `BoardStore` oder eine `Map`. */
	shapes: { get(id: string): AnyShape | undefined }
	/** Gemessene Texthöhen in Seiten-Einheiten; ohne Messung wird über die Zeilenzahl geschätzt. */
	textHeights?: { get(id: string): number | undefined }
}

const frameLookups = new WeakMap<readonly FrameBox[], Map<string, FrameBox>>()

export function getFrame(frames: readonly FrameBox[], id: string): FrameBox | undefined {
	let lookup = frameLookups.get(frames)
	if (!lookup) {
		lookup = new Map(frames.map((f) => [f.id, f]))
		frameLookups.set(frames, lookup)
	}
	return lookup.get(id)
}

/** Ursprung des Koordinatensystems einer Shape: Frame-Ecke oder Seitenursprung (auch bei unbekanntem Frame). */
export function getParentOrigin(parentId: string | null, frames: readonly FrameBox[]): Vec {
	const frame = parentId ? getFrame(frames, parentId) : undefined
	return frame ? { x: frame.x, y: frame.y } : { x: 0, y: 0 }
}

export function getShapePagePosition(shape: AnyShape, frames: readonly FrameBox[]): Vec {
	const origin = getParentOrigin(shape.parentId, frames)
	return { x: origin.x + shape.x, y: origin.y + shape.y }
}

export function getShapePageBounds(shape: AnyShape, ctx: GeometryContext): Box {
	if (shape.type === 'arrow') {
		const { start, end } = getArrowTerminals(shape, ctx)
		return boxFromPoints([start.x, start.y, end.x, end.y])
	}
	const pos = getShapePagePosition(shape, ctx.frames)
	if (shape.type === 'draw') {
		const local = boxFromPoints(shape.props.points)
		return { ...local, x: pos.x + local.x, y: pos.y + local.y }
	}
	const { w, h } = getSize(shape, ctx)
	return { x: pos.x, y: pos.y, w, h }
}

function getSize(shape: AnyShape, ctx: GeometryContext): { w: number; h: number } {
	switch (shape.type) {
		case 'note':
		case 'note-pad':
			return { w: shape.props.w * shape.props.scale, h: shape.props.h * shape.props.scale }
		case 'text': {
			const fontSize = FONT_SIZES[shape.props.size]
			const lineHeight = fontSize * LINE_HEIGHT
			const h = ctx.textHeights?.get(shape.id) ?? countLines(shape.props.richText) * lineHeight
			// Leer: mindestens eine Zeile hoch und so breit wie der Platzhalter, sonst wäre er nicht zu treffen.
			if (isRichTextEmpty(shape.props.richText)) {
				return {
					w: Math.max(shape.props.w, fontSize * EMPTY_TEXT_WIDTH_EM),
					h: Math.max(h, lineHeight),
				}
			}
			return { w: Math.max(shape.props.w, fontSize * TEXT_MIN_WIDTH_EM), h }
		}
		case 'geo':
		case 'image':
		case 'pdf-viewer':
		case 'embed':
		case 'file':
		case 'video':
			return { w: shape.props.w, h: shape.props.h }
		default:
			return { w: 0, h: 0 }
	}
}

function countLines(doc: RichText): number {
	let lines = 0
	for (const block of doc.content ?? []) {
		lines += 1 + (block.content ?? []).filter((n) => n.type === 'hardBreak').length
	}
	return Math.max(1, lines)
}

function hasText(node: RichText): boolean {
	if (typeof node.text === 'string' && node.text.trim() !== '') return true
	return (node.content ?? []).some(hasText)
}

/** Enthält das Dokument keinen sichtbaren Text (nur leere Absätze, Leerzeichen)? */
export function isRichTextEmpty(doc: RichText | undefined): boolean {
	return !doc || !hasText(doc)
}

type Hit = 'miss' | 'hit' | 'hollow'

/**
 * Trifft `point` (Seite) die Shape? Linien (Zeichnen, Pfeil) über den Abstand zur Linie,
 * Flächen über den Abstand zum Rand; `tolerance` in Seiten-Einheiten (z. B. 8 px / Zoom).
 * Mit `hollow: false` zählt das Innere ungefüllter Formen nicht (nur ihr Rand), z. B. für den Radierer.
 */
export function hitTestShape(
	shape: AnyShape,
	point: Vec,
	ctx: GeometryContext,
	tolerance: number,
	{ hollow = true }: { hollow?: boolean } = {},
): boolean {
	const kind = hitKind(shape, point, ctx, tolerance)
	return kind === 'hit' || (hollow && kind === 'hollow')
}

function hitKind(shape: AnyShape, point: Vec, ctx: GeometryContext, tolerance: number): Hit {
	if (shape.type === 'draw') {
		const pos = getShapePagePosition(shape, ctx.frames)
		const local = { x: point.x - pos.x, y: point.y - pos.y }
		const reach = tolerance + STROKE_WIDTHS[shape.props.size] / 2
		return distanceToPolyline(local, shape.props.points) <= reach ? 'hit' : 'miss'
	}
	if (shape.type === 'arrow') {
		const { start, end } = getArrowTerminals(shape, ctx)
		const reach = tolerance + STROKE_WIDTHS[shape.props.size] / 2
		return distanceToSegment(point, start, end) <= reach ? 'hit' : 'miss'
	}
	const bounds = getShapePageBounds(shape, ctx)
	const isEllipse = shape.type === 'geo' && shape.props.geo === 'ellipse'
	const d = isEllipse ? ellipseDistance(bounds, point) : boxDistance(bounds, point)
	if (d > tolerance) return 'miss'
	const isHollow = shape.type === 'geo' && shape.props.fill === 'none'
	return isHollow && d < -tolerance ? 'hollow' : 'hit'
}

/**
 * Oberste Shape (höchster `index`) am Punkt. Das Innere ungefüllter Formen zählt nur,
 * wenn sonst nichts getroffen wird; dann gewinnt die kleinste solche Form.
 */
export function getTopShapeAt(
	shapes: readonly AnyShape[],
	point: Vec,
	ctx: GeometryContext,
	tolerance: number,
): AnyShape | undefined {
	let top: AnyShape | undefined
	let hollow: AnyShape | undefined
	let hollowArea = Infinity
	for (const shape of shapes) {
		const kind = hitKind(shape, point, ctx, tolerance)
		if (kind === 'hit' && (!top || compareByIndex(shape, top) > 0)) top = shape
		if (kind === 'hollow') {
			const b = getShapePageBounds(shape, ctx)
			if (b.w * b.h < hollowArea) {
				hollow = shape
				hollowArea = b.w * b.h
			}
		}
	}
	return top ?? hollow
}

export function boxContainsPoint(box: Box, p: Vec): boolean {
	return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h
}

export function boxesIntersect(a: Box, b: Box): boolean {
	return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h
}

export function boxContains(outer: Box, inner: Box): boolean {
	return (
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.w <= outer.x + outer.w &&
		inner.y + inner.h <= outer.y + outer.h
	)
}

export function boxCenter(box: Box): Vec {
	return { x: box.x + box.w / 2, y: box.y + box.h / 2 }
}

export function unionBoxes(boxes: readonly Box[]): Box | undefined {
	if (boxes.length === 0) return undefined
	const coords = boxes.flatMap((b) => [b.x, b.y, b.x + b.w, b.y + b.h])
	return boxFromPoints(coords)
}

/** Umschließende Box flacher Koordinaten [x0, y0, x1, y1, …]. */
function boxFromPoints(points: readonly number[]): Box {
	if (points.length < 2) return { x: 0, y: 0, w: 0, h: 0 }
	let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
	for (let i = 0; i + 1 < points.length; i += 2) {
		minX = Math.min(minX, points[i])
		maxX = Math.max(maxX, points[i])
		minY = Math.min(minY, points[i + 1])
		maxY = Math.max(maxY, points[i + 1])
	}
	return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/** Vorzeichenbehafteter Abstand zum Rand: negativ innen, positiv außen. */
function boxDistance(box: Box, p: Vec): number {
	const dx = Math.abs(p.x - (box.x + box.w / 2)) - box.w / 2
	const dy = Math.abs(p.y - (box.y + box.h / 2)) - box.h / 2
	return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0)
}

/** Näherung des vorzeichenbehafteten Abstands zum Ellipsenrand (exakt für Kreise). */
function ellipseDistance(box: Box, p: Vec): number {
	const rx = box.w / 2
	const ry = box.h / 2
	if (rx === 0 || ry === 0) return boxDistance(box, p)
	const r = Math.hypot((p.x - box.x - rx) / rx, (p.y - box.y - ry) / ry)
	return (r - 1) * Math.min(rx, ry)
}

function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const lengthSq = dx * dx + dy * dy
	const t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq
	const k = Math.min(1, Math.max(0, t))
	return Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy))
}

function distanceToPolyline(p: Vec, points: readonly number[]): number {
	if (points.length < 2) return Infinity
	if (points.length < 4) return Math.hypot(p.x - points[0], p.y - points[1])
	let min = Infinity
	for (let i = 0; i + 3 < points.length; i += 2) {
		const a = { x: points[i], y: points[i + 1] }
		const b = { x: points[i + 2], y: points[i + 3] }
		min = Math.min(min, distanceToSegment(p, a, b))
	}
	return min
}
