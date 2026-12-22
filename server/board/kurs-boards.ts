/**
 * server/board/kurs-boards.ts — Metadaten der Kurs-Boards (Spec docs/superpowers/specs/2026-11-19-kurs-boards-design.md).
 *
 * Ein Kurs-Board ist ein eigener Raum mit genau einem Modul: `k-<datum>-<modul>-<6 Hex>` (nicht geheim, das Geheimnis
 * ist der Gruppenlink). Der Name folgt dem Muster der Installation (`BOARD_NAME_PATTERN`, board-name.ts; Standard `<Datum> <Modulname> <Trainer> Gruppe <Nr>`).
 * Der Gruppenlink `/g/<token>` trägt 24 Byte Zufall (base64url); „Link erneuern“ setzt ein neues Token und zählt
 * `link.version` hoch. Gäste tragen die Version in ihrer signierten Gast-Form (server/auth.ts), alte Sitzungen gelten
 * danach nicht mehr. Das Token liegt im Klartext, damit „Link kopieren“ später noch geht (wie die Einladungs-Token in
 * users.json).
 *
 *   <AUTH_DATA_DIR>/kurs-boards.json   { version: 1, boards: { <id>: KursBoard } }
 *
 * Neben users.json, atomar geschrieben (tmp + rename), im Speicher gehalten (nur der Sync-Server schreibt). Eine
 * unlesbare Datei wird nie überschrieben: Lesen wirft dann, bis jemand sie repariert.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatBoardName } from './board-name.js'
import { courses } from './courses.js'
import { boardNamePattern } from './installation.js'
import { KURS_BOARD_PRAEFIX, type BoardModul } from './module.js'

export interface KursBoardLink {
	/** 24 Byte Zufall, base64url (32 Zeichen) */
	token: string
	/** 1 beim Anlegen, + 1 je „Link erneuern“ */
	version: number
	erneuertAm: string | null
}

export interface KursBoard {
	/** Raum: `k-<datum>-<modul>-<6 Hex>` */
	id: string
	modul: BoardModul
	/** `YYYY-MM-DD` */
	datum: string
	trainer: string
	gruppe: string
	/** Name nach dem Muster beim Anlegen (board-name.ts); gespeicherte Namen ändern sich nie */
	name: string
	/** eingefrorener Folienstand `<modul>@<12 Hex>` (inhalte.ts) */
	stand: string
	erstelltVon: { email: string; name: string }
	erstelltAm: string
	link: KursBoardLink
}

interface KursBoardDatei {
	version: 1
	boards: Record<string, KursBoard>
	/** IDs gelöschter Boards; nie wieder vergeben (alte Gast-Sitzungen und Links dürfen nie zu einem neuen Board passen) */
	geloescht?: string[]
}

/** Höchstlänge von Trainer, Gruppe und Gastname in Zeichen */
export const TEXT_MAX = 40

/** Steuer- und Formatzeichen (Zeilenumbruch, NUL, Richtungswechsel, Nullbreite …) und Zeilen-/Absatztrenner */
const UNERLAUBT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/**
 * Freitext, der im Board-Namen und in der Anzeige anderer landet: getrimmt, 1 bis `max` Zeichen (Codepunkte), ohne
 * Steuer- und Formatzeichen. Sonst `null`.
 */
export function textFeld(wert: unknown, max = TEXT_MAX): string | null {
	if (typeof wert !== 'string') return null
	const text = wert.trim()
	const laenge = [...text].length
	if (laenge < 1 || laenge > max || UNERLAUBT.test(text)) return null
	return text
}

/** `YYYY-MM-DD` als echtes Kalenderdatum. */
export function gueltigesDatum(wert: unknown): wert is string {
	if (typeof wert !== 'string') return false
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(wert)
	if (!m) return false
	const tag = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
	return tag.toISOString().slice(0, 10) === wert
}

export function kursBoardName(
	b: Pick<KursBoard, 'datum' | 'modul' | 'trainer' | 'gruppe'>,
): string {
	return formatBoardName(boardNamePattern(), {
		date: b.datum,
		course: courses().name(b.modul),
		trainer: b.trainer,
		group: b.gruppe,
	})
}

/** Raum eines Kurs-Boards; zugleich gültige courseId (rooms.ts) mit Präfix `k-` (module.ts). */
export const KURS_BOARD_ID = /^k-\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{6}$/

export function neueKursBoardId(datum: string, modul: BoardModul): string {
	return `${KURS_BOARD_PRAEFIX}${datum}-${modul}-${randomBytes(3).toString('hex')}`
}

/** Form des Link-Tokens: 24 Byte base64url */
export const LINK_TOKEN = /^[A-Za-z0-9_-]{32}$/

export function neuesLinkToken(): string {
	return randomBytes(24).toString('base64url')
}

export interface NeuesKursBoard {
	id: string
	modul: BoardModul
	datum: string
	trainer: string
	gruppe: string
	stand: string
	erstelltVon: { email: string; name: string }
}

export class KursBoardStore {
	private daten: KursBoardDatei | null = null
	private readonly datei: string

	constructor(datei: string) {
		this.datei = datei
	}

