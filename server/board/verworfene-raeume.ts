/**
 * server/board/verworfene-raeume.ts — Gelöschte Kurs-Boards dieses Prozesses.
 *
 * Wird beim Löschen eines Kurs-Boards gesetzt (`verwerfeRaum` in server.ts) und nie zurückgenommen (die ID wird auch
 * nie wieder vergeben, kurs-boards.ts). Jeder Weg, der Dateien eines Raums schreiben oder Dokumente laden könnte
 * (Dokument-Speicher, Snapshots, Quiz-Ablage, Laden), fragt hier und tut für einen gelöschten Raum nichts.
 */

const verworfen = new Set<string>()

export function markiereRaumVerworfen(raum: string): void {
	verworfen.add(raum)
}

export function istRaumVerworfen(raum: string): boolean {
	return verworfen.has(raum)
}
