import {
	artFuerEndung,
	artFuerSpeicherEndung,
	endungAusName,
	type DateiArt,
} from '../../../../server/board/datei-arten'

/** Datei-Karte im Grundmaß (Seiten-Einheiten); die Shape skaliert alles mit `w / FILE_BASE_W`. */
export const FILE_BASE_W = 960
/** Breite einer neuen Karte: Dann ist ihre Schrift auf einem Laptop ohne Heranzoomen lesbar. */
export const FILE_START_W = 1.6 * FILE_BASE_W
/** Kopf: Kürzel-Feld, Name, Art und Größe, Knopf (wie die Kopiertext-Karten, `DOC_HEIGHT`). */
export const FILE_HEAD_H = 240
/** Zeile mit dem Hinweis unter dem Kopf der Office-Karte. */
export const FILE_HINT_H = 72
/** Fläche der Vorschau unter dem Kopf (Text und Code). */
export const FILE_PREVIEW_H = 560

/** Vorschau: so viele Zeilen der Tabelle (CSV) bzw. des Texts zeigt die Karte höchstens. */
export const CSV_ZEILEN = 8
export const TEXT_ZEILEN = 14
/** Rand der Vorschau-Fläche (Außenrand unten 32, Innenabstand 2 × 24) und Höhe einer Zeile im Grundmaß. */
const VORSCHAU_RAND = 80
const CSV_ZEILE_H = 49
const TEXT_ZEILE_H = 34
/** Kleinste Höhe der Vorschau-Fläche (rund drei Zeilen). */
const FILE_PREVIEW_MIN_H = 200

/** Grundhöhe der Karte: mit Vorschau (Text und Code) oder mit Hinweiszeile (Office). */
export function fileBaseHeight(mitVorschau: boolean, vorschauH: number = FILE_PREVIEW_H): number {
	return FILE_HEAD_H + (mitVorschau ? vorschauH : FILE_HINT_H)
}

/**
 * Höhe der Vorschau-Fläche im Grundmaß für den Anfang einer Textdatei: so hoch wie nötig für die gezeigten Zeilen
 * (CSV höchstens 8, Text höchstens 14), mindestens rund drei Zeilen. Ist mehr da, als die Karte zeigt (oder die Datei
 * länger als der gelesene Anfang), bleibt es bei der vollen Höhe. `zeilen` ist bei CSV die Zahl der Tabellenzeilen.
 */
export function vorschauHoehe(zeilen: number, csv: boolean, mehrDa: boolean): number {
	const max = csv ? CSV_ZEILEN : TEXT_ZEILEN
	if (mehrDa || zeilen > max) return FILE_PREVIEW_H
	const h = VORSCHAU_RAND + zeilen * (csv ? CSV_ZEILE_H : TEXT_ZEILE_H)
	return Math.min(FILE_PREVIEW_H, Math.max(FILE_PREVIEW_MIN_H, h))
}

/** Zeilen eines Texts ohne die leere Zeile nach dem letzten Zeilenumbruch. */
export function zaehleZeilen(text: string): number {
	if (text === '') return 0
	const n = text.split(/\r\n|\r|\n/).length
	return /[\r\n]$/.test(text) ? n - 1 : n
}

/**
 * Art der Datei: bei eigenen Assets aus der Endung der Ablage (nie aus dem Namen, den andere setzen können), bei
 * Object-URLs (Dev ohne Server) aus dem Namen.
 */
export function artDerDatei(src: string | null, name: string): DateiArt | undefined {
	if (src && !src.startsWith('blob:')) {
		return artFuerSpeicherEndung(src.slice(src.lastIndexOf('.') + 1))
	}
	const endung = endungAusName(name)
	return endung ? artFuerEndung(endung) : undefined
}

/**
 * Name für die Anzeige in zwei Teilen: vorn, was gekürzt werden darf, hinten die Endung samt bis zu vier Zeichen
 * davor, damit die Endung bei einer Auslassung in der Mitte sichtbar bleibt.
 */
export function teileName(name: string): { vorn: string; hinten: string } {
	const punkt = name.lastIndexOf('.')
	const start = punkt > 0 ? Math.max(0, punkt - 4) : Math.max(0, name.length - 4)
	return { vorn: name.slice(0, start), hinten: name.slice(start) }
}
