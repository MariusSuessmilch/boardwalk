import { useCallback } from 'react'
import { getParentOrigin, STROKE_WIDTHS } from '../../core'
import type { RichText as RichTextDoc, ShapeOf } from '../../core'
import { useBoard } from '../editor/context'
import { isRichTextEmpty } from '../richtext/doc'
import { RichText } from '../richtext/RichText'
import { RichTextEditor } from '../richtext/RichTextEditor'
import { ARROW_LABEL_SIZES, arrowHeadLength } from './arrow'
import { shapeAttrs } from './attrs'
import { paletteFor } from './palette'
import type { ShapeViewProps } from './views'

const f = (n: number) => Math.round(n * 100) / 100

/**
 * Gerader Pfeil mit Spitze (SVG) und optionaler Beschriftung in der Mitte. Die Enden kommen bei jedem Rendern aus
 * dem Editor (gebundene Enden aus den Ziel-Shapes); ShapesLayer rendert den Pfeil neu, wenn sich ein Ziel ändert.
 * Bewusst ohne `memo`: Die Grenze zieht ShapesLayer (inkl. der Ziel-Shapes).
 */
export function ArrowShape({ shape, editing, erasing }: ShapeViewProps<'arrow'>) {
	const editor = useBoard()
	const { color, size, richText } = shape.props
	const page = editor.getArrowTerminals(shape)
	const origin = getParentOrigin(shape.parentId, editor.frames)
	const start = { x: page.start.x - origin.x, y: page.start.y - origin.y }
	const end = { x: page.end.x - origin.x, y: page.end.y - origin.y }
	const sw = STROKE_WIDTHS[size] ?? STROKE_WIDTHS.m
	const dx = end.x - start.x
	const dy = end.y - start.y
	const length = Math.hypot(dx, dy)
	const head = Math.min(arrowHeadLength(size), length * 0.5)
	const ux = length > 0 ? dx / length : 1
	const uy = length > 0 ? dy / length : 0
	// Linie endet an der Basis der Spitze, damit die Spitze scharf bleibt.
	const base = { x: end.x - ux * head, y: end.y - uy * head }
	const half = head * 0.5
	const left = { x: base.x - uy * half, y: base.y + ux * half }
	const right = { x: base.x + uy * half, y: base.y - ux * half }
	const pad = arrowHeadLength(size) + sw
	const box = {
		x: Math.min(start.x, end.x) - pad,
		y: Math.min(start.y, end.y) - pad,
		w: Math.abs(dx) + 2 * pad,
		h: Math.abs(dy) + 2 * pad,
	}
	const solid = paletteFor(color).solid
	const showLabel = editing || !isRichTextEmpty(richText)
	const mid = { x: (start.x + end.x) / 2 - box.x, y: (start.y + end.y) / 2 - box.y }
	return (
		<div
			className="board-shape board-arrow"
			{...shapeAttrs(shape.id, false, erasing)}
			style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
		>
			<svg
				width={box.w}
				height={box.h}
				viewBox={`${f(box.x)} ${f(box.y)} ${f(box.w)} ${f(box.h)}`}
				aria-hidden="true"
			>
				<line
					x1={f(start.x)}
					y1={f(start.y)}
					x2={f(base.x)}
					y2={f(base.y)}
					stroke={solid}
					strokeWidth={sw}
					strokeLinecap="round"
				/>
				{length > 0 && (
					<polygon
						points={`${f(end.x)},${f(end.y)} ${f(left.x)},${f(left.y)} ${f(right.x)},${f(right.y)}`}
						fill={solid}
						stroke={solid}
						strokeWidth={sw}
						strokeLinejoin="round"
					/>
				)}
			</svg>
			{showLabel && (
				<div
					className="board-arrow-label"
					data-editing={editing ? '' : undefined}
					style={{ left: mid.x, top: mid.y, fontSize: ARROW_LABEL_SIZES[size] }}
				>
					{editing ? (
						<ArrowLabelEditor shape={shape} />
					) : (
						<RichText value={richText} className="board-arrow-text" />
					)}
				</div>
			)}
		</div>
	)
}

function ArrowLabelEditor({ shape }: { shape: ShapeOf<'arrow'> }) {
	const editor = useBoard()
	const onChange = useCallback(
		(richText: RichTextDoc) => editor.updateEditing({ props: { richText } }),
		[editor],
	)
	return (
		<RichTextEditor
			initial={shape.props.richText}
			className="board-arrow-text"
			onChange={onChange}
		/>
	)
}
