import type { BoardEditor } from '../BoardEditor'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

/**
 * Laser (K, nur Trainer/Freelancer): Solange die Maustaste gedrückt ist, entsteht eine kurz sichtbare Spur. Die
 * Punkte gehen über die Presence an die anderen (dort verblassend gezeichnet), nichts landet im Store.
 */
class LaserTool implements Tool {
	readonly id = 'laser'
	readonly label = 'Laser'
	readonly shortcut = 'k'
	readonly staffOnly = true
	readonly cursor = 'crosshair'
	private active = false
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0) return
		this.active = true
		this.editor.addLaserPoint(e.pagePoint)
	}

	onPointerMove(e: BoardPointerEvent) {
		if (this.active) this.editor.addLaserPoint(e.pagePoint)
	}

	onPointerUp() {
		this.active = false
	}

	onCancel(): boolean {
		const active = this.active
		this.active = false
		return active
	}

	/** Ein Finger zeigt mit dem Laser, statt das Bild zu verschieben. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.active = false
	}
}

export const createLaserTool: ToolFactory = (editor) => new LaserTool(editor)
