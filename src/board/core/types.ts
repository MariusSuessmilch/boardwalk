import type { Box, ContentFrame } from '../content/types'

export type { Box }

export interface Vec {
	x: number
	y: number
}

export interface Size {
	w: number
	h: number
}

/** Seitenpunkt in der linken oberen Ecke des Bildausschnitts (x, y) und Zoom (z). */
export interface Camera {
	x: number
	y: number
	z: number
}

/** Was die Geometrie von einem Content-Frame braucht; `ContentFrame` passt direkt. */
export type FrameBox = Pick<ContentFrame, 'id' | 'x' | 'y' | 'w' | 'h'>

export const COLOR_NAMES = [
	'black',
	'grey',
	'light-violet',
	'violet',
	'blue',
	'light-blue',
	'yellow',
	'orange',
	'green',
	'light-green',
	'light-red',
	'red',
	'white',
] as const
export type ColorName = (typeof COLOR_NAMES)[number]

export const SIZE_NAMES = ['s', 'm', 'l', 'xl'] as const
export type SizeName = (typeof SIZE_NAMES)[number]
export const FILL_STYLES = ['none', 'semi', 'solid'] as const
export type FillStyle = (typeof FILL_STYLES)[number]
export const GEO_KINDS = ['rectangle', 'ellipse'] as const
export type GeoKind = (typeof GEO_KINDS)[number]

/**
 * Seiten-Einheiten je px des alten Boards: Eine Folie ist dort 1200 px breit, hier (Miro-Koordinaten) 3200 Einheiten.
 * Schrift- und Strichgrößen werden damit umgerechnet, damit Text, Zeichnungen und Formen im Verhältnis zur Folie so
 * groß sind wie heute (wie `NOTE_SCALE` für Notes).
 */
export const PAGE_UNIT = 3200 / 1200

/** Schriftgröße in Seiten-Einheiten je Stilgröße (Werte des alten Boards × PAGE_UNIT). */
export const FONT_SIZES: Record<SizeName, number> = {
	s: 18 * PAGE_UNIT,
	m: 24 * PAGE_UNIT,
	l: 36 * PAGE_UNIT,
	xl: 44 * PAGE_UNIT,
}
export const LINE_HEIGHT = 1.35
/** Schmalste Breite eines Textes in Schriftgrößen (auch ein einzelnes Zeichen bleibt anklickbar). */
export const TEXT_MIN_WIDTH_EM = 1
/**
 * Breite eines leeren Textes in Schriftgrößen: Platz für den Platzhalter „Text“ (DIN: 1,75 Schriftgrößen), damit er
 * sicht- und anklickbar bleibt.
 */
export const EMPTY_TEXT_WIDTH_EM = 2.2
/** Strichstärke in Seiten-Einheiten je Stilgröße (Zeichnen, Pfeile, Formen; Werte des alten Boards × PAGE_UNIT). */
export const STROKE_WIDTHS: Record<SizeName, number> = {
	s: 2 * PAGE_UNIT,
	m: 3.5 * PAGE_UNIT,
	l: 5 * PAGE_UNIT,
	xl: 10 * PAGE_UNIT,
}

/** TipTap-JSON (ProseMirror-Dokument), wird als ganzer Wert gespeichert. */
export interface RichText {
	type?: string
	attrs?: Record<string, unknown>
	content?: RichText[]
	marks?: { type: string; attrs?: Record<string, unknown> }[]
	text?: string
}

/** Darstellungsgröße: w × scale, h × scale. */
export type NoteProps = {
	w: number
	h: number
	color: ColorName
	size: SizeName
	richText: RichText
	scale: number
}

/**
 * Notizblock: Stapel, von dem man Notizen abzieht. Maße und Stil wie eine Note (das oberste Blatt); `richText` ist die
 * Vorlage, die jede abgezogene Note mitbringt (leer = leere Note).
 */
export type NotePadProps = NoteProps

/** Höhe ergibt sich aus dem Text (gemessen oder geschätzt). */
export type TextProps = {
	w: number
	color: ColorName
	size: SizeName
	richText: RichText
	autoSize: boolean
}

/** `points`: flach [x0, y0, x1, y1, …], relativ zur Shape-Position. */
export type DrawProps = {
	points: number[]
	color: ColorName
	size: SizeName
	isComplete: boolean
}

export type GeoProps = {
	geo: GeoKind
	w: number
	h: number
	color: ColorName
	fill: FillStyle
	size: SizeName
	richText: RichText
}

/** Angedockt: Anker relativ zu den Bounds der Ziel-Shape (0..1 je Achse). */
export interface ArrowBinding {
	boundShapeId: string
	normalizedAnchor: Vec
	/** Ende relativ zur Pfeil-Position beim Andocken; gilt, solange die Ziel-Shape fehlt (z. B. fremd gelöscht). */
	fallback?: Vec
}

/** Freies Ende: `Vec` relativ zur Pfeil-Position. */
export type ArrowTerminal = Vec | ArrowBinding

export type ArrowProps = {
	start: ArrowTerminal
	end: ArrowTerminal
	color: ColorName
	size: SizeName
	richText: RichText
}

/**
 * `previewSrc`: kleine Fassung (höchstens 400 px) für kleine Darstellung; fehlt bei älteren Bildern. `name` und
 * `bytes` stehen für den Download und fehlen bei älteren Bildern.
 */
export type ImageProps = {
	w: number
	h: number
	src: string
	previewSrc?: string
	name?: string
	bytes?: number
}
export type PdfViewerProps = {
	w: number
	h: number
	src: string
	page: number
	name?: string
	bytes?: number
}
/** Datei-Karte: Text und Code (mit Vorschau) oder Office (ohne). `name` bereinigt, höchstens 120 Zeichen; `bytes` Größe der Ablage. */
export type FileProps = { w: number; h: number; src: string; name: string; bytes: number }
/** Hochgeladenes Video (Player des Browsers, lädt erst beim Klick). */
export type VideoProps = { w: number; h: number; src: string; name: string; bytes: number }
export type EmbedProps = { w: number; h: number; url: string }

export interface ShapePropsMap {
	note: NoteProps
	'note-pad': NotePadProps
	text: TextProps
	draw: DrawProps
	geo: GeoProps
	arrow: ArrowProps
	image: ImageProps
	'pdf-viewer': PdfViewerProps
	embed: EmbedProps
	file: FileProps
	video: VideoProps
}

export const SHAPE_TYPES = [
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
] as const satisfies readonly (keyof ShapePropsMap)[]
export type ShapeType = keyof ShapePropsMap
export type AnyProps = ShapePropsMap[ShapeType]

export interface ShapeMeta {
	authorId?: string
	authorName?: string
}

export interface BoardShape<P = Record<string, unknown>> {
	/** 'shape:<id>' */
	id: string
	type: ShapeType
	/** 'page:automation' */
	pageId: string
	/** Content-Frame-ID oder null (Seite). */
	parentId: string | null
	/** Relativ zum Eltern-Frame bzw. zur Seite. */
	x: number
	y: number
	/** Fractional index (Ebenenreihenfolge, Vergleich per `<`). */
	index: string
	props: P
	meta: ShapeMeta
}

export type ShapeOf<T extends ShapeType> = BoardShape<ShapePropsMap[T]> & { type: T }

/** Unterscheidbare Union aller Shape-Typen (Narrowing über `type`). */
export type AnyShape = { [T in ShapeType]: ShapeOf<T> }[ShapeType]
