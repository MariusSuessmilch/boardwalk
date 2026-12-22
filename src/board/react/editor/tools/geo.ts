import { t } from '../../../../i18n'
import { getParentOrigin } from '../../../core'
import type { GeoKind } from '../../../core'
import { GEO_DEFAULT_SIZE, newGeoProps } from '../../shapes/geo'
import type { BoardEditor } from '../BoardEditor'
import { DRAG_DISTANCE_PX } from '../constants'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

const META: Record<GeoKind, { label: string; shortcut: string }> = {
	rectangle: { label: t('Rectangle', 'Rechteck'), shortcut: 'r' },
	ellipse: { label: 'Ellipse', shortcut: 'o' },
}

/**
 * Rechteck (R) / Ellipse (O): Ziehen spannt die Form auf (Shift = Quadrat/Kreis), ein Klick setzt sie in
 * Standardgröße mittig unter den Zeiger. Danach ist die Form ausgewählt und die Auswahl aktiv; Doppelklick schreibt
 * Text hinein.
 */
class GeoTool implements Tool {
	readonly id: GeoKind
	readonly label: string
	readonly shortcut: string
	readonly edits = true
	readonly cursor = 'crosshair'
	private state: { down: BoardPointerEvent; id: string | null } | null = null
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor, kind: GeoKind) {
		this.editor = editor
		this.id = kind
		this.label = META[kind].label
		this.shortcut = META[kind].shortcut
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0 || this.state) return
		this.state = { down: e, id: null }
	}

	onPointerMove(e: BoardPointerEvent) {
		const state = this.state
		if (!state) return
		const { editor } = this
		if (!state.id) {
			const moved = Math.hypot(e.point.x - state.down.point.x, e.point.y - state.down.point.y)
			if (moved <= DRAG_DISTANCE_PX) return
			const { color, size, fill } = editor.styles
			const { x, y } = state.down.pagePoint
			state.id = editor.createShape(
				{ type: 'geo', x, y, props: newGeoProps(this.id, 1, 1, color, size, fill) },
				{ select: false },
			)
			if (!state.id) {
				this.state = null
				return
			}
		}
		const shape = editor.getShape(state.id)
		if (!shape) {
			this.state = null
			return
		}
		const a = state.down.pagePoint
		let dx = e.pagePoint.x - a.x
		let dy = e.pagePoint.y - a.y
		if (e.shiftKey) {
			const side = Math.max(Math.abs(dx), Math.abs(dy))
			dx = (dx < 0 ? -1 : 1) * side
			dy = (dy < 0 ? -1 : 1) * side
		}
		const parent = getParentOrigin(shape.parentId, editor.frames)
		// Vorschau: lokal jedes Bild, im Store gedrosselt, Endstand beim Loslassen.
		const patch = {
			x: Math.min(a.x, a.x + dx) - parent.x,
			y: Math.min(a.y, a.y + dy) - parent.y,
			props: { w: Math.max(1, Math.abs(dx)), h: Math.max(1, Math.abs(dy)) },
		}
		editor.setPreview(new Map([[state.id, patch]]))
	}

	onPointerUp() {
		const state = this.state
		this.state = null
		if (!state) return
		const { editor } = this
		let id = state.id
		if (id) {
			editor.commitPreview()
			editor.assignParents([id])
		} else {
			const { color, size, fill } = editor.styles
			const s = GEO_DEFAULT_SIZE
			const p = state.down.pagePoint
			id = editor.createShape({
				type: 'geo',
				x: p.x - s / 2,
				y: p.y - s / 2,
				props: newGeoProps(this.id, s, s, color, size, fill),
			})
		}
		if (!id) return
		editor.setTool('select')
		editor.select([id])
	}

	onCancel(): boolean {
		const state = this.state
		this.state = null
		if (!state) return false
		if (state.id) {
			this.editor.discardPreview()
			this.editor.store.delete(state.id)
		}
		return true
	}

	/** Ein Finger spannt die Form auf, statt das Bild zu verschieben. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.onCancel()
	}
}

export const createRectangleTool: ToolFactory = (editor) => new GeoTool(editor, 'rectangle')
export const createEllipseTool: ToolFactory = (editor) => new GeoTool(editor, 'ellipse')