	private laden(): KursBoardDatei {
		if (this.daten) return this.daten
		if (!existsSync(this.datei)) {
			this.daten = { version: 1, boards: {} }
			return this.daten
		}
		let daten: KursBoardDatei
		try {
			daten = JSON.parse(readFileSync(this.datei, 'utf-8')) as KursBoardDatei
		} catch (err) {
			throw new Error(`Kurs-Boards nicht lesbar (${this.datei})`, { cause: err })
		}
		if (daten?.version !== 1 || typeof daten.boards !== 'object' || daten.boards === null) {
			throw new Error(`Kurs-Boards in unbekanntem Format (${this.datei})`)
		}
		this.daten = daten
		return daten
	}

	private speichern(daten: KursBoardDatei): void {
		mkdirSync(path.dirname(this.datei), { recursive: true })
		const tmp = `${this.datei}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
		writeFileSync(tmp, JSON.stringify(daten, null, 2), 'utf-8')
		renameSync(tmp, this.datei)
	}

	/** Wurde dieses Board gelöscht? Solche IDs werden nicht wieder vergeben. */
	warGeloescht(id: string): boolean {
		return this.laden().geloescht?.includes(id) ?? false
	}

	/** Kopie des Eintrags oder `null` */
	get(id: string): KursBoard | null {
		const board = Object.hasOwn(this.laden().boards, id) ? this.laden().boards[id] : undefined
		return board ? structuredClone(board) : null
	}

	alle(): KursBoard[] {
		return Object.values(this.laden().boards).map((b) => structuredClone(b))
	}

	/** Board zum Gruppenlink; vergleicht in konstanter Zeit mit jedem Token (kein frühes Ende). */
	perToken(token: string): KursBoard | null {
		const boards = Object.values(this.laden().boards)
		if (!LINK_TOKEN.test(token)) return null
		const gesucht = Buffer.from(token)
		let treffer: KursBoard | null = null
		for (const board of boards) {
			const vorhanden = Buffer.from(board.link.token)
			if (vorhanden.length === gesucht.length && timingSafeEqual(vorhanden, gesucht))
				treffer = board
		}
		return treffer ? structuredClone(treffer) : null
	}

	anlegen(eingabe: NeuesKursBoard): KursBoard {
		const daten = this.laden()
		if (Object.hasOwn(daten.boards, eingabe.id) || this.warGeloescht(eingabe.id)) {
			throw new Error(`Kurs-Board ${eingabe.id} gibt es schon`)
		}
		const board: KursBoard = {
			id: eingabe.id,
			modul: eingabe.modul,
			datum: eingabe.datum,
			trainer: eingabe.trainer,
			gruppe: eingabe.gruppe,
			name: kursBoardName(eingabe),
			stand: eingabe.stand,
			erstelltVon: { email: eingabe.erstelltVon.email, name: eingabe.erstelltVon.name },
			erstelltAm: new Date().toISOString(),
			link: { token: neuesLinkToken(), version: 1, erneuertAm: null },
		}
		this.speichern({ ...daten, boards: { ...daten.boards, [board.id]: board } })
		daten.boards[board.id] = board
		return structuredClone(board)
	}

	/**
	 * Entfernt den Eintrag und merkt die ID als gelöscht. Gibt den entfernten Eintrag zurück, `null`, wenn es ihn nicht
	 * gibt. Schreibt zuerst die Datei; scheitert das, bleibt der Eintrag im Speicher unverändert (und wirft).
	 */
	loeschen(id: string): KursBoard | null {
		const daten = this.laden()
		const alt = Object.hasOwn(daten.boards, id) ? daten.boards[id] : undefined
		if (!alt) return null
		const rest = Object.fromEntries(Object.entries(daten.boards).filter(([k]) => k !== id))
		const geloescht = [...(daten.geloescht ?? []), id]
		this.speichern({ ...daten, boards: rest, geloescht })
		delete daten.boards[id]
		daten.geloescht = geloescht
		return structuredClone(alt)
	}

	/** Verwendet ein anderes Board diesen eingefrorenen Folienstand? */
	standBenutzt(stand: string): boolean {
		return Object.values(this.laden().boards).some((b) => b.stand === stand)
	}

	/** Trägt einen anderen Folienstand ein (slide-update.ts); `null`, wenn es das Board nicht gibt. */
	standSetzen(id: string, stand: string): KursBoard | null {
		const daten = this.laden()
		const alt = Object.hasOwn(daten.boards, id) ? daten.boards[id] : undefined
		if (!alt) return null
		const board: KursBoard = { ...alt, stand }
		this.speichern({ ...daten, boards: { ...daten.boards, [id]: board } })
		daten.boards[id] = board
		return structuredClone(board)
	}

	/** Neues Token, Version + 1; `null`, wenn es das Board nicht gibt. */
	linkErneuern(id: string): KursBoard | null {
		const daten = this.laden()
		const alt = Object.hasOwn(daten.boards, id) ? daten.boards[id] : undefined
		if (!alt) return null
		const board: KursBoard = {
			...alt,
			link: {
				token: neuesLinkToken(),
				version: alt.link.version + 1,
				erneuertAm: new Date().toISOString(),
			},
		}
		this.speichern({ ...daten, boards: { ...daten.boards, [id]: board } })
		daten.boards[id] = board
		return structuredClone(board)
	}
}

let standard: KursBoardStore | null = null

/** Store des Servers: `kurs-boards.json` neben users.json (AUTH_DATA_DIR, sonst server/data/). */
export function kursBoards(): KursBoardStore {
	if (!standard) {
		const dir = process.env.AUTH_DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url))
		standard = new KursBoardStore(path.join(dir, 'kurs-boards.json'))
	}
	return standard
}
