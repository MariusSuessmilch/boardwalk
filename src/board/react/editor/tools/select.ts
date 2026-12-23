import { t } from '../../../../i18n'
import { boxContains, boxContainsPoint, getFrameAt } from '../../../core'
import type { AnyShape, Box } from '../../../core'
import { getShapeDef } from '../../shapes/defs'
import type { BoardEditor } from '../BoardEditor'
import { DRAG_DISTANCE_PX } from '../constants'
import { getHandleAt, handleCursor, Resize } from '../resize'
import { Translation } from '../translate'
import type { BoardPointerEvent, KeyInput, ResizeHandle, Tool, ToolFactory } from '../types'

type State =
	| { name: 'idle' }
	| {
			name: 'pointing'
			down: BoardPointerEvent
			/** Klick ins Leere (Folie oder Seite): Ziehen startet den Auswahlrahmen */
			onCanvas: boolean
			/** Beim Loslassen ohne Ziehen: aus der Auswahl nehmen (Shift-Klick auf Ausgewähltes) */
			deselectOnUp?: string
			/** Beim Loslassen ohne Ziehen: nur diese Shape auswählen (Klick in Mehrfachauswahl) */
			selectOnlyOnUp?: string
			/** Klick in den Rahmen einer Mehrfachauswahl neben die Shapes: Loslassen hebt auf */
			clearOnUp?: boolean
	  }
	| { name: 'pointing_handle'; down: BoardPointerEvent; handle: ResizeHandle }
	/** Auf einem nicht ausgewählten Notizblock gedrückt: Ziehen zieht eine Note ab, Loslassen wählt den Block aus */
	| { name: 'pointing_pad'; down: BoardPointerEvent; padId: string }
	/** Abgezogene Note folgt dem Zeiger */
	| { name: 'pulling'; down: BoardPointerEvent; noteId: string; translation: Translation }
	| { name: 'translating'; translation: Translation }
	| { name: 'resizing'; resize: Resize }
	| {
			name: 'brushing'
			down: BoardPointerEvent
			initial: readonly string[]
			/** Folienauswahl vor dem Rahmen (Shift: wird ergänzt; Abbruch stellt sie wieder her) */
			initialFrames: readonly string[]
	  }

function dragged(a: BoardPointerEvent, b: BoardPointerEvent): boolean {
	return Math.hypot(b.point.x - a.point.x, b.point.y - a.point.y) > DRAG_DISTANCE_PX
}

function boxFrom(a: { x: number; y: number }, b: { x: number; y: number }): Box {
	return {
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		w: Math.abs(b.x - a.x),
		h: Math.abs(b.y - a.y),
	}
}

/** Notizblock, von dem Ziehen eine Note abzieht: nicht ausgewählt, ohne Shift, mit Schreibrecht. */
function pullablePad(editor: BoardEditor, hit: AnyShape | undefined, e: BoardPointerEvent) {
	return (
		hit?.type === 'note-pad' &&
		!e.shiftKey &&
		!editor.state.readOnly &&
		!editor.state.selectedIds.includes(hit.id)
	)
}

/**
 * Auswahl (V): Klick, Shift-Klick, Auswahlrahmen, Verschieben mit Einrasten, Skalieren über 8 Griffe,
 * Doppelklick startet die Textbearbeitung. Folien sind keine Shapes; nur Staff wählt sie, getrennt von den Shapes
 * (`selectedFrameIds`): Ein Klick auf eine freie Stelle einer Folie wählt genau sie aus, Shift-Klick schaltet sie um,
 * der Auswahlrahmen nimmt die vollständig umschlossenen Folien mit. Verschoben, gelöscht oder kopiert werden sie nie.
 *
 * Notizblock: Ziehen auf einem nicht ausgewählten Block zieht eine neue Note ab (sie folgt dem Zeiger, danach ist sie
 * ausgewählt), ein Klick ohne Ziehen wählt den Block aus. Ein ausgewählter Block (auch in einer Mehrfachauswahl)
 * verschiebt sich beim Ziehen wie jede Shape; Shift-Klick und Auswahlrahmen wie gewohnt. Mit dem Finger ebenso
 * (`claimsTouch`: Ein Finger auf einem Block verschiebt nicht das Bild).
 *
 * Finger: Verschieben und Skalieren nur, was schon ausgewählt ist (siehe `claimsTouch`), sonst schwenkt er.
 */
