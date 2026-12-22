/**
 * Kurse des Content-Imports (import.ts --modul <name>): woher die Quelle kommt, wie das Board heißt, welche Gruppen
 * es hat und woraus der Trainer-Leitfaden entsteht.
 *
 * Ein Kurs braucht keinen Eintrag im Code: Liegt unter `content-quellen/<name>/board.json` (im Repo oder in der mit
 * --quelle genannten Quelle) eine board.json mit `name`, `order` und `guide`, genügt das für `import.ts --modul <name>`
 * (kursKonfig). Mit `--ordner <pfad>` liegt die board.json stattdessen unter `<quelle>/<pfad>/`. Eine Tabelle mit
 * Kursen, deren board.json diese Angaben nicht enthält, bringt ein Adapter mit (adapter.ts, `courses`); Angaben der
 * board.json überschreiben die der Tabelle. Der Import schreibt `order`, `guide`, `rootFolder` und `default` ins
 * Manifest (`course`) und baut daraus den Kursindex (course-index.ts).
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { checkCourseId, readJson } from './board-source'

export interface ModulKonfig {
	/** Name des Moduls: Ausgabeordner, Manifest-Feld `modul`, Leitfaden-Route. */
	name: string
	/** Board-Name (manifest.page.name). */
	seitenname: string
	/** Modulordner relativ zur Quelle (dort liegen board.json und die Folienordner). */
	ordner: string
	/** Quelle, wenn --quelle fehlt: 'repo' = dieses Repo. Ohne Angabe ist --quelle Pflicht. */
	standardQuelle?: 'repo'
	/** Gruppen in Kursreihenfolge, wenn board.json keine nennt. */
	gruppen?: string[]
	/**
	 * 'notizen': leitfaden.md je Folienordner; 'adapter': eine Leitfaden-Quelle, die ein Adapter liefert (adapter.ts,
	 * `guide`); 'keiner': das Modul hat keinen Leitfaden, der Import schreibt keine leitfaden.json (der Server antwortet
	 * dann mit 404, das Board zeigt „Für dieses Modul gibt es keinen Leitfaden.“).
	 */
	leitfaden: 'notizen' | 'adapter' | 'keiner'
	/** Stelle im Kursindex (Menü „Vorlagen“, Kurswahl): aufsteigend. */
	order: number
	/** Der Kurs, dessen Boards direkt im Raumordner liegen (höchstens einer; Live-Daten, siehe server/board/rooms.ts). */
	rootFolder?: true
	/** Standardkurs (Nutzer ohne Modul, Druckansicht und Reset ohne ?modul=); ohne Angabe der erste nach `order`. */
	default?: true
}

/** Ob der Leitfaden für alle sichtbar ist, gibt board.json an (`leitfadenOeffentlich`); siehe leitfadenModus. */
export type LeitfadenModus = 'none' | 'staff' | 'public'

/** Leitfaden-Modus des Kursindex: `keiner` → none, öffentlicher Leitfaden → public, sonst staff. */
export function leitfadenModus(
	konfig: Pick<ModulKonfig, 'leitfaden'>,
	oeffentlich: boolean,
): LeitfadenModus {
	if (konfig.leitfaden === 'keiner') return 'none'
	return oeffentlich ? 'public' : 'staff'
}

/** Angaben der board.json eines Kurses im Repo, die seine Konfiguration tragen (alle übrigen Felder liest der Import). */
interface BoardKonfig {
	name?: unknown
	order?: unknown
	guide?: unknown
	rootFolder?: unknown
	default?: unknown
	gruppen?: unknown
}

/**
 * Konfiguration aus `<wurzel>/<ordner>/board.json` (Standard für `ordner`: `content-quellen/<name>`); `null`, wenn es die
 * Datei nicht gibt. Der Tabelleneintrag (Adapter) liefert die Grundlage, board.json überschreibt. Ohne Tabelleneintrag
 * sind `name`, `order` und `guide` Pflicht.
 */
