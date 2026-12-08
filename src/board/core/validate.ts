import { generateKeyBetween } from 'fractional-indexing'
import * as Y from 'yjs'
import { bereinigeDateiname } from '../../../server/board/datei-arten'
import { COLOR_NAMES, FILL_STYLES, GEO_KINDS, SHAPE_TYPES, SIZE_NAMES } from './types'
import type { AnyShape, ArrowTerminal, RichText, ShapeMeta, ShapeType, Vec } from './types'

// Andere Clients schreiben direkt ins Y.Doc. Was beim Lesen nicht passt, darf Geometrie, Ordnung und
// Darstellung nicht zum Absturz bringen: Struktur- und Geometriefehler blenden die Shape aus (sie bleibt im
// Dokument), Stilwerte und ein ungültiger `index` werden durch Standardwerte ersetzt.

export interface ShapePosition {
	parentId: string | null
	x: number
	y: number
}

type Props = Record<string, unknown>

const TYPES = new Set<unknown>(SHAPE_TYPES)
const COLORS = new Set<unknown>(COLOR_NAMES)
const SIZES = new Set<unknown>(SIZE_NAMES)
const FILLS = new Set<unknown>(FILL_STYLES)
const GEOS = new Set<unknown>(GEO_KINDS)
/** Größte erlaubte Breite und Höhe einer Datei- oder Video-Shape (Board-Einheiten). */
const MAX_DATEI_SHAPE_PX = 20000
const INDEX_CHARS = /^[0-9A-Za-z]+$/
/** Ersatz für ungültige Indizes: ganz unten, Gleichstand per ID (wie bei allen Clients). */
const FALLBACK_INDEX = 'a0'

/** Plain-Shape aus dem Y.Map-Eintrag oder `undefined`, wenn sie nicht sicher darstellbar ist. */
export function readShape(id: string, raw: unknown): AnyShape | undefined {
	if (!(raw instanceof Y.Map)) return undefined
	const type = raw.get('type')
	const pageId = raw.get('pageId')
	const pos = readPosition(raw.get('pos'))
	const props = raw.get('props')
	const meta = raw.get('meta')
	if (!isShapeType(type) || typeof pageId !== 'string' || !pos || !(props instanceof Y.Map)) {
		return undefined
	}
	const validProps = readProps(type, props.toJSON())
	if (!validProps) return undefined
	return Object.freeze({
		id,
		type,
		pageId,
		...pos,
		index: readIndex(raw.get('index')),
		props: Object.freeze(validProps),
		meta: Object.freeze(readMeta(meta instanceof Y.Map ? meta.toJSON() : {})),
	}) as AnyShape
}

export function readPosition(value: unknown): ShapePosition | undefined {
	if (!isObject(value)) return undefined
	const parentId = value.parentId ?? null
	if (parentId !== null && typeof parentId !== 'string') return undefined
	if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y)) return undefined
	return { parentId, x: value.x, y: value.y }
}

function readIndex(value: unknown): string {
	if (typeof value !== 'string' || !INDEX_CHARS.test(value)) return FALLBACK_INDEX
	try {
		generateKeyBetween(value, null) // prüft den Schlüssel wie bei jedem späteren Einordnen
		return value
	} catch {
		return FALLBACK_INDEX
	}
}

