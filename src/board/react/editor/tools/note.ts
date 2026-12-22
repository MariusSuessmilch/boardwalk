import { t } from '../../../../i18n'
import type { BoardEditor } from '../BoardEditor'
import { DRAG_DISTANCE_PX } from '../constants'
import { Translation } from '../translate'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

type State =
	| { name: 'idle' }
	| { name: 'pointing'; id: string; down: BoardPointerEvent }
	| { name: 'translating'; id: string; translation: Translation }

/**
 * Note (N): Klick setzt eine Note mittig unter den Zeiger, Ziehen verschiebt sie gleich weiter. Beim Loslassen
 * geht es zurück zur Auswahl und die Note ist im Textmodus. Erstellen und erster Text sind ein Undo-Schritt.
 *
 * Notizblock (im Flyout am Notiz-Knopf, ohne Kürzel): setzt genauso einen Block ohne Vorlage; danach Auswahl mit dem
 * Block ausgewählt, ohne Textmodus (Vorlage per Doppelklick).
 */
class NoteTool implements Tool {
	readonly id: string
	readonly label: string
	readonly shortcut: string | undefined
	readonly edits = true
	readonly cursor = 'crosshair'
	private state: State = { name: 'idle' }
	private readonly editor: BoardEditor
	private readonly pad: boolean

	constructor(editor: BoardEditor, pad: boolean) {
		this.editor = editor
		this.pad = pad
		this.id = pad ? 'note-pad' : 'note'
		this.label = pad ? t('Note pad', 'Notizblock') : t('Note', 'Notiz')
		this.shortcut = pad ? undefined : 'n'
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0 || this.state.name !== 'idle') return
		const id = this.pad
			? this.editor.createNotePad(e.pagePoint)
			: this.editor.createNote(e.pagePoint)
		if (id) this.state = { name: 'pointing', id, down: e }
	}

	onPointerMove(e: BoardPointerEvent) {
		const state = this.state
		if (state.name === 'pointing') {
			const moved = Math.hypot(e.point.x - state.down.point.x, e.point.y - state.down.point.y)
			if (moved <= DRAG_DISTANCE_PX) return
			const translation = new Translation(this.editor, [state.id], state.down.pagePoint)
			this.state = { name: 'translating', id: state.id, translation }
		}
		if (this.state.name === 'translating') {
			this.state.translation.update(e.pagePoint, {
				snap: !(e.metaKey || e.ctrlKey),
				axisLock: e.shiftKey,
			})
		}
	}

	onPointerUp() {
		const state = this.state
		this.state = { name: 'idle' }
		if (state.name === 'idle') return
		if (state.name === 'translating') state.translation.end()
		this.editor.setTool('select')
		if (this.pad) this.editor.select([state.id])
		else this.editor.startEditing(state.id, { markStop: false })
	}

	onCancel(): boolean {
		const state = this.state
		this.state = { name: 'idle' }
		if (state.name === 'idle') return false
		if (state.name === 'translating') state.translation.cancel()
		this.editor.store.delete(state.id)
		return true
	}

	/** Ein Finger setzt und zieht die Note, statt das Bild zu verschieben. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.onCancel()
	}
}

export const createNoteTool: ToolFactory = (editor) => new NoteTool(editor, false)
export const createNotePadTool: ToolFactory = (editor) => new NoteTool(editor, true)
