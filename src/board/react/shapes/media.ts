import { PAGE_UNIT } from '../../core'
import type { ShapeDef } from './defs'

/** Leiste unter einer PDF-Seite (Blättern, Download), Seiten-Einheiten. */
export const PDF_BAR_HEIGHT = 44 * PAGE_UNIT
/** Leiste über einem hochgeladenen Video (Name, Download, Griff zum Auswählen), Seiten-Einheiten. */
export const VIDEO_BAR_HEIGHT = 44 * PAGE_UNIT
/** Griffleiste über einem Embed (zum Auswählen und Verschieben; Klicks ins iframe bleiben im iframe). */
export const EMBED_BAR_HEIGHT = 28 * PAGE_UNIT
/** Rahmen um das iframe, damit die Eck-Griffe außerhalb des iframes liegen. */
export const EMBED_PADDING = 8 * PAGE_UNIT
/** Ab dieser Bildschirmgröße (CSS-px, längere Seite) und nur im Bild läuft das iframe, sonst Platzhalter. */
export const EMBED_LIVE_PX = 240

function boxDef<T extends 'image' | 'pdf-viewer' | 'embed' | 'file' | 'video'>(
	type: T,
	aspectLocked: boolean,
): ShapeDef<T> {
	return {
		type,
		aspectLocked,
		editable: false,
		styles: [],
		resize: (shape, sx, sy) => ({
			props: { w: Math.max(1, shape.props.w * sx), h: Math.max(1, shape.props.h * sy) },
		}),
	} as ShapeDef<T>
}

export const imageDef = boxDef('image', true)
export const pdfViewerDef = boxDef('pdf-viewer', false)
export const embedDef = boxDef('embed', false)
export const fileDef = boxDef('file', true)
export const videoDef = boxDef('video', false)
