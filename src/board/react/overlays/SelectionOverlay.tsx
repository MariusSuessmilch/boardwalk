import { t } from '../../../i18n'
import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { unionBoxes } from '../../core'
import type { AnyShape, Box } from '../../core'
import type { BoardEditor } from '../editor/BoardEditor'
import { useBoard, useEditorState, useShapesVersion } from '../editor/context'
import { HANDLES, handlePoint, isCorner } from '../editor/resize'
import { NOTE_PAD_SHEET_OFFSET } from '../shapes/note-pad'
import { EditLocks } from './EditLocks'

const boxStyle = (b: Box): CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h })

/**
 * Bedienhinweis am Notizblock (unter seinen Blättern): Ist er allein ausgewählt, was Ziehen dann tut; sonst, solange
 * der Mauszeiger über ihm steht, wie man abzieht und auswählt.
 */
function padHint(editor: BoardEditor, hovered: AnyShape | undefined) {
	const selected = editor.getSelectedShapes()
	const only = selected.length === 1 && selected[0].type === 'note-pad' ? selected[0] : undefined
	const pad = only ?? (hovered?.type === 'note-pad' ? hovered : undefined)
	if (!pad) return null
	const b = editor.getPageBounds(pad)
	return {
		left: b.x + b.w / 2,
		top: b.y + b.h + 2 * NOTE_PAD_SHEET_OFFSET * pad.props.scale,
		width: b.w,
		text: only
			? t(
					'Drag to move the pad · Double-click: edit the template',
					'Ziehen verschiebt den Block · Doppelklick: Vorlage bearbeiten',
				)
			: t(
					'Drag: pull off a note · Click: select the pad',
					'Ziehen: Notiz abziehen · Klick: Block auswählen',
				),
	}
}

/**
 * Auswahl, Hover, Griffe, Auswahlrahmen, Hilfslinien und Bearbeitungssperren der anderen (`EditLocks`) in der
 * Weltebene. Linien und Griffe behalten über `--inv-z` (1 / Zoom, direkt am Element gesetzt) ihre Bildschirmgröße;
 * die Kamera rendert hier nichts neu.
 */
export function SelectionOverlay() {
	const editor = useBoard()
	const ref = useRef<HTMLDivElement>(null)
	useShapesVersion()
	const selectedIds = useEditorState((s) => s.selectedIds)
	const selectedFrameIds = useEditorState((s) => s.selectedFrameIds)
	const hoveredId = useEditorState((s) => s.hoveredId)
	const editingId = useEditorState((s) => s.editingId)
	const brush = useEditorState((s) => s.brush)
	const snapLines = useEditorState((s) => s.snapLines)
	const toolId = useEditorState((s) => s.toolId)
	const readOnly = useEditorState((s) => s.readOnly)

	useLayoutEffect(() => {
		const el = ref.current
		if (!el) return
		const apply = (z: number) => el.style.setProperty('--inv-z', String(1 / z))
		apply(editor.camera.camera.z)
		return editor.camera.subscribe(({ z }) => apply(z))
	}, [editor])

	const boxes = editor.getSelectedShapes().map((s) => editor.getPageBounds(s))
	const bounds = unionBoxes(boxes)
	const hovered =
		hoveredId && !selectedIds.includes(hoveredId) ? editor.getShape(hoveredId) : undefined
	const showHandles = bounds && toolId === 'select' && !editingId && !readOnly
	const hint = toolId === 'select' && !editingId && !readOnly ? padHint(editor, hovered) : null

	return (
		<div ref={ref} className="board-overlay">
			<EditLocks />
			{hovered && <div className="board-hover" style={boxStyle(editor.getPageBounds(hovered))} />}
			{hint && (
				<div
					className="board-pad-hint"
					data-pad-hint=""
					style={{ left: hint.left, top: hint.top, '--pad-w': String(hint.width) } as CSSProperties}
				>
					{hint.text}
				</div>
			)}
			{editor.frames
				.filter((f) => selectedFrameIds.includes(f.id))
				.map((f) => (
					<div
						key={f.id}
						className="board-frame-selected"
						data-frame-selected={f.id}
						style={boxStyle(f)}
					/>
				))}
			{boxes.length > 1 &&
				boxes.map((b, i) => <div key={i} className="board-selection-item" style={boxStyle(b)} />)}
			{bounds && <div className="board-selection" style={boxStyle(bounds)} />}
			{showHandles &&
				HANDLES.filter(isCorner).map((h) => {
					const p = handlePoint(bounds, h)
					return (
						<div key={h} className="board-handle" data-handle={h} style={{ left: p.x, top: p.y }} />
					)
				})}
			{brush && <div className="board-brush" style={boxStyle(brush)} />}
			{snapLines.length > 0 && (
				<svg className="board-snap-lines" width="1" height="1" aria-hidden="true">
					{snapLines.map((l, i) => (
						<line
							key={i}
							x1={l.from.x}
							y1={l.from.y}
							x2={l.to.x}
							y2={l.to.y}
							vectorEffect="non-scaling-stroke"
						/>
					))}
				</svg>
			)}
		</div>
	)
}
