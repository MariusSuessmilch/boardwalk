import { memo, useCallback } from 'react'
import type { RichText as RichTextDoc, ShapeOf } from '../../core'
import { useBoard } from '../editor/context'
import { RichText } from '../richtext/RichText'
import { RichTextEditor } from '../richtext/RichTextEditor'
import { NOTE_FONT_SIZES, NOTE_PADDING, NOTE_SIZE } from './note'
import { paletteFor } from './palette'
import { shapeAttrs } from './attrs'
import type { ShapeViewProps } from './views'

/**
 * Haftnotiz: quadratische Fläche in der Farbe aus der Palette, Text mittig, Autor unten links. Gezeichnet in
 * Note-Einheiten (w × h) und per `scale` auf die Darstellungsgröße gebracht. Wächst der Text über die Note
 * hinaus, wächst sie nach unten mit (`h`).
 */
export const NoteShape = memo(function NoteShape({
	shape,
	editing,
	erasing,
}: ShapeViewProps<'note'>) {
	const { w, h, scale, color, size, richText } = shape.props
	const colors = paletteFor(color)
	return (
		<div
			className="board-shape board-note"
			{...shapeAttrs(shape.id, editing, erasing)}
			style={{
				left: shape.x,
				top: shape.y,
				width: w,
				height: h,
				transform: `scale(${scale})`,
				background: colors.noteFill,
				color: colors.noteText,
				fontSize: NOTE_FONT_SIZES[size] ?? NOTE_FONT_SIZES.m,
				padding: NOTE_PADDING,
			}}
		>
			{editing ? (
				<NoteEditor shape={shape} />
			) : (
				<RichText value={richText} className="board-note-text" />
			)}
			{shape.meta.authorName && <div className="board-note-author">{shape.meta.authorName}</div>}
		</div>
	)
})

function NoteEditor({ shape }: { shape: ShapeOf<'note'> }) {
	const editor = useBoard()
	const onChange = useCallback(
		(richText: RichTextDoc, height: number) => {
			const h = Math.max(NOTE_SIZE, Math.ceil(height + 2 * NOTE_PADDING))
			editor.updateEditing({ props: { richText, h } })
		},
		[editor],
	)
	return (
		<RichTextEditor
			initial={shape.props.richText}
			className="board-note-text"
			onChange={onChange}
		/>
	)
}
