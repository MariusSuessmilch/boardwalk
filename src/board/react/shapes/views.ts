import type { ComponentType } from 'react'
import type { ShapeOf, ShapeType } from '../../core'
import { ArrowShape } from './ArrowShape'
import { DrawShape } from './DrawShape'
import { EmbedShape } from './EmbedShape'
import { FileShape } from './FileShape'
import { GeoShape } from './GeoShape'
import { ImageShape } from './ImageShape'
import { NotePadShape } from './NotePadShape'
import { NoteShape } from './NoteShape'
import { PdfViewerShape } from './PdfViewerShape'
import { TextShape } from './TextShape'
import { VideoShape } from './VideoShape'
import './shapes.css'

export interface ShapeViewProps<T extends ShapeType = ShapeType> {
	shape: ShapeOf<T>
	/** Wird die Shape gerade bearbeitet (Rich Text im Editiermodus)? */
	editing: boolean
	/** Löscht der Radierer sie beim Loslassen? (blass dargestellt) */
	erasing?: boolean
	/** Auf dem Bildschirm kleiner als die Schwelle ihres Typs (`SHAPE_SIMPLE_PX`): vereinfacht zeichnen */
	small?: boolean
	/** Ist die Shape ausgewählt? (z. B. blendet das Bild den Download-Knopf ein) */
	selected?: boolean
}

/**
 * Darstellung je Shape-Typ. Die Komponente positioniert sich selbst (left/top = x/y im Eltern-Frame bzw. auf der
 * Seite) und trägt `data-shape-id` (sowie `data-editing`, `data-erasing`).
 */
export const shapeViews: { [T in ShapeType]: ComponentType<ShapeViewProps<T>> } = {
	note: NoteShape,
	'note-pad': NotePadShape,
	text: TextShape,
	draw: DrawShape,
	geo: GeoShape,
	arrow: ArrowShape,
	image: ImageShape,
	'pdf-viewer': PdfViewerShape,
	embed: EmbedShape,
	file: FileShape,
	video: VideoShape,
}
