import { memo, useCallback, useLayoutEffect, useRef } from 'react'
import { FONT_SIZES, LINE_HEIGHT } from '../../core'
import type { RichText as RichTextDoc, ShapeOf } from '../../core'
import { useBoard } from '../editor/context'
import { isRichTextEmpty } from '../richtext/doc'
import { RichText } from '../richtext/RichText'
import { RichTextEditor } from '../richtext/RichTextEditor'
import { shapeAttrs } from './attrs'
import { paletteFor } from './palette'
import { emptyTextWidth, textMinWidth } from './text'
import type { ShapeViewProps } from './views'

/**
 * Text: Schrift in der Stilfarbe, Größe aus der Stilgröße. Mit `autoSize` so breit wie der Inhalt (ohne Umbruch),
 * sonst feste Breite mit Umbruch. Die Höhe wird gemessen und dem Editor gemeldet (Treffer-Test, Auswahl).
 * Ein leerer Text zeigt außerhalb der Bearbeitung den grauen Platzhalter „Text“ in der Breite, die auch die Geometrie
 * annimmt; der Platzhalter ist nur Darstellung (nicht im Dokument, in der Druckansicht ausgeblendet).
 */
export const TextShape = memo(function TextShape({
	shape,
	editing,
	erasing,
}: ShapeViewProps<'text'>) {
	const editor = useBoard()
	const ref = useRef<HTMLDivElement>(null)
	const { id } = shape
	const { w, color, size, richText, autoSize } = shape.props
	const empty = !editing && isRichTextEmpty(richText)

	useLayoutEffect(() => {
		const el = ref.current
		if (!el) return
		const measure = () => editor.setTextHeight(id, el.offsetHeight)
		measure()
		if (typeof ResizeObserver === 'undefined') return
		// Schriften laden nach, Inhalt ändert sich beim Tippen: Höhe aktuell halten.
		const observer = new ResizeObserver(measure)
		observer.observe(el)
		return () => observer.disconnect()
	}, [editor, id])

	return (
		<div
			ref={ref}
			className="board-shape board-text"
			{...shapeAttrs(id, editing, erasing)}
			data-auto={autoSize ? '' : undefined}
			data-empty={empty ? '' : undefined}
			style={{
				left: shape.x,
				top: shape.y,
				width: autoSize ? undefined : w,
				minWidth: empty ? emptyTextWidth(size) : textMinWidth(size),
				fontSize: FONT_SIZES[size] ?? FONT_SIZES.m,
				lineHeight: LINE_HEIGHT,
				color: paletteFor(color).solid,
			}}
		>
			{editing ? (
				<TextEditor shape={shape} />
			) : empty ? (
				<span className="board-text-placeholder" aria-hidden="true">
					Text
				</span>
			) : (
				<RichText value={richText} className="board-text-body" />
			)}
		</div>
	)
})

function TextEditor({ shape }: { shape: ShapeOf<'text'> }) {
	const editor = useBoard()
	const { autoSize } = shape.props
	const onChange = useCallback(
		(richText: RichTextDoc, _height: number, width: number) => {
			editor.updateEditing({
				props: autoSize ? { richText, w: Math.ceil(width) } : { richText },
			})
		},
		[editor, autoSize],
	)
	return (
		<RichTextEditor
			initial={shape.props.richText}
			className="board-text-body"
			onChange={onChange}
		/>
	)
}
