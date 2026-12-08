import { newTextProps, textOrigin } from '../../shapes/text'
import type { BoardEditor } from '../BoardEditor'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

/**
 * Text (T): Klick setzt einen leeren Text (erste Zeile mittig auf dem Klickpunkt) und startet sofort die
 * Bearbeitung; Klick auf einen vorhandenen Text bearbeitet diesen. Danach ist wieder die Auswahl aktiv. Bleibt der
 * Text leer, bleibt er mit Platzhalter stehen (auswählbar, löschbar). Erstellen und erster Text sind ein Undo-Schritt.
 */
class TextTool implements Tool {
	readonly id = 'text'
	readonly label = 'Text'
	readonly shortcut = 't'
	readonly edits = true
	readonly cursor = 'text'
	private down: BoardPointerEvent | null = null
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button === 0) this.down = e
	}

	onPointerUp() {
		const down = this.down
		this.down = null
		if (!down) return
		const { editor } = this
		const hit = editor.getShapeAt(down.pagePoint)
		if (hit?.type === 'text') {
			editor.setTool('select')
			editor.startEditing(hit.id)
			return
		}
		const { color, size } = editor.styles
		const origin = textOrigin(down.pagePoint, size)
		const id = editor.createShape({
			type: 'text',
			x: origin.x,
			y: origin.y,
			props: newTextProps(color, size),
		})
		if (!id) return
		editor.setTool('select')
		editor.startEditing(id, { markStop: false })
	}

	onCancel(): boolean {
		const active = this.down !== null
		this.down = null
		return active
	}

	/** Der Finger gehört dem Werkzeug wie die Maus (Ziehen setzt den Text am Startpunkt), nicht dem Bild. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.down = null
	}
}

export const createTextTool: ToolFactory = (editor) => new TextTool(editor)