function readProps(type: ShapeType, raw: Props): Props | undefined {
	const out: Props = { ...raw }
	const style = (color: string) => {
		out.color = COLORS.has(raw.color) ? raw.color : color
		out.size = SIZES.has(raw.size) ? raw.size : 'm'
	}
	const richText = () => {
		out.richText = isRichText(raw.richText) ? raw.richText : { type: 'doc', content: [] }
	}
	const sized = () => isFiniteNumber(raw.w) && isFiniteNumber(raw.h)
	switch (type) {
		case 'note':
		case 'note-pad':
			if (!sized()) return undefined
			style('yellow')
			richText()
			out.scale = isFiniteNumber(raw.scale) && raw.scale > 0 ? raw.scale : 1
			return out
		case 'text':
			if (!isFiniteNumber(raw.w)) return undefined
			style('black')
			richText()
			out.autoSize = typeof raw.autoSize === 'boolean' ? raw.autoSize : true
			return out
		case 'draw':
			if (!isPointList(raw.points)) return undefined
			style('black')
			out.isComplete = typeof raw.isComplete === 'boolean' ? raw.isComplete : true
			return out
		case 'geo':
			if (!sized()) return undefined
			style('black')
			richText()
			out.geo = GEOS.has(raw.geo) ? raw.geo : 'rectangle'
			out.fill = FILLS.has(raw.fill) ? raw.fill : 'none'
			return out
		case 'arrow': {
			const start = readTerminal(raw.start)
			const end = readTerminal(raw.end)
			if (!start || !end) return undefined
			style('black')
			richText()
			return Object.assign(out, { start, end })
		}
		case 'image':
			if (!sized() || typeof raw.src !== 'string') return undefined
			// Vorschau ist optional: kaputt geschrieben fällt nur sie weg, das Bild bleibt.
			if (out.previewSrc !== undefined && typeof out.previewSrc !== 'string') delete out.previewSrc
			optionalDownload(out)
			return out
		case 'pdf-viewer':
			if (!sized() || typeof raw.src !== 'string') return undefined
			out.page = isFiniteNumber(raw.page) ? raw.page : 1
			optionalDownload(out)
			return out
		case 'embed':
			return sized() && typeof raw.url === 'string' ? out : undefined
		case 'file':
		case 'video':
			if (!sized() || !inGrenzen(raw.w) || !inGrenzen(raw.h) || typeof raw.src !== 'string')
				return undefined
			out.name = typeof raw.name === 'string' ? bereinigeDateiname(raw.name) : ''
			out.bytes = isFiniteNumber(raw.bytes) && raw.bytes >= 0 ? Math.round(raw.bytes) : 0
			return out
	}
}

function inGrenzen(value: unknown): boolean {
	return isFiniteNumber(value) && value > 0 && value <= MAX_DATEI_SHAPE_PX
}

/** Name und Größe für den Download sind optional: Kaputtes fällt weg, die Shape bleibt. */
function optionalDownload(out: Props) {
	if (typeof out.name === 'string') {
		const name = bereinigeDateiname(out.name)
		if (name) out.name = name
		else delete out.name
	} else delete out.name
	if (isFiniteNumber(out.bytes) && out.bytes >= 0) out.bytes = Math.round(out.bytes)
	else delete out.bytes
}

function readTerminal(value: unknown): ArrowTerminal | undefined {
	if (!isObject(value)) return undefined
	if (!('boundShapeId' in value)) return readVec(value)
	const anchor = readVec(value.normalizedAnchor)
	if (typeof value.boundShapeId !== 'string' || !anchor) return undefined
	const fallback = readVec(value.fallback)
	return {
		boundShapeId: value.boundShapeId,
		normalizedAnchor: anchor,
		...(fallback && { fallback }),
	}
}

function readVec(value: unknown): Vec | undefined {
	if (!isObject(value) || !isFiniteNumber(value.x) || !isFiniteNumber(value.y)) return undefined
	return { x: value.x, y: value.y }
}

function readMeta(raw: Props): ShapeMeta {
	const meta = { ...raw }
	if (typeof meta.authorId !== 'string') delete meta.authorId
	if (typeof meta.authorName !== 'string') delete meta.authorName
	return meta
}

/** Flach [x0, y0, x1, y1, …]: endliche Zahlen, gerade Länge. */
function isPointList(value: unknown): value is number[] {
	return Array.isArray(value) && value.length % 2 === 0 && value.every(isFiniteNumber)
}

/** Grobe Form eines TipTap-Dokuments, so weit Geometrie und Darstellung sie durchlaufen. */
function isRichText(value: unknown): value is RichText {
	if (!isObject(value)) return false
	const { type, text, content, marks, attrs } = value
	return (
		(type === undefined || typeof type === 'string') &&
		(text === undefined || typeof text === 'string') &&
		(attrs === undefined || isObject(attrs)) &&
		(marks === undefined ||
			(Array.isArray(marks) && marks.every((m) => isObject(m) && typeof m.type === 'string'))) &&
		(content === undefined || (Array.isArray(content) && content.every(isRichText)))
	)
}

function isShapeType(value: unknown): value is ShapeType {
	return TYPES.has(value)
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value)
}

function isObject(value: unknown): value is Props {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}
