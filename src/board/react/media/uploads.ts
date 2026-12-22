import type { Vec } from '../../core'
import type { BoardEditor } from '../editor/BoardEditor'

/** So lange (ms) bleibt ein fehlgeschlagener Platzhalter mit seiner Meldung stehen. */
export const UPLOAD_FEHLER_MS = 6000

export interface Upload {
	id: string
	/** Name für die Anzeige (bereinigt) */
	name: string
	/** Mitte des Platzhalters auf der Seite (Weltkoordinaten) */
	at: Vec
	/** Breite des Platzhalters auf der Seite; die Höhe folgt aus dem Kopf der Karte */
	w: number
	zustand: 'vorbereiten' | 'laedt' | 'fehler'
	/** Anteil 0 bis 1 des gesendeten Rumpfs */
	anteil: number
	meldung?: string
}

export interface Uploads {
	list(): readonly Upload[]
	subscribe(fn: () => void): () => void
	start(upload: { name: string; at: Vec; w: number }): string
	fortschritt(id: string, anteil: number): void
	fehler(id: string, meldung: string): void
	entferne(id: string): void
}

function create(): Uploads {
	let items: readonly Upload[] = []
	let n = 0
	const listeners = new Set<() => void>()
	const set = (next: readonly Upload[]) => {
		items = next
		for (const fn of [...listeners]) fn()
	}
	const patch = (id: string, change: Partial<Upload>) => {
		if (items.some((u) => u.id === id))
			set(items.map((u) => (u.id === id ? { ...u, ...change } : u)))
	}
	return {
		list: () => items,
		subscribe(fn) {
			listeners.add(fn)
			return () => listeners.delete(fn)
		},
		start(upload) {
			const id = `upload:${++n}`
			set([...items, { id, ...upload, zustand: 'vorbereiten', anteil: 0 }])
			return id
		},
		fortschritt: (id, anteil) =>
			patch(id, { zustand: 'laedt', anteil: Math.min(1, Math.max(0, anteil)) }),
		fehler: (id, meldung) => patch(id, { zustand: 'fehler', meldung }),
		entferne: (id) => set(items.filter((u) => u.id !== id)),
	}
}

const byEditor = new WeakMap<BoardEditor, Uploads>()

/**
 * Laufende Uploads dieses Editors für die Platzhalter auf dem Board. Rein lokal: nichts im Y.Doc, andere sehen den
 * Platzhalter nicht, erst die fertige Shape.
 */
export function uploadsFor(editor: BoardEditor): Uploads {
	let uploads = byEditor.get(editor)
	if (!uploads) {
		uploads = create()
		byEditor.set(editor, uploads)
	}
	return uploads
}