function kursKonfig(
	name: string,
	wurzeln: string[],
	tabelle: Record<string, ModulKonfig>,
	ordnerAngabe?: string,
): ModulKonfig | null {
	const ordner = ordnerAngabe ?? `content-quellen/${name}`
	const wurzel = wurzeln.find((w) => existsSync(join(w, ordner, 'board.json')))
	if (wurzel === undefined) return null
	const board = readJson(join(wurzel, ordner, 'board.json')) as BoardKonfig
	const eintrag = tabelle[name]
	if (!eintrag) {
		const fehlt = (['name', 'order', 'guide'] as const).filter((f) => board[f] === undefined)
		if (fehlt.length > 0) {
			throw new Error(
				`${ordner}/board.json: Für einen Kurs ohne Eintrag in einer Adapter-Tabelle fehlen ${fehlt.join(', ')}`,
			)
		}
	}
	if (
		board.order !== undefined &&
		(typeof board.order !== 'number' || !Number.isFinite(board.order))
	) {
		throw new Error(`${ordner}/board.json: "order" muss eine Zahl sein`)
	}
	if (board.name !== undefined && (typeof board.name !== 'string' || !board.name.trim())) {
		throw new Error(`${ordner}/board.json: "name" muss ein Text sein`)
	}
	const guide = board.guide
	if (guide !== undefined && guide !== 'none' && guide !== 'staff' && guide !== 'public') {
		throw new Error(`${ordner}/board.json: "guide" ist none, staff oder public`)
	}
	const leitfaden: ModulKonfig['leitfaden'] | undefined =
		guide === undefined ? undefined : guide === 'none' ? 'keiner' : 'notizen'
	return {
		...eintrag,
		name,
		seitenname: (board.name as string | undefined) ?? eintrag?.seitenname ?? name,
		ordner: eintrag?.ordner ?? ordner,
		standardQuelle: eintrag?.standardQuelle ?? 'repo',
		leitfaden: leitfaden ?? eintrag?.leitfaden ?? 'notizen',
		order: (board.order as number | undefined) ?? eintrag?.order ?? 0,
		...(board.rootFolder === true ? { rootFolder: true as const } : {}),
		...(board.default === true ? { default: true as const } : {}),
	}
}

/**
 * Konfiguration eines Kurses: board.json unter `content-quellen/<name>/` oder unter `ordnerAngabe` (`--ordner`, in einer
 * der `wurzeln`, vor dem Repo die Quelle), sonst der Eintrag der Tabelle `tabelle` (Adapter, adapter.ts); unbekannte
 * Namen sind ein Fehler.
 */
export function modulKonfig(
	name: string,
	wurzeln: string[] = [],
	tabelle: Record<string, ModulKonfig> = {},
	ordnerAngabe?: string,
): ModulKonfig {
	checkCourseId(name)
	const ausBoard = kursKonfig(name, wurzeln, tabelle, ordnerAngabe)
	if (ausBoard) return ausBoard
	const konfig = tabelle[name]
	if (!konfig) {
		const ordner = ordnerAngabe ?? `content-quellen/${name}`
		const bekannt = Object.keys(tabelle)
		throw new Error(
			`Kurs „${name}“ gibt es nicht: weder ${ordner}/board.json noch ein Eintrag in einer Adapter-Tabelle${bekannt.length ? ` (dort: ${bekannt.join(', ')})` : ''}`,
		)
	}
	return konfig
}

/** Gruppen des Moduls: aus board.json, sonst aus der Konfiguration. */
export function gruppenVon(konfig: ModulKonfig, board?: { gruppen?: string[] } | null): string[] {
	const gruppen = board?.gruppen ?? konfig.gruppen
	if (!gruppen?.length) {
		throw new Error(`Modul ${konfig.name}: board.json nennt keine Gruppen („gruppen“)`)
	}
	return gruppen
}
