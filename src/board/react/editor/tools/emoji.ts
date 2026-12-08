import { emojiText } from '../../shapes/text'
import type { BoardEditor } from '../BoardEditor'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

/**
 * Emoji (Platzier-Modus, gestartet über das Emoji-Panel mit `startEmoji`): Das gewählte Emoji folgt als Vorschau dem
 * Zeiger (`EmojiPreview`), ein Klick oder Tippen aufs Board setzt es mit der Mitte genau auf den Punkt, ohne
 * Einrasten. Danach ist wieder die Auswahl aktiv und das Emoji ausgewählt (wie bei Notiz und Text: einmal setzen,
 * zurück zur Auswahl). Ein Undo-Schritt. Kein Tastenkürzel und kein eigener Knopf in der Leiste (das ist der
 * Emoji-Knopf).
 */
class EmojiTool implements Tool {
	readonly id = 'emoji'
	readonly label = 'Emoji'
	readonly edits = true
	readonly cursor = 'crosshair'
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
		const { editor } = this
		const { emoji } = editor.state
		if (!down || !emoji) return
		editor.createShape({ type: 'text', ...emojiText(emoji, down.pagePoint, editor.styles.color) })
		editor.setTool('select')
	}

	onCancel(): boolean {
		const active = this.down !== null
		this.down = null
		return active
	}

	/** Der Finger gehört dem Werkzeug wie die Maus (Ziehen setzt das Emoji am Startpunkt), nicht dem Bild. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.down = null
	}
}

export const createEmojiTool: ToolFactory = (editor) => new EmojiTool(editor)
