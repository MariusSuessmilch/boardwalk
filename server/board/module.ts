/**
 * server/board/module.ts — was am Kursmodul keine Liste der Kurse ist: reservierte Räume und die Namensregeln.
 *
 * Welche Kurse (Module) es gibt, steht in der Registry courses.ts (Index `server/board-content/courses.json`, vom
 * Content-Import geschrieben); hier steht keine Liste mehr.
 *
 * Ein Board ist (Raum, Modul): Jeder Raum (`courseId`) kann für jedes Modul ein eigenes Board haben. Der Kurs mit dem
 * Merkmal `rootFolder` liegt direkt im Raumordner (`server/data/board/<courseId>/`), jedes andere Modul in einem
 * Unterordner `server/data/board/<courseId>/<modul>/` (rooms.ts). Deshalb darf kein Modul so heißen wie ein
 * Unterordner des Raums.
 */

/** Ein Modul (Kurs) ist eine Kennung aus der Registry (courses.ts); kein Union-Typ der Namen. */
export type BoardModul = string

/**
 * Reservierter Raum der Vorlagen: ein Board je Modul, gemeinsam für alle Trainer. Neue Kurs-Boards kopieren dessen
 * Arbeitsdokument (kopie.ts). Nur Staff hat Zugang (board/auth.ts), kein Nutzer bekommt ihn als courseId.
 */
export const VORLAGE_RAUM = 'vorlage'

/** Räume der Kurs-Boards heißen `k-<datum>-<modul>-<6 Hex>` (kurs-boards.ts); kein Nutzer bekommt so einen Raum. */
export const KURS_BOARD_PRAEFIX = 'k-'

export function istVorlageRaum(courseId: string): boolean {
	return courseId === VORLAGE_RAUM
}

export function istKursBoardRaum(courseId: string): boolean {
	return courseId.startsWith(KURS_BOARD_PRAEFIX)
}

/**
 * Raum, den kein Nutzer als courseId bekommen darf und den Reset und Cron auslassen: die Vorlage und jedes Kurs-Board.
 * Ohne Rücksicht auf Groß- und Kleinschreibung, weil das Dateisystem unter macOS sie nicht unterscheidet.
 */
export function istReservierterRaum(courseId: string): boolean {
	const raum = courseId.toLowerCase()
	return raum === VORLAGE_RAUM || raum.startsWith(KURS_BOARD_PRAEFIX)
}

/** Unterordner im Raumordner (persistence.ts, asset-files.ts); kein Modul darf so heißen. */
export const RAUM_UNTERORDNER = ['assets', 'backups', 'quarantine', 'snapshots'] as const

/** Modulname = Ordnername: Kleinbuchstaben und Ziffern, Teile mit `-` verbunden. */
const MODUL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Probleme einer Modulliste (leer = in Ordnung): ungültige Namen, Namen von Raum-Unterordnern, doppelte. */
export function modulNamenFehler(module: readonly string[]): string[] {
	const fehler: string[] = []
	module.forEach((modul, i) => {
		if (!MODUL_NAME.test(modul)) fehler.push(`„${modul}“ ist kein gültiger Ordnername`)
		if ((RAUM_UNTERORDNER as readonly string[]).includes(modul)) {
			fehler.push(`„${modul}“ ist schon ein Unterordner jedes Raums`)
		}
		if (module.indexOf(modul) !== i) fehler.push(`„${modul}“ steht doppelt in der Liste`)
	})
	return fehler
}