class SelectTool implements Tool {
	readonly id = 'select'
	readonly label = t('Select', 'Auswahl')
	readonly shortcut = 'v'
	readonly cursor = 'default'
	private state: State = { name: 'idle' }
	private readonly editor: BoardEditor

	constructor(editor: BoardEditor) {
		this.editor = editor
	}

	onExit() {
		this.cancel()
	}

	onPointerDown(e: BoardPointerEvent) {
		const { editor } = this
		if (e.button !== 0 || this.state.name !== 'idle') return
		const handle = editor.state.readOnly ? null : getHandleAt(editor, e.point)
		if (handle) {
			this.state = { name: 'pointing_handle', down: e, handle }
			return
		}
		const selected = editor.state.selectedIds
		const hit = editor.getShapeAt(e.pagePoint)
		if (hit && pullablePad(editor, hit, e)) {
			editor.setHovered(null)
			this.state = { name: 'pointing_pad', down: e, padId: hit.id }
			return
		}
		if (hit) {
			const isSelected = selected.includes(hit.id)
			if (e.shiftKey) {
				if (isSelected) {
					this.state = { name: 'pointing', down: e, onCanvas: false, deselectOnUp: hit.id }
					return
				}
				editor.select([...selected, hit.id])
			} else if (!isSelected) {
				editor.select([hit.id])
				editor.selectFrames([])
			} else if (selected.length > 1) {
				this.state = { name: 'pointing', down: e, onCanvas: false, selectOnlyOnUp: hit.id }
				return
			}
			this.state = { name: 'pointing', down: e, onCanvas: false }
			return
		}
		const bounds = editor.getSelectionBounds()
		if (selected.length > 1 && bounds && !e.shiftKey && boxContainsPoint(bounds, e.pagePoint)) {
			this.state = { name: 'pointing', down: e, onCanvas: false, clearOnUp: true }
			return
		}
		if (!e.shiftKey) editor.selectNone()
		this.state = { name: 'pointing', down: e, onCanvas: true }
	}

	onPointerMove(e: BoardPointerEvent) {
		const { editor } = this
		const state = this.state
		switch (state.name) {
			case 'idle': {
				const handle = editor.state.readOnly ? null : getHandleAt(editor, e.point)
				const hit = handle ? undefined : editor.getShapeAt(e.pagePoint)
				editor.setCursor(
					handle ? handleCursor(handle) : pullablePad(editor, hit, e) ? 'grab' : null,
				)
				editor.setHovered(hit?.id ?? null)
				return
			}
			case 'pointing_pad': {
				if (!dragged(state.down, e)) return
				const noteId = editor.pullFromPad(state.padId)
				if (!noteId) {
					this.state = { name: 'idle' }
					return
				}
				const translation = new Translation(editor, [noteId], state.down.pagePoint)
				this.state = { name: 'pulling', down: state.down, noteId, translation }
				editor.setCursor('grabbing')
				this.onPointerMove(e)
				return
			}
			case 'pointing': {
				if (!dragged(state.down, e)) return
				if (state.onCanvas) {
					const initial = state.down.shiftKey ? editor.state.selectedIds : []
					const initialFrames = state.down.shiftKey ? editor.state.selectedFrameIds : []
					this.state = { name: 'brushing', down: state.down, initial, initialFrames }
					editor.setHovered(null)
					this.onPointerMove(e)
					return
				}
				if (editor.state.readOnly || editor.state.selectedIds.length === 0) return
				editor.history.markStop()
				editor.setHovered(null)
				const translation = new Translation(editor, editor.state.selectedIds, state.down.pagePoint)
				this.state = { name: 'translating', translation }
				this.onPointerMove(e)
				return
			}
			case 'pointing_handle': {
				if (!dragged(state.down, e)) return
				editor.history.markStop()
				const resize = new Resize(
					editor,
					editor.state.selectedIds,
					state.handle,
					state.down.pagePoint,
				)
				this.state = { name: 'resizing', resize }
				editor.setCursor(handleCursor(state.handle))
				this.onPointerMove(e)
				return
			}
			case 'pulling':
			case 'translating':
				state.translation.update(e.pagePoint, {
					snap: !(e.metaKey || e.ctrlKey),
					axisLock: e.shiftKey,
				})
				return
			case 'resizing':
				state.resize.update(e.pagePoint, { shift: e.shiftKey })
				return
			case 'brushing': {
				const brush = boxFrom(state.down.pagePoint, e.pagePoint)
				editor.setBrush(brush)
				const hits = editor.getShapeIdsInBox(brush)
				editor.select([...state.initial, ...hits.filter((id) => !state.initial.includes(id))])
				// Folien zählen nur, wenn sie ganz im Rahmen liegen
				const framesIn = editor.frames.filter((f) => boxContains(brush, f)).map((f) => f.id)
				editor.selectFrames([
					...state.initialFrames,
					...framesIn.filter((id) => !state.initialFrames.includes(id)),
				])
				return
			}
		}
	}

