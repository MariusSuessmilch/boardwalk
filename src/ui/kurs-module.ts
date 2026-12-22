import { kursListe } from '../auth'
import { standardModul } from '../board/content/modul'

/**
 * Kurse (Module) für die Nutzerverwaltung. Die Liste kommt vom Server (`boards` aus `/auth/status`, Kursindex
 * server/board/courses.ts), der auch die Werte prüft; hier steht keine eigene Kopie. Ein unbekanntes Modul zeigt das
 * Panel mit seiner ID. Der Kurs gilt je Nutzer: Er bestimmt, welches Board des Raums ein Teilnehmer sieht (ein Board
 * je Raum und Modul).
 */

export interface KursOption {
	id: string
	name: string
}

/** Auswahl fürs Formular: alle Kurse des Index in seiner Reihenfolge. */
export function kursOptionen(): KursOption[] {
	return kursListe().map((b) => ({ id: b.modul, name: b.name }))
}

/** Anzeigename; ohne Angabe gilt der Standardkurs, Unbekanntes erscheint mit seiner ID. */
export function kursName(
	modul: string | undefined,
	optionen: KursOption[] = kursOptionen(),
): string {
	const id = modul ?? standardModul()
	return optionen.find((k) => k.id === id)?.name ?? id
}

/** Meldung der API (`error`, vom Server auf Deutsch) oder Rückfall. */
export async function fehlerAusAntwort(res: Response, rueckfall: string): Promise<string> {
	try {
		const data = (await res.json()) as { error?: unknown }
		return typeof data.error === 'string' && data.error ? data.error : rueckfall
	} catch {
		return rueckfall
	}
}

/** Reset eines Boards (Raum, Modul): `POST /board/rooms/<courseId>/reset?modul=<modul>` (nur Trainer). */
export function resetAdresse(courseId: string, modul: string): string {
	return `/board/rooms/${encodeURIComponent(courseId)}/reset?modul=${encodeURIComponent(modul)}`
}
