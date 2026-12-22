import { t } from '../../../i18n'
import { useLayoutEffect, useRef } from 'react'
import { pageToScreen } from '../../core'
import { DuplicateIcon, TrashIcon } from '../chrome/icons'
import type { StyleKey } from '../editor/BoardEditor'
import { useBoard, useEditorState, useShapesVersion } from '../editor/context'
import { getShapeDef } from '../shapes/defs'
import { followCamera } from './follow'
import { StyleControls } from './StyleControls'

/** Abstand der Leiste über der Auswahl (px) und Mindestabstand zum oberen Rand (unter den Kopf-Panels). */
const GAP = 12
const EDGE = 72

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

/**
 * Kontext-Leiste über der Auswahl (wie auf Miro): Farbe, Größe, Füllung als Chips mit Palette, dazu Duplizieren
 * und Löschen. Nicht im Editiermodus (dort steht die Text-Toolbar). Die Lage folgt Kamera und Shapes direkt am DOM.
 */
export function SelectionToolbar() {
	const editor = useBoard()
	useShapesVersion()
	const selectedIds = useEditorState((s) => s.selectedIds)
	const editingId = useEditorState((s) => s.editingId)
	const toolId = useEditorState((s) => s.toolId)
	const readOnly = useEditorState((s) => s.readOnly)
	const ref = useRef<HTMLDivElement>(null)

	const selected = editor.getSelectedShapes()
	const keys = new Set<StyleKey>(selected.flatMap((s) => getShapeDef(s)?.styles ?? []))
	const visible = selected.length > 0 && !editingId && toolId === 'select' && !readOnly
	const bounds = visible ? editor.getSelectionBounds() : undefined

	// Über der Auswahl, bei zu wenig Platz darunter.
	useLayoutEffect(() => {
		const el = ref.current
		if (!el || !bounds) return
		return followCamera(el, editor.camera, (h) => {
			const camera = editor.camera.camera
			const top = pageToScreen(camera, { x: bounds.x + bounds.w / 2, y: bounds.y })
			const bottom = pageToScreen(camera, { x: 0, y: bounds.y + bounds.h }).y
			const y = top.y - GAP - h >= EDGE ? top.y - GAP - h : bottom + GAP
			return `translate(${Math.round(top.x)}px, ${Math.round(y)}px) translateX(-50%)`
		})
	})

	if (!visible || !bounds) return null
	const notes = selected.every((s) => s.type === 'note' || s.type === 'note-pad')
	const count = selectedIds.length

	return (
		<div
			ref={ref}
			className="board-context-bar"
			role="toolbar"
			aria-label={t('Selection', 'Auswahl')}
			data-selection-toolbar=""
			onPointerDown={keepFocus}
			onMouseDown={keepFocus}
		>
			{keys.size > 0 && (
				<>
					<StyleControls shapes={selected} keys={keys} notes={notes} variant="compact" />
					<span className="ui-sep" />
				</>
			)}
			<button
				type="button"
				className="ui-btn"
				data-action="duplicate"
				aria-label={t('Duplicate', 'Duplizieren')}
				title={
					t('Duplicate (Cmd/Ctrl+D)', 'Duplizieren (Cmd/Strg+D)') +
					(count > 1 ? ` · ${t(`${count} shapes`, `${count} Shapes`)}` : '')
				}
				onClick={() => editor.duplicateSelected()}
			>
				<DuplicateIcon />
			</button>
			<button
				type="button"
				className="ui-btn"
				data-action="delete"
				aria-label={t('Delete', 'Löschen')}
				title={
					t('Delete (Del)', 'Löschen (Entf)') +
					(count > 1 ? ` · ${t(`${count} shapes`, `${count} Shapes`)}` : '')
				}
				onClick={() => editor.deleteSelected()}
			>
				<TrashIcon />
			</button>
		</div>
	)
}
