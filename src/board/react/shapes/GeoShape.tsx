import { memo, useCallback } from 'react'
import { STROKE_WIDTHS } from '../../core'
import type { RichText as RichTextDoc, ShapeOf } from '../../core'
import { useBoard } from '../editor/context'
import { isRichTextEmpty } from '../richtext/doc'
import { RichText } from '../richtext/RichText'
import { RichTextEditor } from '../richtext/RichTextEditor'
import { shapeAttrs } from './attrs'
import { GEO_LABEL_SIZES, GEO_PADDING } from './geo'
import { paletteFor } from './palette'
import type { ShapeViewProps } from './views'

const DARK = '#212121'

/** Rechteck oder Ellipse (SVG) mit Füllung keine/halb/voll und mittigem Text. */
export const GeoShape = memo(function GeoShape({ shape, editing, erasing }: ShapeViewProps<'geo'>) {
	const { geo, w, h, color, fill, size, richText } = shape.props
	const colors = paletteFor(color)
	const sw = STROKE_WIDTHS[size] ?? STROKE_WIDTHS.m
	const fillColor = fill === 'solid' ? colors.solid : fill === 'semi' ? colors.noteFill : 'none'
	const textColor = fill === 'solid' && color === 'black' ? '#fff' : DARK
	const outline = {
		fill: fillColor,
		stroke: colors.solid,
		strokeWidth: sw,
	}
	return (
		<div
			className="board-shape board-geo"
			{...shapeAttrs(shape.id, editing, erasing)}
			style={{ left: shape.x, top: shape.y, width: w, height: h }}
		>
			<svg className="board-geo-svg" width={w} height={h} aria-hidden="true">
				{geo === 'ellipse' ? (
					<ellipse
						cx={w / 2}
						cy={h / 2}
						rx={Math.max(0, (w - sw) / 2)}
						ry={Math.max(0, (h - sw) / 2)}
						{...outline}
					/>
				) : (
					<rect
						x={sw / 2}
						y={sw / 2}
						width={Math.max(0, w - sw)}
						height={Math.max(0, h - sw)}
						rx={sw}
						{...outline}
					/>
				)}
			</svg>
			{(editing || !isRichTextEmpty(richText)) && (
				<div
					className="board-geo-label"
					style={{ fontSize: GEO_LABEL_SIZES[size], padding: GEO_PADDING, color: textColor }}
				>
					{editing ? (
						<GeoEditor shape={shape} />
					) : (
						<RichText value={richText} className="board-geo-text" />
					)}
				</div>
			)}
		</div>
	)
})

function GeoEditor({ shape }: { shape: ShapeOf<'geo'> }) {
	const editor = useBoard()
	const { h } = shape.props
	const onChange = useCallback(
		(richText: RichTextDoc, height: number) => {
			// Passt der Text nicht mehr hinein, wächst die Form nach unten.
			const needed = Math.ceil(height + 2 * GEO_PADDING)
			editor.updateEditing({ props: needed > h ? { richText, h: needed } : { richText } })
		},
		[editor, h],
	)
	return (
		<RichTextEditor initial={shape.props.richText} className="board-geo-text" onChange={onChange} />
	)
}
