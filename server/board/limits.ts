/**
 * server/board/limits.ts — Größengrenzen des Board-Sync (Schutz vor Speicher- und Plattenfüllern).
 *
 *   BOARD_MAX_PAYLOAD_BYTES   8 MiB  je WebSocket-Nachricht (`maxPayload` von ws, gilt schon vor der Anmeldung;
 *                                    darüber schließt ws die ganze Verbindung mit 1009)
 *   BOARD_MAX_UPDATE_BYTES    2 MiB  je Nachricht außer SyncStep2 (Updates, Awareness, …)
 *   BOARD_MAX_DOCUMENT_BYTES  100 MB kodierte Größe eines Arbeitsdokuments; darüber nimmt es keine Änderungen an
 *
 * Begründung: Eine einzelne Bearbeitung (Note, Text, Strich, Einfügen von ein paar hundert Shapes) erzeugt Updates
 * im Bereich Bytes bis einige 100 KB; Bilder und PDFs liegen als Asset-URL im Dokument, nie als Daten. 2 MiB je
 * Update lässt also viel Luft. SyncStep2 trägt beim (Wieder-)Verbinden alles, was der Client offline geändert hat,
 * und darf deshalb bis an die WebSocket-Grenze (8 MiB, das Vierfache) gehen, damit ein Client mit Stunden an
 * Offline-Arbeit nicht abgewiesen wird. Ein Arbeitsdokument eines Kursraums liegt nach zehn Kurstagen erfahrungs-
 * gemäß im einstelligen MB-Bereich. Seit 22.11.2026 liegt die Grenze bei 100 MB statt 50 MB (Entscheidung des
 * Kursleiters): Kurs-Boards bleiben dauerhaft bestehen und werden nicht mehr zurückgesetzt, sie sollen deshalb
 * mehr Luft haben. Ein Y.Doc braucht im RAM etwa das Drei- bis Fünffache der kodierten Größe; ein Board an der
 * Grenze belegt auf dem CX23 (4 GB) also bis zu einem halben Gigabyte. Wird die Grenze erreicht, ist das
 * Dokument praktisch nur noch lesbar.
 *
 * Die Dokumentgröße ist eine Schätzung von oben: zuletzt geladene bzw. gespeicherte Größe plus die Bytes aller
 * Updates seitdem. Beim nächsten Speichern (spätestens nach `maxDebounce`) wird sie wieder exakt.
 *
 *   BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES  32 KiB  Vorlage eines Notizblocks (JSON); gültige Blöcke: notePadViolation
 *
 * Notizblock (`note-pad`): Jede abgezogene Note kopiert die Vorlage des Blocks. Mit einer Vorlage knapp unter der
 * Update-Grenze (2 MiB) füllten schon gut 20 Abzieh-Vorgänge das Arbeitsdokument bis zur Dokumentgrenze, der Raum
 * wäre danach nur noch lesbar. Eine Vorlage wie „Idee: … / Nutzen: …“ braucht ein paar hundert Bytes; 32 KiB reichen
 * für Seiten formatierten Texts, 100 MB erst nach über 3000 Abzieh-Vorgängen mit voller Vorlage. Der Client schreibt
 * größere Vorlagen nicht (src/board/react/shapes/note-pad.ts); ungültige Blöcke entfernt der Server (guardNotePads).
 *
 *   SLIDE_TEXT_MAX_STRINGS    200   Texte (Textknoten) je Eintrag in `slideTexts` (Folientexte, slide-text.ts)
 *   SLIDE_TEXT_MAX_CHARS      2000  Zeichen je Text
 *   SLIDE_TEXT_MAX_ENTRIES    2000  Einträge je Board
 *
 * Folientexte: Kurs-Dokument, schreibbar nur für Staff. Ein Eintrag überschreibt den Text eines Textblocks der Folie;
 * 200 × 2000 Zeichen je Eintrag und 2000 Einträge liegen weit über dem, was eine Bearbeitung von Hand erzeugt (eine
 * Überschrift, ein Datum), aber unter jeder Grenze, an der ein Client das Kurs-Dokument unbrauchbar machen könnte.
 * Ungültige Einträge entfernt der Server (guardSlideTexts).
 */

import type { LocalTransactionOrigin } from '@hocuspocus/server'
import type { Logger } from 'pino'
import * as Y from 'yjs'
import {
	SLIDE_TEXT_MAP,
	SLIDE_TEXT_MAX_CHARS,
	SLIDE_TEXT_MAX_ENTRIES,
	SLIDE_TEXT_MAX_STRINGS,
	slideTextViolation,
	type SlideTextViolation,
} from './slide-text.js'

export { SLIDE_TEXT_MAX_CHARS, SLIDE_TEXT_MAX_ENTRIES, SLIDE_TEXT_MAX_STRINGS }

export const BOARD_MAX_PAYLOAD_BYTES = 8 * 1024 * 1024
export const BOARD_MAX_UPDATE_BYTES = 2 * 1024 * 1024
export const BOARD_MAX_DOCUMENT_BYTES = 100 * 1000 * 1000
export const BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES = 32 * 1024

