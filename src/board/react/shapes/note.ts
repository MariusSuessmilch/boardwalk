import type { ColorName, NoteProps, RichText, ShapeMeta, ShapeOf, SizeName, Vec } from '../../core'
import type { ShapeDef } from './defs'

/** Grundmaß einer Note (vor `scale`), wie im alten Board. */
export const NOTE_SIZE = 200

/**
 * Startgröße: Im alten Board hatte eine neue Note scale 0,5 auf einer 1200 px breiten Folie (src/App.tsx).
 * Das neue Board rechnet in Miro-Koordinaten, eine Folie ist dort 3200 Einheiten breit. Damit eine Note im
 * Verhältnis zur Folie so groß bleibt wie heute, wird scale 0,5 mit 3200 / 1200 multipliziert.
 */
export const NOTE_SCALE = 0.5 * (3200 / 1200)

/** Kleinste und größte Skalierung über die Griffe. */
export const NOTE_MIN_SCALE = 0.1
export const NOTE_MAX_SCALE = 40

/** Innenabstand und Schriftgrößen in Note-Einheiten (vor `scale`). */
export const NOTE_PADDING = 16
export const NOTE_FONT_SIZES: Record<SizeName, number> = { s: 18, m: 22, l: 28, xl: 36 }

export const DEFAULT_NOTE_COLOR: ColorName = 'black'

export function emptyRichText(): RichText {
	return { type: 'doc', content: [{ type: 'paragraph' }] }
}

export interface NewNote {
	id: string
	pageId: string
	/** Mittelpunkt auf der Seite */
	center: Vec
	index: string
	color?: ColorName
	size?: SizeName
	meta?: ShapeMeta
}

/** Neue Note, zentriert um `center`, frei auf der Seite (Rahmen-Zuordnung danach per `updateParents`). */
export function createNote({
	id,
	pageId,
	center,
	index,
	color,
	size,
	meta,
}: NewNote): ShapeOf<'note'> {
	const props: NoteProps = {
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
		type: 'note',
		pageId,
		parentId: null,
		x: center.x - side / 2,
		y: center.y - side / 2,
		index,
		props,
		meta: meta ?? {},
	}
}

export const noteDef: ShapeDef<'note'> = {
	type: 'note',
	aspectLocked: true,
	editable: true,
	styles: ['color', 'size'],
	resize: (shape, sx) => ({
		props: {
			scale: Math.min(NOTE_MAX_SCALE, Math.max(NOTE_MIN_SCALE, shape.props.scale * sx)),
		},
	}),
}
