/**
 * server/board/rooms.ts — Dokumentnamen des Board-Sync-Servers.
 *
 * Ein Board ist (Raum, Modul). Jedes Board hat zwei Y.Docs: `kurs` (Kurs-Zustand, nur Staff schreibt) und
 * `arbeit@<n>` (Arbeitsinhalt der Generation n, alle schreiben). Die Namen:
 *
 *   Kurs mit `rootFolder`        `<courseId>/kurs`, `<courseId>/arbeit@<n>`                 (unverändert seit vor den Modulen)
 *   jedes andere Modul           `<courseId>/<modul>/kurs`, `<courseId>/<modul>/arbeit@<n>`
 *
 * Welcher Kurs `rootFolder` trägt, steht im Kursindex (courses.ts); höchstens einer, in einer frischen Installation
 * keiner (dann sind alle Namen dreiteilig). `<courseId>/<root-kurs>/kurs` ist kein Dokumentname: Jedes Dokument hat genau einen Namen (sonst hielte Hocuspocus
 * zwei Dokumente im Speicher, die in dieselbe Datei schreiben). Ein Reset zählt n hoch (siehe generations.ts); die
 * aktuelle Generation steht in `kurs.session.arbeitGeneration`. `arbeit` ohne `@` ist aus demselben Grund kein
 * Dokumentname; als Dateiname heißt Generation 0 weiterhin `arbeit.bin`.
 *
 * Der Präfix des Namens (`<courseId>` bzw. `<courseId>/<modul>`) ist zugleich der Ordner des Boards unter
 * server/data/board/ (persistence.ts). Die courseId wird zum Verzeichnisnamen und ist deshalb wie im Altsystem auf
 * `^[A-Za-z0-9_-]+$` beschränkt; Kurse stehen in courses.ts.
 */

import { courses, defaultCourseOrThrow } from './courses.js'
import type { BoardModul } from './module.js'

export const BOARD_DOC_KINDS = ['kurs', 'arbeit'] as const
export type BoardDocKind = (typeof BOARD_DOC_KINDS)[number]

/** Ein Board: Raum und Modul */
export interface BoardKey {
	courseId: string
	modul: BoardModul
}

export interface BoardDocRef extends BoardKey {
	kind: BoardDocKind
	/** Generation des Arbeitsdokuments; bei `kurs` immer 0 */
	generation: number
}

const COURSE_ID_PATTERN = /^[A-Za-z0-9_-]+$/
/** `kurs`, `arbeit`, `arbeit@0`, `arbeit@17` – ohne führende Nullen, damit jede Generation genau einen Namen hat. */
const DOC_PART_PATTERN = /^(kurs|arbeit)(?:@(0|[1-9]\d{0,8}))?$/

export function isValidCourseId(courseId: string): boolean {
	return COURSE_ID_PATTERN.test(courseId)
}

export function isBoardDocKind(value: string): value is BoardDocKind {
	return (BOARD_DOC_KINDS as readonly string[]).includes(value)
}

/**
 * `<courseId>/kurs`, `<courseId>/arbeit@<n>` (Kurs mit `rootFolder`) bzw. `<courseId>/<modul>/kurs`,
 * `<courseId>/<modul>/arbeit@<n>` (andere Module) → `{ courseId, modul, kind, generation }`, sonst `null`.
 */
export function parseBoardDocName(name: string): BoardDocRef | null {
	const parts = name.split('/')
	const registry = courses()
	let modul: BoardModul
	if (parts.length === 3) {
		// der Kurs im Raumordner nur zweiteilig: ein Name je Dokument
		if (!registry.has(parts[1]) || parts[1] === registry.rootFolderCourse()) return null
		modul = parts[1]
	} else if (parts.length === 2) {
		// zweiteilig gibt es nur mit einem Kurs im Raumordner
		const root = registry.rootFolderCourse()
		if (root === null) return null
		modul = root
	} else {
		return null
	}
	const courseId = parts[0]
	const docPart = parts[parts.length - 1]
	if (!isValidCourseId(courseId)) return null
	const m = DOC_PART_PATTERN.exec(docPart)
	if (!m) return null
	const kind = m[1] as BoardDocKind
	// `kurs` ohne, `arbeit` immer mit Generation
	if ((kind === 'kurs') !== (m[2] === undefined)) return null
	return { courseId, modul, kind, generation: m[2] === undefined ? 0 : Number(m[2]) }
}

/** Präfix der Dokumentnamen und Ordner des Boards unter server/data/board/: `<courseId>` bzw. `<courseId>/<modul>`. */
export function boardPrefix(board: BoardKey): string {
	return board.modul === courses().rootFolderCourse()
		? board.courseId
		: `${board.courseId}/${board.modul}`
}

/** Kanonischer Name: `<präfix>/kurs` bzw. `<präfix>/arbeit@<n>` (Präfix siehe boardPrefix). */
export function boardDocName(
	courseId: string,
	kind: BoardDocKind,
	generation = 0,
	modul: BoardModul = defaultCourseOrThrow(),
): string {
	const prefix = boardPrefix({ courseId, modul })
	return kind === 'arbeit' ? `${prefix}/arbeit@${generation}` : `${prefix}/kurs`
}

/** Dateiname ohne Endung: `kurs`, `arbeit` (Generation 0, wie vor den Generationen) bzw. `arbeit@<n>`. */
export function boardDocFileBase(ref: Pick<BoardDocRef, 'kind' | 'generation'>): string {
	if (ref.kind === 'kurs' || ref.generation === 0) return ref.kind
	return `${ref.kind}@${ref.generation}`
}

/** Umkehrung von boardDocFileBase für Dateinamen im Ordner eines Boards, sonst `null`. */
export function parseBoardDocFileBase(
	base: string,
): Pick<BoardDocRef, 'kind' | 'generation'> | null {
	const m = DOC_PART_PATTERN.exec(base)
	if (!m) return null
	const kind = m[1] as BoardDocKind
	// `arbeit@0` und `kurs@n` sind keine Dateinamen (Generation 0 heißt `arbeit`).
	if (m[2] !== undefined && (kind === 'kurs' || m[2] === '0')) return null
	return { kind, generation: m[2] === undefined ? 0 : Number(m[2]) }
}
