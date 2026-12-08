import {
	getArrowTerminals,
	getShapePageBounds,
	getShapePagePosition,
	isArrowBinding,
	unionBoxes,
} from '../../core'
import type { AnyShape, Box, GeometryContext, RichText, ShapeMeta, ShapeType } from '../../core'
import type { DateiGruppe } from '../../../../server/board/datei-arten'
import { safeAssetSrc } from '../media/embeds'
import { NOTE_PAD_TEMPLATE_MAX_BYTES, templateBytes } from '../shapes/note-pad'
import type { BoardEditor } from './BoardEditor'

/**
 * Eigenes Zwischenablage-Format für Shapes. Im Browser zweifach: als eigener MIME-Typ und als text/plain mit
 * vorangestelltem Marker (wie im alten Board), damit es auch über Programme hinweg erkannt wird, die nur Text
 * transportieren.
 */
export const CLIPBOARD_MIME = 'application/x-kurs-board+json'
export const CLIPBOARD_MARKER = `${CLIPBOARD_MIME}:`

/** Shape in der Zwischenablage: Position auf der Seite, ohne ID und Eltern-Frame. */
export interface ClipboardShape {
	type: ShapeType
	x: number
	y: number
	index: string
	props: Record<string, unknown>
	meta: ShapeMeta
	/** ursprüngliche ID, nur zum Umhängen von Pfeil-Bindungen innerhalb der Kopie */
	ref: string
}

interface ClipboardPayload {
	kind: 'kurs-board/shapes'
	version: 1
	shapes: ClipboardShape[]
}

const TYPES: readonly ShapeType[] = [
	'note',
	'note-pad',
	'text',
	'draw',
	'geo',
	'arrow',
	'image',
	'pdf-viewer',
	'embed',
	'file',
	'video',
]

const ARROW_ENDS = ['start', 'end'] as const

/**
 * Shapes für die Zwischenablage (Kopieren, Duplizieren). Pfeil-Enden an Shapes, die nicht mitkopiert werden, werden
 * frei und bleiben, wo sie gerade sind (wie beim Löschen der Ziele): Die Kopie hängt nie an fremden Shapes.
 */
export function toClipboardShapes(
	shapes: readonly AnyShape[],
	ctx: GeometryContext,
): ClipboardShape[] {
	const copied = new Set(shapes.map((s) => s.id))
	return shapes.map((shape) => {
		const page = getShapePagePosition(shape, ctx.frames)
		const props = structuredClone(shape.props) as Record<string, unknown>
		if (shape.type === 'arrow') {
			const terminals = getArrowTerminals(shape, ctx)
			for (const end of ARROW_ENDS) {
				const terminal = shape.props[end]
				if (isArrowBinding(terminal) && !copied.has(terminal.boundShapeId)) {
					props[end] = { x: terminals[end].x - page.x, y: terminals[end].y - page.y }
				}
			}
		}
		return {
			type: shape.type,
			x: page.x,
			y: page.y,
			index: shape.index,
			props,
			meta: { ...shape.meta },
			ref: shape.id,
		}
	})
}

/**
 * Eindeutige, nicht leere `ref`s der Kopie → Position in der Liste. Nur über sie werden Pfeil-Bindungen innerhalb
 * der Kopie aufgelöst (fehlende oder doppelte `ref`s, etwa aus handgebautem JSON, binden nichts).
 */
export function uniqueRefs(shapes: readonly ClipboardShape[]): Map<string, number> {
	const result = new Map<string, number>()
	const seen = new Set<string>()
	shapes.forEach((s, i) => {
		if (!s.ref) return
		if (seen.has(s.ref)) result.delete(s.ref)
		else result.set(s.ref, i)
		seen.add(s.ref)
	})
	return result
}

/**
 * Rahmen der Shapes aus der Zwischenablage (Seite); Pfeil-Bindungen innerhalb der Kopie werden dabei aufgelöst,
 * Bindungen an Shapes außerhalb zählen als Ende an der Pfeil-Position (so fügt `insertShapes` sie ein).
 */
export function clipboardBounds(
	shapes: readonly ClipboardShape[],
	pageId: string,
): Box | undefined {
	const probes = shapes.map(
		(s, i) => ({ ...s, id: `probe:${i}`, pageId, parentId: null }) as unknown as AnyShape,
	)
	const byRef = new Map([...uniqueRefs(shapes)].map(([ref, i]) => [ref, probes[i]]))
	const ctx: GeometryContext = { frames: [], shapes: byRef }
	return unionBoxes(probes.map((p) => getShapePageBounds(p, ctx)))
}