export type BoardLimitReason = 'update-too-large' | 'document-too-large'

/**
 * Abgelehnte Nachricht. Hocuspocus schließt daraufhin die Verbindung zu diesem Dokument und schickt `reason` an
 * den Client (Provider: `onClose` mit `event.reason`). Bewusst ohne `message`, wie BoardAccessDenied.
 */
export class BoardLimitExceeded {
	readonly code = 1009
	readonly reason: BoardLimitReason
	constructor(reason: BoardLimitReason) {
		this.reason = reason
	}
}

// Hocuspocus- bzw. y-protocols-Nachrichtentypen
const MESSAGE_SYNC = 0
const MESSAGE_SYNC_REPLY = 4
const SYNC_STEP_2 = 1
const SYNC_UPDATE = 2

export interface BoardMessageHead {
	type: number
	/** nur bei Sync-Nachrichten: 0 = SyncStep1, 1 = SyncStep2, 2 = Update */
	syncType?: number
	/** nur bei SyncStep2/Update: Länge des Yjs-Updates */
	payloadBytes?: number
}

/**
 * Liest den Kopf einer eingehenden Hocuspocus-Nachricht: Adresse (varString), Typ (varUint), bei Sync den
 * Untertyp und die Länge des Updates. `null`, wenn die Bytes dafür nicht reichen.
 */
export function readBoardMessageHead(data: Uint8Array): BoardMessageHead | null {
	let pos = 0
	const readVarUint = (): number | null => {
		let value = 0
		for (let shift = 1; pos < data.length && shift < 2 ** 53; shift *= 128) {
			const byte = data[pos++]
			value += (byte & 0x7f) * shift
			if (byte < 0x80) return value
		}
		return null
	}
	const addressBytes = readVarUint()
	if (addressBytes === null || (pos += addressBytes) > data.length) return null
	const type = readVarUint()
	if (type === null) return null
	if (type !== MESSAGE_SYNC && type !== MESSAGE_SYNC_REPLY) return { type }
	const syncType = readVarUint()
	if (syncType === null) return null
	if (syncType !== SYNC_STEP_2 && syncType !== SYNC_UPDATE) return { type, syncType }
	const payloadBytes = readVarUint()
	return payloadBytes === null ? null : { type, syncType, payloadBytes }
}

export interface BoardMessageCheck {
	/** Rohnachricht, wie sie beforeHandleMessage bekommt */
	data: Uint8Array
	/** Darf die Verbindung schreiben? (Nur dann wachsen Dokumente.) */
	writable: boolean
	/** Geschätzte Größe des Dokuments; `undefined` = keine Dokument-Obergrenze (Kurs-Dokument) */
	documentBytes: number | undefined
	maxUpdateBytes: number
	maxDocumentBytes: number
}

/** Grund, die Nachricht abzulehnen, oder `null`. */
export function boardMessageViolation(check: BoardMessageCheck): BoardLimitReason | null {
	const head = readBoardMessageHead(check.data)
	const isStep2 = head?.syncType === SYNC_STEP_2
	if (!isStep2 && check.data.byteLength > check.maxUpdateBytes) return 'update-too-large'
	// Leeres Update (2 Bytes: keine Structs, kein Delete-Set): Client ist schon abgeglichen, ändert nichts.
	const changes = (head?.payloadBytes ?? 0) > 2
	if (
		changes &&
		check.writable &&
		check.documentBytes !== undefined &&
		check.documentBytes + check.data.byteLength > check.maxDocumentBytes
	) {
		return 'document-too-large'
	}
	return null
}

// --- Notizblock -------------------------------------------------------------------------------------------------

/** Farben und Größen wie src/board/core/types.ts (COLOR_NAMES, SIZE_NAMES); das Sync-Image enthält nur server/. */
export const BOARD_COLOR_NAMES: readonly string[] = [
	'black',
	'grey',
	'light-violet',
	'violet',
	'blue',
	'light-blue',
	'yellow',
	'orange',
	'green',
	'light-green',
	'light-red',
	'red',
	'white',
]
export const BOARD_SIZE_NAMES: readonly string[] = ['s', 'm', 'l', 'xl']
/** Skalierung wie die Griffe des Clients (NOTE_MIN_SCALE, NOTE_MAX_SCALE in src/board/react/shapes/note.ts). */
export const BOARD_NOTE_PAD_SCALE = { min: 0.1, max: 40 } as const

export type NotePadViolation =
	| 'props-missing'
	| 'size-invalid'
	| 'scale-invalid'
	| 'style-invalid'
	| 'template-invalid'
	| 'template-too-large'

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v)
const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * Prüft die Props eines Notizblocks (Y.Map oder schon als JSON): Maße endlich und positiv, Skalierung im Bereich der
 * Griffe, bekannte Farbe und Größe, Vorlage (`richText`) ein Objekt bis BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES. Strenger
 * als der Client beim Lesen (der ersetzt unbekannte Stile durch Standardwerte): Ein korrekter Client schreibt nie
 * anderes. Gibt den Grund oder `null` zurück.
 */
