import type { BoardConnection } from '../../sync'
import type { BoardEditor } from './BoardEditor'

/**
 * Hängt den Editor an die Verbindung: Store und Presence der aktuellen Generation des Arbeitsdokuments. Nach einem
 * Reset (neue Generation) bekommt er die frischen; `setStore` verwirft dabei Auswahl und Undo-Verlauf. Gibt das
 * Abmelden zurück (den Editor selbst löst `editor.detach()`).
 */
export function bindConnection(
	editor: BoardEditor,
	connection: Pick<BoardConnection, 'store' | 'presence' | 'subscribeArbeit'>,
): () => void {
	const apply = () => {
		editor.setStore(connection.store)
		editor.setPresence(connection.presence)
	}
	apply()
	return connection.subscribeArbeit(apply)
}
