import { t } from '../../../../i18n'
import { arrowTerminalAt, getShapePagePosition, isArrowBinding } from '../../../core'
import type { AnyShape, Vec } from '../../../core'
import { emptyDoc } from '../../richtext/doc'
import type { BoardEditor } from '../BoardEditor'
import { ARROW_MIN_LENGTH_PX, DRAG_DISTANCE_PX } from '../constants'
import type { BoardPointerEvent, Tool, ToolFactory } from '../types'

interface State {
	down: BoardPointerEvent
	startTarget: AnyShape | undefined
	id: string | null
}

/**
 * Pfeil (A): Ziehen zeichnet einen geraden Pfeil. Beginnt oder endet er über einer Shape, dockt das Ende an
 * (läuft auf deren Mitte zu, endet am Rand) und folgt ihr beim Verschieben. Kurze Pfeile ohne Andocken werden
 * verworfen. Danach ist der Pfeil ausgewählt und die Auswahl aktiv.
 */
class ArrowTool implements Tool {
	readonly id = 'arrow'
	readonly label = t('Arrow', 'Pfeil')
	readonly shortcut = 'a'
	readonly edits = true
	readonly cursor = 'crosshair'
	private state: State | null = null
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	/** Andock-Ziel am Punkt: oberste Shape, die kein Pfeil ist (Rand vor dem Inneren ungefüllter Formen). */
	private targetAt(point: Vec, exclude?: string): AnyShape | undefined {
		const ok = (s: AnyShape) => s.type !== 'arrow' && s.id !== exclude
		const solid = this.editor.getShapesAt(point, { hollow: false }).filter(ok)
		const candidates = solid.length > 0 ? solid : this.editor.getShapesAt(point).filter(ok)
		return candidates[candidates.length - 1]
	}

	onPointerDown(e: BoardPointerEvent) {
		if (e.button !== 0 || this.state) return
		this.state = { down: e, startTarget: this.targetAt(e.pagePoint), id: null }
	}

	onPointerMove(e: BoardPointerEvent) {
		const { editor } = this
		const state = this.state
		if (!state) {
			editor.setHovered(this.targetAt(e.pagePoint)?.id ?? null)
			return
		}
		if (!state.id) {
			const moved = Math.hypot(e.point.x - state.down.point.x, e.point.y - state.down.point.y)
			if (moved <= DRAG_DISTANCE_PX) return
			const origin = state.down.pagePoint
			const { color, size } = editor.styles
			state.id = editor.createShape(
				{
					type: 'arrow',
					x: origin.x,
					y: origin.y,
					props: {
						start: arrowTerminalAt(state.startTarget, origin, origin),
						end: { x: 0, y: 0 },
						color,
						size,
						richText: emptyDoc(),
					},
				},
				{ select: false },
			)
			if (!state.id) {
				this.state = null
				return
			}
		}
		const arrow = editor.getShape(state.id)
		if (!arrow) {
			this.state = null
			return
		}
		const target = this.targetAt(e.pagePoint, state.startTarget?.id)
		editor.setHovered(target?.id ?? null)
		const origin = getShapePagePosition(arrow, editor.frames)
		// Vorschau: lokal jedes Bild, im Store gedrosselt, Endstand beim Loslassen.
		const end = arrowTerminalAt(target, e.pagePoint, origin)
		editor.setPreview(new Map([[state.id, { props: { end } }]]))
	}

	onPointerUp() {
		const { editor } = this
		const state = this.state
		this.state = null
		editor.setHovered(null)
		if (!state?.id) return
		editor.commitPreview()
		const arrow = editor.getShape(state.id)
		if (arrow?.type !== 'arrow') return
		const { start, end } = editor.getArrowTerminals(arrow)
		const short = Math.hypot(end.x - start.x, end.y - start.y) * editor.zoom < ARROW_MIN_LENGTH_PX
		if (short && !isArrowBinding(arrow.props.start) && !isArrowBinding(arrow.props.end)) {
			editor.store.delete(arrow.id)
			return
		}
		editor.assignParents([arrow.id])
		editor.setTool('select')
		editor.select([arrow.id])
	}

	onCancel(): boolean {
		const state = this.state
		this.state = null
		this.editor.setHovered(null)
		if (!state) return false
		if (state.id) {
			this.editor.discardPreview()
			this.editor.store.delete(state.id)
		}
		return true
	}

	/** Ein Finger zieht den Pfeil, statt das Bild zu verschieben. */
	claimsTouch(): boolean {
		return true
	}

	onExit() {
		this.onCancel()
	}
}

export const createArrowTool: ToolFactory = (editor) => new ArrowTool(editor)
