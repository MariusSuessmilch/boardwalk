import { t } from '../../../../i18n'
import type { Vec } from '../../../core'
import type { BoardEditor } from '../BoardEditor'
import { ERASER_STEP_PX } from '../constants'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

/** Kreis als Zeiger (wie ein Radiergummi), Mitte als Hotspot. */
const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6" fill="#fff" stroke="#212121" stroke-width="1.5"/></svg>',
)}") 8 8, crosshair`

/**
 * Radierer (E): Alle Arbeits-Shapes, die die Zeigerbahn berührt (bei ungefüllten Formen nur der Rand), werden blass
 * markiert und beim Loslassen in einem Undo-Schritt gelöscht. Escape bricht ab. Folien und Frames sind keine
 * Shapes und bleiben unberührt.
 */
class EraserTool implements Tool {
	readonly id = 'eraser'
	readonly label = t('Eraser', 'Radierer')
	readonly shortcut = 'e'
	readonly edits = true
	readonly cursor = ERASER_CURSOR
	private erasing: Set<string> | null = null
	private last: Vec | null = null
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0 || this.erasing) return
		this.erasing = new Set()
		this.last = e.pagePoint
		this.collect([e.pagePoint])
	}

	onPointerMove(e: BoardPointerEvent) {
		const last = this.last
		if (!this.erasing || !last) return
		// Schnelle Bewegungen: Strecke in kleinen Schritten abtasten.
		const step = ERASER_STEP_PX / this.editor.zoom
		const distance = Math.hypot(e.pagePoint.x - last.x, e.pagePoint.y - last.y)
		const n = Math.max(1, Math.ceil(distance / step))
		const samples: Vec[] = []
		for (let i = 1; i <= n; i++) {
			samples.push({
				x: last.x + ((e.pagePoint.x - last.x) * i) / n,
				y: last.y + ((e.pagePoint.y - last.y) * i) / n,
			})
		}
		this.last = e.pagePoint
		this.collect(samples)
	}

	onPointerUp() {
		const ids = [...(this.erasing ?? [])]
		this.reset()
		this.editor.deleteShapes(ids)
	}

	onCancel(): boolean {
		const active = this.erasing !== null
		this.reset()
		return active
	}

	/** Ein Finger radiert, statt das Bild zu verschieben. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.reset()
	}

	private collect(points: readonly Vec[]) {
		const erasing = this.erasing
		if (!erasing) return
		for (const p of points) {
			for (const s of this.editor.getShapesAt(p, { hollow: false })) erasing.add(s.id)
		}
		this.editor.setErasing([...erasing])
	}

	private reset() {
		this.erasing = null
		this.last = null
		this.editor.setErasing([])
	}
}

export const createEraserTool: ToolFactory = (editor) => new EraserTool(editor)
