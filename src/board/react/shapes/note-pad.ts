import type {
	ColorName,
	NotePadProps,
	RichText,
	ShapeMeta,
	ShapeOf,
	SizeName,
	Vec,
} from '../../core'
import type { ShapeDef } from './defs'
import {
	DEFAULT_NOTE_COLOR,
	emptyRichText,
	NOTE_MAX_SCALE,
	NOTE_MIN_SCALE,
	NOTE_SCALE,
	NOTE_SIZE,
} from './note'

/**
 * Höchstgröße der Vorlage (JSON, Bytes). Jede abgezogene Note kopiert sie; ohne Grenze füllten wenige Abzieh-Vorgänge
 * mit einer riesigen Vorlage das Arbeitsdokument. Gespiegelt in server/board/limits.ts
 * (`BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES`, der Server entfernt Notizblöcke mit größerer Vorlage).
 */
export const NOTE_PAD_TEMPLATE_MAX_BYTES = 32 * 1024

/** Versatz der Blätter unter dem obersten (Stapel-Optik), in Note-Einheiten (vor `scale`). */
export const NOTE_PAD_SHEET_OFFSET = 7

export function templateBytes(richText: RichText): number {
	return new TextEncoder().encode(JSON.stringify(richText)).length
}

export interface NewNotePad {
	id: string
	pageId: string
	/** Mittelpunkt des obersten Blatts auf der Seite */
	center: Vec
	index: string
	color?: ColorName
	size?: SizeName
	meta?: ShapeMeta
}

/** Neuer Notizblock ohne Vorlage, so groß wie eine neue Note, zentriert um `center`, frei auf der Seite. */
export function createNotePad({
	id,
	pageId,
	center,
	index,
	color,
	size,
	meta,
}: NewNotePad): ShapeOf<'note-pad'> {
	const props: NotePadProps = {
		w: NOTE_SIZE,
		h: NOTE_SIZE,
		color: color ?? DEFAULT_NOTE_COLOR,
		size: size ?? 'm',
		richText: emptyRichText(),
		scale: NOTE_SCALE,
	}
	const side = NOTE_SIZE * NOTE_SCALE
	return {
		id,
		type: 'note-pad',
		pageId,
		parentId: null,
		x: center.x - side / 2,
		y: center.y - side / 2,
		index,
		props,
		meta: meta ?? {},
	}
}

/**
 * Abgezogene Note: Farbe, Größe, Maße und eine Kopie der Vorlage des Blocks, deckungsgleich auf dem obersten Blatt
 * (`at` = Seitenposition des Blocks), frei auf der Seite (Rahmen-Zuordnung danach). Der Block bleibt unverändert.
 */
export function pullNote(
	pad: ShapeOf<'note-pad'>,
	{ id, index, at, meta }: { id: string; index: string; at: Vec; meta: ShapeMeta },
): ShapeOf<'note'> {
	const { w, h, color, size, richText, scale } = pad.props
	return {
		id,
		type: 'note',
		pageId: pad.pageId,
		parentId: null,
		x: at.x,
		y: at.y,
		index,
		props: { w, h, color, size, richText: structuredClone(richText), scale },
		meta,
	}
}

/** Wie eine Note: proportional skalieren, Farbe und Größe, Doppelklick bearbeitet (hier die Vorlage). */
export const notePadDef: ShapeDef<'note-pad'> = {
	type: 'note-pad',
	aspectLocked: true,
	editable: true,
	styles: ['color', 'size'],
	resize: (shape, sx) => ({
		props: {
			scale: Math.min(NOTE_MAX_SCALE, Math.max(NOTE_MIN_SCALE, shape.props.scale * sx)),
		},
	}),
}
