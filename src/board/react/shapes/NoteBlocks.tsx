import { memo } from 'react'
import { unionBoxes } from '../../core'
import type { Box, ShapeOf } from '../../core'
import { paletteFor } from './palette'

interface Props {
	notes: readonly ShapeOf<'note'>[]
	/** Shapes, die der Radierer löschen wird (blass) */
	erasing: ReadonlySet<string>
}

const finite = (v: number) => (Number.isFinite(v) ? v : 0)

function noteBox(note: ShapeOf<'note'>): Box {
	const { w, h, scale } = note.props
	return { x: finite(note.x), y: finite(note.y), w: finite(w * scale), h: finite(h * scale) }
}

/**
 * Winzige Notes (Übersicht) gebündelt in einem SVG je Ebene: ein Rechteck je Note in ihrer Farbe, ohne Text,
 * Schatten und Transform. Tausende einzelne Elemente kosten beim Verschieben in jedem Bild Compositor-Zeit
 * (Layerize), ein SVG mit Rechtecken nicht. Koordinaten wie die Notes selbst (Frame bzw. Seite).
 */
export const NoteBlocks = memo(
	function NoteBlocks({ notes, erasing }: Props) {
		const boxes = notes.map(noteBox)
		const b = unionBoxes(boxes)
		if (!b) return null
		return (
			<svg
				className="board-note-blocks"
				style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
				viewBox={`${b.x} ${b.y} ${b.w} ${b.h}`}
				aria-hidden="true"
			>
				{notes.map((note, i) => (
					<rect
						key={note.id}
						data-shape-id={note.id}
						x={boxes[i].x}
						y={boxes[i].y}
						width={boxes[i].w}
						height={boxes[i].h}
						fill={paletteFor(note.props.color).noteFill}
						opacity={erasing.has(note.id) ? 0.3 : undefined}
					/>
				))}
			</svg>
		)
	},
	(a, b) =>
		a.erasing === b.erasing &&
		a.notes.length === b.notes.length &&
		a.notes.every((note, i) => note === b.notes[i]),
)
