import * as Y from 'yjs'
import { LocalOrigin, type BoardStore } from './store'

/**
 * Undo/Redo nur für lokale Änderungen (Origin vom Typ `LocalOrigin`).
 * Änderungen werden bis zum nächsten `markStop()` zu einem Schritt zusammengefasst:
 * jede Benutzeraktion (Klick, Ziehen, Tastenbefehl) beginnt mit `markStop()`.
 */
export class BoardUndo {
	private readonly manager: Y.UndoManager

	constructor(store: BoardStore) {
		this.manager = new Y.UndoManager(store.shapes, {
			trackedOrigins: new Set([LocalOrigin]),
			captureTimeout: Infinity,
		})
	}

	markStop() {
		this.manager.stopCapturing()
	}

	undo() {
		this.popOne('undoStack', () => this.manager.undo())
	}

	redo() {
		this.popOne('redoStack', () => this.manager.redo())
	}

	canUndo() {
		return this.manager.canUndo()
	}

	canRedo() {
		return this.manager.canRedo()
	}

	clear() {
		this.manager.clear()
	}

	destroy() {
		this.manager.destroy()
	}

	/**
	 * Verbraucht genau einen Schritt. Yjs überspringt Schritte, die fremde Änderungen wirkungslos gemacht haben,
	 * und nimmt dann still den davor zurück (ein Cmd+Z löscht z. B. eine eigene, unbeteiligte Note). Deshalb sieht
	 * Yjs während des Aufrufs nur den obersten Schritt; ist er wirkungslos, wird er verworfen und sonst passiert nichts.
	 */
	private popOne(stack: 'undoStack' | 'redoStack', pop: () => unknown) {
		const all = this.manager[stack]
		if (all.length === 0) return
		this.manager[stack] = all.slice(-1)
		try {
			pop()
		} finally {
			this.manager[stack] = [...all.slice(0, -1), ...this.manager[stack]]
		}
	}
}
