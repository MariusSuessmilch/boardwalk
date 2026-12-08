import type { Box, Vec } from '../../core'
import type { SnapLine } from '../../core'
import type { BoardEditor } from './BoardEditor'

/** Zeiger-Eingabe in Bildschirmkoordinaten (CSS-px relativ zum Board-Element). */
export interface PointerInput {
	point: Vec
	button: number
	pointerId: number
	pointerType?: string
	shiftKey: boolean
	altKey: boolean
	metaKey: boolean
	ctrlKey: boolean
}

/** Zeiger-Ereignis, wie es ein Werkzeug sieht: zusätzlich der Punkt auf der Seite. */
export interface BoardPointerEvent extends PointerInput {
	pagePoint: Vec
}

export interface KeyInput {
	key: string
	code?: string
	shiftKey: boolean
	altKey: boolean
	metaKey: boolean
	ctrlKey: boolean
	repeat?: boolean
}

/**
 * Ein Werkzeug ist eine eigene Zustandsmaschine. Der Editor reicht Zeiger- und Tasten-Ereignisse an das aktive
 * Werkzeug weiter; Tasten, die das Werkzeug nicht behandelt (Rückgabe `false`), gehen an die Kürzel des Editors.
 */
export interface Tool {
	readonly id: string
	readonly label: string
	/** Tastenkürzel ohne Modifier (klein), z. B. 'v' */
	readonly shortcut?: string
	/** Nur für Trainer/Freelancer (z. B. Laser, Etappe 5) */
	readonly staffOnly?: boolean
	/** Ändert das Werkzeug Inhalte? Dann ist es bei Schreibschutz gesperrt. */
	readonly edits?: boolean
	/** CSS-Cursor, solange das Werkzeug aktiv und untätig ist */
	readonly cursor?: string
	onEnter?(): void
	onExit?(): void
	onPointerDown?(e: BoardPointerEvent): void
	onPointerMove?(e: BoardPointerEvent): void
	onPointerUp?(e: BoardPointerEvent): void
	onDoubleClick?(e: BoardPointerEvent): void
	onKeyDown?(e: KeyInput): boolean
	/** Escape oder Abbruch des Zeigers (pointercancel): laufende Aktion zurücknehmen */
	onCancel?(): boolean
	/** Berührung an dieser Stelle selbst behandeln, statt dass ein Finger das Bild verschiebt (Standard: nein) */
	claimsTouch?(e: BoardPointerEvent): boolean
}

export type ToolFactory = (editor: BoardEditor) => Tool

export type ResizeHandle =
	| 'top_left'
	| 'top'
	| 'top_right'
	| 'right'
	| 'bottom_right'
	| 'bottom'
	| 'bottom_left'
	| 'left'

/** UI-Zustand des Editors; wird bei jeder Änderung als neues Objekt ersetzt (für useSyncExternalStore). */
export interface EditorState {
	toolId: string
	selectedIds: readonly string[]
	/** Ausgewählte Folien (nur Staff, rein lokal, nicht in der Presence); das Augen-Symbol blendet sie aus bzw. ein */
	selectedFrameIds: readonly string[]
	hoveredId: string | null
	editingId: string | null
	/** Auswahlrahmen (Seite) */
	brush: Box | null
	/** Hilfslinien beim Einrasten (Seite) */
	snapLines: readonly SnapLine[]
	/** CSS-Cursor, der den des Werkzeugs überschreibt (z. B. Griff unter dem Zeiger) */
	cursor: string | null
	readOnly: boolean
	/** Shapes, die der Radierer beim Loslassen löscht (blass dargestellt) */
	erasingIds: readonly string[]
	/** Emoji, das das Emoji-Werkzeug beim nächsten Klick aufs Board setzt (Platzier-Modus), sonst `null` */
	emoji: string | null
}
