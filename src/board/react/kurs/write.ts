import { KursReadOnlyError } from '../../sync'

/**
 * Schreibt in den Kurs-Zustand. Ist die Verbindung (noch) schreibgeschützt, bleibt es bei einer Warnung
 * statt eines Absturzes; die Rechte prüft ohnehin der Server.
 */
export function kursWrite(fn: () => void): boolean {
	try {
		fn()
		return true
	} catch (e) {
		if (!(e instanceof KursReadOnlyError)) throw e
		console.warn(e.message)
		return false
	}
}