	onPointerUp() {
		const { editor } = this
		const state = this.state
		this.state = { name: 'idle' }
		switch (state.name) {
			case 'pointing_pad':
				editor.select([state.padId])
				editor.selectFrames([])
				return
			case 'pulling': {
				state.translation.end()
				editor.setCursor(null)
				return
			}
			case 'pointing':
				if (state.deselectOnUp) {
					editor.select(editor.state.selectedIds.filter((id) => id !== state.deselectOnUp))
				} else if (state.selectOnlyOnUp) {
					editor.select([state.selectOnlyOnUp])
				} else if (state.clearOnUp) {
					editor.selectNone()
				} else if (state.onCanvas) {
					// Freie Stelle einer Folie: Klick wählt nur sie aus, Shift-Klick nimmt sie dazu bzw. wieder heraus
					const frame = getFrameAt(editor.frames, state.down.pagePoint)
					if (frame && state.down.shiftKey) {
						const sel = editor.state.selectedFrameIds
						editor.selectFrames(
							sel.includes(frame.id) ? sel.filter((id) => id !== frame.id) : [...sel, frame.id],
						)
					} else if (frame) editor.selectClickedFrame(frame.id)
				}
				return
			case 'translating':
				state.translation.end()
				return
			case 'resizing':
				state.resize.end()
				editor.setCursor(null)
				return
			case 'brushing':
				editor.setBrush(null)
				return
		}
	}

	onDoubleClick(e: BoardPointerEvent) {
		const hit = this.editor.getShapeAt(e.pagePoint)
		if (hit) {
			if (getShapeDef(hit)?.editable) this.editor.startEditing(hit.id)
			return
		}
		// Freie Stelle einer Folie: Folie wird die aktuelle (Navigation und Leitfaden springen mit)
		const frame = getFrameAt(this.editor.frames, e.pagePoint)
		if (!frame) return
		this.editor.selectFrames([])
		this.editor.frameDoubleClicked(frame.id)
	}

	onKeyDown(e: KeyInput): boolean {
		if (e.key === 'Escape' && this.state.name !== 'idle') return this.cancel()
		return false
	}

	onCancel(): boolean {
		return this.cancel()
	}

	/**
	 * Ein Finger gehört der Auswahl auf einem Griff (skalieren), auf einer ausgewählten Shape oder im Rahmen einer
	 * Mehrfachauswahl (verschieben) und auf einem Notizblock (Note abziehen). Auf freier Fläche und auf nicht
	 * ausgewählten Shapes verschiebt er das Bild, Tippen wählt aus: So verschiebt Schwenken nichts aus Versehen.
	 */
	claimsTouch(e: BoardPointerEvent): boolean {
		const { editor } = this
		if (this.state.name !== 'idle' || editor.state.readOnly) return false
		if (getHandleAt(editor, e.point)) return true
		const selected = editor.state.selectedIds
		const hit = editor.getShapeAt(e.pagePoint)
		if (hit) return hit.type === 'note-pad' || selected.includes(hit.id)
		const bounds = editor.getSelectionBounds()
		return selected.length > 1 && bounds !== undefined && boxContainsPoint(bounds, e.pagePoint)
	}

	private cancel(): boolean {
		const { editor } = this
		const state = this.state
		this.state = { name: 'idle' }
		switch (state.name) {
			case 'pulling':
				// Abgezogene Note verwerfen; im selben Undo-Schritt wie ihr Anlegen, also bleibt nichts zurück.
				editor.discardPreview()
				editor.setSnapLines([])
				editor.setCursor(null)
				editor.store.delete(state.noteId)
				return true
			case 'translating':
				state.translation.cancel()
				return true
			case 'resizing':
				state.resize.cancel()
				editor.setCursor(null)
				return true
			case 'brushing':
				editor.setBrush(null)
				editor.select(state.initial)
				editor.selectFrames(state.initialFrames)
				return true
			case 'idle':
				return false
			default:
				return true
		}
	}
}

export const createSelectTool: ToolFactory = (editor) => new SelectTool(editor)