export function serializeClipboard(shapes: ClipboardShape[]): string {
	const payload: ClipboardPayload = { kind: 'kurs-board/shapes', version: 1, shapes }
	return JSON.stringify(payload)
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Erlaubte Gruppen der Quelle je Shape-Art, die eine hochgeladene Datei zeigt. */
const DATEI_GRUPPEN: Partial<Record<ShapeType, readonly DateiGruppe[]>> = {
	image: ['bild'],
	'pdf-viewer': ['pdf'],
	video: ['video'],
	file: ['text', 'office'],
}

/**
 * Dateien (Bilder, PDFs, Videos, Datei-Karten) nur mit geprüfter Quelle (eigene Assets der passenden Gruppe), sonst
 * fiele beim Einfügen ein Request an. Notizblöcke nur mit Vorlage bis zur Höchstgröße (sonst entfernt sie der
 * Server gleich wieder).
 */
function checkedProps(type: ShapeType, props: Record<string, unknown>) {
	if (type === 'note-pad') {
		const template = props.richText
		return template === undefined ||
			templateBytes(template as RichText) <= NOTE_PAD_TEMPLATE_MAX_BYTES
			? props
			: null
	}
	const gruppen = DATEI_GRUPPEN[type]
	if (!gruppen) return props
	const src = safeAssetSrc(props.src, { gruppen })
	return src ? { ...props, src } : null
}

/** Liest eigenes JSON (mit oder ohne Marker); alles andere ergibt `null`. */
export function parseClipboard(text: string | null | undefined): ClipboardShape[] | null {
	if (!text) return null
	const json = text.startsWith(CLIPBOARD_MARKER) ? text.slice(CLIPBOARD_MARKER.length) : text
	if (!json.trimStart().startsWith('{')) return null
	let data: unknown
	try {
		data = JSON.parse(json)
	} catch {
		return null
	}
	const payload = data as Partial<ClipboardPayload> | null
	if (!payload || payload.kind !== 'kurs-board/shapes' || !Array.isArray(payload.shapes))
		return null
	const shapes: ClipboardShape[] = []
	for (const s of payload.shapes as Partial<ClipboardShape>[]) {
		if (!s || !TYPES.includes(s.type as ShapeType) || !isNum(s.x) || !isNum(s.y)) continue
		if (!s.props || typeof s.props !== 'object') continue
		const props = checkedProps(s.type as ShapeType, s.props)
		if (!props) continue
		shapes.push({
			type: s.type as ShapeType,
			x: s.x,
			y: s.y,
			index: typeof s.index === 'string' ? s.index : 'a0',
			props,
			meta: s.meta && typeof s.meta === 'object' ? s.meta : {},
			ref: typeof s.ref === 'string' ? s.ref : '',
		})
	}
	return shapes.length > 0 ? shapes : null
}

const isEditable = (t: EventTarget | null) =>
	t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/**
 * Cmd/Strg+C/X/V über die Clipboard-Events des Dokuments (synchron, ohne Berechtigungsabfrage). Textfelder und
 * die laufende Textbearbeitung behalten ihr eigenes Verhalten. Ohne Zugriff auf die Zwischenablage greift die
 * zuletzt kopierte Auswahl aus dem Speicher.
 */
export function installClipboard(editor: BoardEditor, doc: Document = document): () => void {
	const write = (e: ClipboardEvent, json: string | null) => {
		if (!json) return
		e.preventDefault()
		e.clipboardData?.setData(CLIPBOARD_MIME, json)
		e.clipboardData?.setData('text/plain', CLIPBOARD_MARKER + json)
	}
	const onCopy = (e: ClipboardEvent) => {
		if (isEditable(e.target) || editor.state.editingId) return
		write(e, editor.copySelected())
	}
	const onCut = (e: ClipboardEvent) => {
		if (isEditable(e.target) || editor.state.editingId) return
		write(e, editor.cutSelected())
	}
	const onPaste = (e: ClipboardEvent) => {
		if (isEditable(e.target) || editor.state.editingId) return
		const data = e.clipboardData
		const text = data
			? data.getData(CLIPBOARD_MIME) || data.getData('text/plain')
			: editor.clipboard
		if (editor.paste(text ?? '').length > 0) e.preventDefault()
	}
	doc.addEventListener('copy', onCopy)
	doc.addEventListener('cut', onCut)
	doc.addEventListener('paste', onPaste)
	return () => {
		doc.removeEventListener('copy', onCopy)
		doc.removeEventListener('cut', onCut)
		doc.removeEventListener('paste', onPaste)
	}
}
