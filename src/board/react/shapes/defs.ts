import type { AnyShape, ShapeOf, ShapePatch, ShapeType } from '../../core'
import { arrowDef } from './arrow'
import { drawDef } from './draw'
import { geoDef } from './geo'
import { embedDef, fileDef, imageDef, pdfViewerDef, videoDef } from './media'
import { noteDef } from './note'
import { notePadDef } from './note-pad'
import { textDef } from './text'

/** Stile aus dem Stil-Panel (Schlüssel von `EditorStyles`). */
export type ShapeStyle = 'color' | 'size' | 'fill'

/**
 * Verhalten eines Shape-Typs ohne React (Editor, Werkzeuge, Tests). Die Darstellung steht getrennt in
 * `views.ts`.
 */
export interface ShapeDef<T extends ShapeType = ShapeType> {
	type: T
	/** Griffe skalieren proportional (Notes, Bilder) */
	aspectLocked: boolean
	/** Doppelklick/Enter startet die Textbearbeitung */
	editable: boolean
	/** Stile, die diese Shape hat (Stil-Panel ändert sie an der Auswahl) */
	styles: readonly ShapeStyle[]
	/**
	 * Props-Änderung beim Skalieren um `sx`/`sy` (bezogen auf den Zustand zu Beginn). Die Position setzt der
	 * Editor; bei `aspectLocked` gilt sx = sy.
	 */
	resize(shape: ShapeOf<T>, sx: number, sy: number): ShapePatch
}

const defs: { [T in ShapeType]: ShapeDef<T> } = {
	note: noteDef,
	'note-pad': notePadDef,
	text: textDef,
	draw: drawDef,
	geo: geoDef,
	arrow: arrowDef,
	image: imageDef,
	'pdf-viewer': pdfViewerDef,
	embed: embedDef,
	file: fileDef,
	video: videoDef,
}

export function getShapeDef(shape: AnyShape): ShapeDef | undefined {
	return defs[shape.type] as ShapeDef | undefined
}
