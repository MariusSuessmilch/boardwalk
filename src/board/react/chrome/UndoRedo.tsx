import { useBoard, useEditorState, useShapesVersion } from '../editor/context'
import { RedoIcon, UndoIcon } from './icons'
import { t } from '../../../i18n'

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

/**
 * Rückgängig/Wiederholen als eigenes kleines Panel unter der Werkzeugleiste (wie auf Miro). Der Zustand der
 * Knöpfe folgt dem Arbeitsinhalt: jede Änderung (auch Undo selbst) ist eine Store-Transaktion.
 */
export function UndoRedo() {
	const editor = useBoard()
	useShapesVersion()
	const readOnly = useEditorState((s) => s.readOnly)
	const canUndo = !readOnly && (editor.history?.canUndo() ?? false)
	const canRedo = !readOnly && (editor.history?.canRedo() ?? false)

	return (
		<div
			className="board-undo ui-panel ui-panel-col"
			role="toolbar"
			aria-label={t('History', 'Verlauf')}
		>
			<button
				type="button"
				className="ui-btn"
				data-undo=""
				aria-label={t('Undo', 'Rückgängig')}
				title={t('Undo (Cmd/Ctrl+Z)', 'Rückgängig (Cmd/Strg+Z)')}
				disabled={!canUndo}
				onPointerDown={keepFocus}
				onClick={() => editor.undo()}
			>
				<UndoIcon />
			</button>
			<button
				type="button"
				className="ui-btn"
				data-redo=""
				aria-label={t('Redo', 'Wiederholen')}
				title={t('Redo (Cmd/Ctrl+⇧Z)', 'Wiederholen (Cmd/Strg+⇧Z)')}
				disabled={!canRedo}
				onPointerDown={keepFocus}
				onClick={() => editor.redo()}
			>
				<RedoIcon />
			</button>
		</div>
	)
}
