import { t } from '../../../../i18n'
import type { Vec } from '../../../core'
import type { BoardEditor } from '../BoardEditor'
import { DRAW_MIN_STEP_PX, DRAW_SYNC_MS } from '../constants'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

interface Stroke {
	id: string
	/** Seitenpunkt des Strich-Anfangs = Position der Shape (Punkte sind relativ dazu) */
	origin: Vec
	points: number[]
	/** letzter übernommener Punkt (Bildschirm) */
	last: Vec
	/** mit dem Finger gezeichnet: Ein Abbruch verwirft den Strich */
	touch: boolean
}

/**
 * Stift (D): Ziehen zeichnet einen Freihand-Strich. Die Shape entsteht beim Aufsetzen; die Punkte sammelt das
 * Werkzeug lokal und zeigt sie sofort (flüchtiger Editor-Zustand), in den Store (und damit zu den anderen) gehen sie
 * gedrosselt alle DRAW_SYNC_MS und vollständig beim Loslassen. Das Werkzeug bleibt aktiv.
 */
class DrawTool implements Tool {
	readonly id = 'draw'
	readonly label = t('Pen', 'Stift')
	readonly shortcut = 'd'
	readonly edits = true
	readonly cursor = 'crosshair'
	private stroke: Stroke | null = null
	private timer: ReturnType<typeof setTimeout> | null = null
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0 || this.stroke) return
		const { editor } = this
		const { color, size } = editor.styles
		const id = editor.createShape(
			{
				type: 'draw',
				x: e.pagePoint.x,
				y: e.pagePoint.y,
				props: { points: [0, 0], color, size, isComplete: false },
			},
			{ select: false },
		)
		if (!id) return
		this.stroke = {
			id,
			origin: e.pagePoint,
			points: [0, 0],
			last: e.point,
			touch: e.pointerType === 'touch',
		}
		editor.setLiveDraw({ id, points: [0, 0] })
	}

	onPointerMove(e: BoardPointerEvent) {
		const stroke = this.stroke
		if (!stroke) return
		if (!this.editor.getShape(stroke.id)) {
			// fremd gelöscht oder Dokument gewechselt
			this.reset()
			return
		}
		if (Math.hypot(e.point.x - stroke.last.x, e.point.y - stroke.last.y) < DRAW_MIN_STEP_PX) return
		stroke.last = e.point
		stroke.points.push(e.pagePoint.x - stroke.origin.x, e.pagePoint.y - stroke.origin.y)
		this.editor.setLiveDraw({ id: stroke.id, points: stroke.points.slice() })
		this.timer ??= setTimeout(() => {
			this.timer = null
			this.write(false)
		}, DRAW_SYNC_MS)
	}

	onPointerUp() {
		this.finish()
	}

	/**
	 * Abbruch (Escape, pointercancel, Fenster verloren): Mit Maus und Stift bleibt das Gezeichnete. Ein Finger-Strich
	 * wird verworfen, z. B. wenn ein zweiter Finger zum Schwenken/Zoomen dazukommt (kein halber Strich).
	 */
	onCancel(): boolean {
		return this.stroke?.touch ? this.discard() : this.finish()
	}

	/** Ein Finger zeichnet, statt das Bild zu verschieben. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.finish()
	}

	/** Strich abschließen (auch bei Abbruch: Gezeichnetes bleibt). */
	private finish(): boolean {
		const stroke = this.stroke
		if (!stroke) return false
		this.write(true)
		this.editor.assignParents([stroke.id])
		this.reset()
		return true
	}

	/** Strich verwerfen; im selben Undo-Schritt wie sein Anlegen, also bleibt nichts zurück. */
	private discard(): boolean {
		const stroke = this.stroke
		if (!stroke) return false
		this.reset()
		this.editor.store.delete(stroke.id)
		return true
	}

	private write(complete: boolean) {
		const stroke = this.stroke
		if (!stroke) return
		this.editor.store.update(stroke.id, {
			props: { points: stroke.points.slice(), isComplete: complete },
		})
	}

	private reset() {
		if (this.timer) clearTimeout(this.timer)
		this.timer = null
		this.stroke = null
		this.editor.setLiveDraw(null)
	}
}

export const createDrawTool: ToolFactory = (editor) => new DrawTool(editor)
