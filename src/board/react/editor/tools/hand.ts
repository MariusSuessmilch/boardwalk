import { pan } from '../../../core'
import type { Vec } from '../../../core'
import type { BoardEditor } from '../BoardEditor'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

/** Hand (H): Ziehen verschiebt den Bildausschnitt. */
class HandTool implements Tool {
	readonly id = 'hand'
	readonly label = 'Hand'
	readonly shortcut = 'h'
	readonly cursor = 'grab'
	private last: Vec | null = null
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0) return
		this.last = e.point
		this.editor.setCursor('grabbing')
	}

	onPointerMove(e: BoardPointerEvent) {
		const last = this.last
		if (!last) return
		this.last = e.point
		this.editor.camera.update((c) => pan(c, { x: e.point.x - last.x, y: e.point.y - last.y }))
	}

	onPointerUp() {
		this.onCancel()
	}

	onExit() {
		this.onCancel()
	}

	onCancel(): boolean {
		const active = this.last !== null
		this.last = null
		this.editor.setCursor(null)
		return active
	}
}

export const createHandTool: ToolFactory = (editor) => new HandTool(editor)
