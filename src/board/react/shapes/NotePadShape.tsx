import { t } from '../../../i18n'
import { memo, useCallback, useState, type CSSProperties } from 'react'
import type { RichText as RichTextDoc, ShapeOf } from '../../core'
import { useBoard } from '../editor/context'
import { RichText } from '../richtext/RichText'
import { RichTextEditor } from '../richtext/RichTextEditor'
import { shapeAttrs } from './attrs'
import { NOTE_FONT_SIZES, NOTE_PADDING, NOTE_SIZE } from './note'
import { NOTE_PAD_SHEET_OFFSET, NOTE_PAD_TEMPLATE_MAX_BYTES, templateBytes } from './note-pad'
import { paletteFor } from './palette'
import type { ShapeViewProps } from './views'

/** Native Tooltip am Block: erklärt Abziehen, Auswählen/Verschieben und Vorlage. */
export const NOTE_PAD_TITLE = t(
	'Note pad: drag to pull off a note. Click to select the pad, then drag to move it. Double-click to edit the template.',
	'Notizblock: Ziehen zieht eine Notiz ab. Klicken wählt den Block aus, danach verschiebt Ziehen ihn. Doppelklick bearbeitet die Vorlage.',
)

/**
 * Notizblock: oberstes Blatt wie eine Note (Farbe, Vorlage als Text, feine Leimkante oben), darunter zwei Blätter, die
 * nach unten herausschauen (Box-Schatten, kein eigenes DOM), oben rechts die Kennzeichnung „Notizblock“. Klein
 * (Übersicht) nur Block und Blätter.
 * Gezeichnet in Note-Einheiten und per `scale` skaliert wie `NoteShape`; die Treffer-Fläche ist das oberste Blatt.
 */
export const NotePadShape = memo(function NotePadShape({
	shape,
	editing,
	erasing,
	small,
}: ShapeViewProps<'note-pad'>) {
	const { w, h, scale, color, size, richText } = shape.props
	const colors = paletteFor(color)
	const style: CSSProperties & Record<'--pad-fill' | '--pad-offset', string> = {
		left: shape.x,
		top: shape.y,
		width: w,
		height: h,
		transform: `scale(${scale})`,
		color: colors.noteText,
		fontSize: NOTE_FONT_SIZES[size] ?? NOTE_FONT_SIZES.m,
		padding: NOTE_PADDING,
		'--pad-fill': colors.noteFill,
		'--pad-offset': `${NOTE_PAD_SHEET_OFFSET}px`,
	}
	return (
		<div
			className="board-shape board-note board-note-pad"
			{...shapeAttrs(shape.id, editing, erasing)}
			data-small={small ? '' : undefined}
			title={editing || small ? undefined : NOTE_PAD_TITLE}
			style={style}
		>
			{small ? null : editing ? (
				<NotePadEditor shape={shape} />
			) : (
				<RichText value={richText} className="board-note-text" />
			)}
			{!small && (
				<div className="board-note-pad-label">
					<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
						<rect x="0.5" y="0.5" width="10" height="6.5" rx="1" fill="currentColor" />
						<path d="M1.5 8.75 H9.5 M2.5 10.25 H8.5" stroke="currentColor" strokeLinecap="round" />
					</svg>
					{t('Note pad', 'Notizblock')}
				</div>
			)}
		</div>
	)
})

/** Vorlage bearbeiten wie den Text einer Note; über der Höchstgröße wird nicht mehr geschrieben (Hinweis im Block). */
function NotePadEditor({ shape }: { shape: ShapeOf<'note-pad'> }) {
	const editor = useBoard()
	const [tooLong, setTooLong] = useState(false)
	const onChange = useCallback(
		(richText: RichTextDoc, height: number) => {
			const over = templateBytes(richText) > NOTE_PAD_TEMPLATE_MAX_BYTES
			setTooLong(over)
			if (over) return
			const h = Math.max(NOTE_SIZE, Math.ceil(height + 2 * NOTE_PADDING))
			editor.updateEditing({ props: { richText, h } })
		},
		[editor],
	)
	return (
		<>
			<RichTextEditor
				initial={shape.props.richText}
				className="board-note-text"
				onChange={onChange}
			/>
			{tooLong && (
				<div className="board-note-pad-warning" role="alert">
					{t(
						'Template too long: changes are not saved',
						'Vorlage zu lang: Änderungen werden nicht gespeichert',
					)}
				</div>
			)}
		</>
	)
}