export function notePadViolation(
	props: unknown,
	maxTemplateBytes = BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES,
): NotePadViolation | null {
	const p = props instanceof Y.Map ? (props.toJSON() as unknown) : props
	if (!isObject(p)) return 'props-missing'
	if (!positive(p.w) || !positive(p.h)) return 'size-invalid'
	const scale = p.scale as number
	if (!positive(scale) || scale < BOARD_NOTE_PAD_SCALE.min || scale > BOARD_NOTE_PAD_SCALE.max) {
		return 'scale-invalid'
	}
	if (
		!BOARD_COLOR_NAMES.includes(p.color as string) ||
		!BOARD_SIZE_NAMES.includes(p.size as string)
	) {
		return 'style-invalid'
	}
	if (!isObject(p.richText)) return 'template-invalid'
	if (Buffer.byteLength(JSON.stringify(p.richText)) > maxTemplateBytes) return 'template-too-large'
	return null
}

/**
 * Herkunft der Korrekturen von guardNotePads (sie selbst lösen keine Prüfung aus). Wie in generations.ts als lokale
 * Hocuspocus-Änderung mit eigenem Kontext: kein BoardContext, zählt also nicht als Aktivität eines Nutzers.
 */
const NOTE_PAD_GUARD_ORIGIN: LocalTransactionOrigin = Object.freeze({
	source: 'local',
	context: Object.freeze({ server: 'board-limits' }),
})

/**
 * Hält Notizblöcke im Arbeitsdokument gültig: Legt ein Client einen ungültigen Block an oder macht einen bestehenden
 * ungültig (notePadViolation, auch durch Umtaufen einer anderen Shape in `note-pad`), entfernt der Server ihn sofort;
 * alle Clients bekommen das Löschen wie jede Änderung. Geprüft werden nur die in der Transaktion geänderten Shapes.
 */
export function guardNotePads(
	doc: Y.Doc,
	log?: Logger,
	maxTemplateBytes = BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES,
): void {
	const shapes = doc.getMap<unknown>('shapes')
	shapes.observeDeep((events, transaction) => {
		if (transaction.origin === NOTE_PAD_GUARD_ORIGIN) return
		const ids = new Set<string>()
		for (const event of events) {
			if (event.target === shapes) {
				for (const [id, change] of event.changes.keys) if (change.action !== 'delete') ids.add(id)
			} else ids.add(String(event.path[0]))
		}
		const invalid: { id: string; reason: NotePadViolation }[] = []
		for (const id of ids) {
			const shape = shapes.get(id)
			if (!(shape instanceof Y.Map) || shape.get('type') !== 'note-pad') continue
			const reason = notePadViolation(shape.get('props'), maxTemplateBytes)
			if (reason) invalid.push({ id, reason })
		}
		if (invalid.length === 0) return
		doc.transact(() => {
			for (const { id } of invalid) shapes.delete(id)
		}, NOTE_PAD_GUARD_ORIGIN)
		log?.warn({ shapes: invalid }, 'Ungültigen Notizblock entfernt')
	})
}

// --- Folientexte -----------------------------------------------------------------------------------------------

const SLIDE_TEXT_GUARD_ORIGIN: LocalTransactionOrigin = Object.freeze({
	source: 'local',
	context: Object.freeze({ server: 'board-limits' }),
})

/**
 * Hält `slideTexts` im Kurs-Dokument gültig: Ein Eintrag mit Schlüssel oder Wert in anderer Form als in slide-text.ts
 * (slideTextViolation) wird sofort entfernt, ebenso Einträge über SLIDE_TEXT_MAX_ENTRIES (die zuletzt geänderten
 * zuerst). Beim Einrichten wird der vorhandene Bestand einmal geprüft. Das Protokoll nennt Board (über den Logger),
 * Zahl und Gründe, nie den Text.
 */
export function guardSlideTexts(kursDoc: Y.Doc, log?: Logger): void {
	const map = kursDoc.getMap<unknown>(SLIDE_TEXT_MAP)
	const check = (changed: readonly string[]) => {
		const reasons: Partial<Record<SlideTextViolation | 'too-many', number>> = {}
		const remove: string[] = []
		const valid: string[] = []
		const count = (reason: SlideTextViolation | 'too-many') => {
			reasons[reason] = (reasons[reason] ?? 0) + 1
		}
		for (const key of changed) {
			if (!map.has(key)) continue
			const reason = slideTextViolation(key, map.get(key))
			if (reason) {
				remove.push(key)
				count(reason)
			} else valid.push(key)
		}
		let excess = map.size - remove.length - SLIDE_TEXT_MAX_ENTRIES
		while (excess > 0 && valid.length > 0) {
			remove.push(valid.pop() as string)
			count('too-many')
			excess--
		}
		if (remove.length === 0) return
		kursDoc.transact(() => {
			for (const key of remove) map.delete(key)
		}, SLIDE_TEXT_GUARD_ORIGIN)
		log?.warn({ removed: remove.length, reasons }, 'Ungültige Folientexte entfernt')
	}
	map.observe((event, transaction) => {
		if (transaction.origin === SLIDE_TEXT_GUARD_ORIGIN) return
		check([...event.keysChanged])
	})
	check([...map.keys()])
}
