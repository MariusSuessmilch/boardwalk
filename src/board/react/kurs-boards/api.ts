/**
 * Anfragen und Regeln für die Kurs-Boards (Server: server/board/kurs-board-routes.ts). Eigener Chunk mit dem
 * Panel; BoardPage lädt ihn nur für „Gruppenlink kopieren“ nach.
 */

import { defaultBoardNamePattern, formatBoardName } from '../../../../server/board/board-name'
import { copyText } from '../copy-text'
import { language, t } from '../../../i18n'

/** Höchstlänge von Trainer und Gruppe in Zeichen (server/board/kurs-boards.ts, TEXT_MAX) */
export const TEXT_MAX = 40

export interface KursBoardInfo {
	id: string
	modul: string
	datum: string
	trainer: string
	gruppe: string
	name: string
	stand: string
	erstelltVonName: string
	erstelltAm: string
	eigenes: boolean
	darfLinkErneuern: boolean
	darfLoeschen: boolean
	link: { token: string; version: number; erneuertAm: string | null }
}

export interface Eingabe {
	modul: string
	datum: string
	trainer: string
	gruppe: string
}

export interface Angelegt {
	board: KursBoardInfo
	link: KursBoardInfo['link']
	hinweise: string[]
}

/** Fehler einer Anfrage; `feld` nennt bei HTTP 400 das Eingabefeld */
export class ApiFehler extends Error {
	status: number
	feld?: string
	constructor(message: string, status: number, feld?: string) {
		super(message)
		this.status = status
		this.feld = feld
	}
}

/**
 * Gruppenlink für Teilnehmende. `adresse` ist die Adresse der Installation (`BASE_URL`, mit der Liste vom Server); leer
 * gilt die der geöffneten Seite.
 */
export function gruppenLink(token: string, adresse: string = ''): string {
	return `${adresse || window.location.origin}/g/${token}`
}

/** Einstellungen der Installation, die der Server mit der Liste schickt (server/board/installation.ts) */
export interface Einstellungen {
	/** Muster für den Namen eines neuen Kurs-Boards (`BOARD_NAME_PATTERN`) */
	namensmuster: string
	/** IANA-Zeitzone für „heute“ (`BOARD_TIMEZONE`); leer = Zeitzone des Browsers */
	zeitzone: string
	/** Adresse, unter der andere das Board erreichen (`BASE_URL`); leer = die der geöffneten Seite */
	adresse: string
}

/** Ohne Angabe des Servers gilt der Standard der Engine. */
export const STANDARD_EINSTELLUNGEN: Einstellungen = {
	namensmuster: defaultBoardNamePattern(language),
	zeitzone: '',
	adresse: '',
}

/** Heute als `JJJJ-MM-TT` in der Zeitzone der Installation (leer: die des Browsers) */
export function heute(zeitzone: string = '', jetzt: Date = new Date()): string {
	return new Intl.DateTimeFormat('sv-SE', {
		...(zeitzone ? { timeZone: zeitzone } : {}),
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	}).format(jetzt)
}

/** Name des Kurs-Boards nach dem Muster des Servers (`kursBoardName`, server/board/board-name.ts) */
export function vorschauName(
	e: {
		datum: string
		modulName: string
		trainer: string
		gruppe: string
	},
	muster: string = STANDARD_EINSTELLUNGEN.namensmuster,
): string {
	return formatBoardName(muster, {
		date: e.datum,
		course: e.modulName,
		trainer: e.trainer.trim(),
		group: e.gruppe.trim(),
	})
}

/** Prüft Trainer oder Gruppe wie der Server: getrimmt 1 bis 40 Zeichen. */
export function textFehler(wert: string, bezeichnung: 'Trainer' | 'Gruppe'): string | null {
	const laenge = [...wert.trim()].length
	if (laenge >= 1 && laenge <= TEXT_MAX) return null
	return bezeichnung === 'Trainer'
		? t(
				`The trainer name must be 1 to ${TEXT_MAX} characters long.`,
				`Der Name des Trainers muss 1 bis ${TEXT_MAX} Zeichen lang sein.`,
			)
		: t(
				`The group must be 1 to ${TEXT_MAX} characters long.`,
				`Die Gruppe muss 1 bis ${TEXT_MAX} Zeichen lang sein.`,
			)
}

async function fehlerAus(res: Response, standard: string): Promise<ApiFehler> {
	let daten: { error?: unknown; feld?: unknown } | null = null
	try {
		daten = await res.json()
	} catch {
		// keine JSON-Antwort
	}
	const text = typeof daten?.error === 'string' ? daten.error : standard
	const feld = res.status === 400 && typeof daten?.feld === 'string' ? daten.feld : undefined
	return new ApiFehler(text, res.status, feld)
}

async function sende(
	url: string,
	init: RequestInit | undefined,
	standard: string,
): Promise<Response> {
	let res: Response
	try {
		res = await fetch(url, { credentials: 'same-origin', ...init })
	} catch {
		throw new ApiFehler(t('No connection to the server.', 'Keine Verbindung zum Server.'), 0)
	}
	if (!res.ok) throw await fehlerAus(res, `${standard} (HTTP ${res.status}).`)
	return res
}

/** Liste der Kurs-Boards und die Einstellungen der Installation */
export interface KursBoardListe {
	boards: KursBoardInfo[]
	einstellungen: Einstellungen
}

/** Alle Kurs-Boards in der Reihenfolge des Servers (eigene zuerst), dazu die Einstellungen der Installation */
export async function ladeListeMitEinstellungen(): Promise<KursBoardListe> {
	const res = await sende(
		'/board/kurs-boards',
		undefined,
		t('The list cannot be loaded', 'Die Liste lässt sich nicht laden'),
	)
	let daten: {
		boards?: unknown
		namensmuster?: unknown
		zeitzone?: unknown
		adresse?: unknown
	} | null = null
	try {
		daten = await res.json()
	} catch {
		// unlesbar
	}
	if (!daten || !Array.isArray(daten.boards)) {
		throw new ApiFehler(
			t('The list of course boards cannot be read.', 'Die Liste der Kurs-Boards ist unlesbar.'),
			res.status,
		)
	}
	return {
		boards: daten.boards as KursBoardInfo[],
		einstellungen: {
			namensmuster:
				typeof daten.namensmuster === 'string' && daten.namensmuster
					? daten.namensmuster
					: STANDARD_EINSTELLUNGEN.namensmuster,
			zeitzone: typeof daten.zeitzone === 'string' ? daten.zeitzone : '',
			adresse: typeof daten.adresse === 'string' ? daten.adresse : '',
		},
	}
}

/** Alle Kurs-Boards in der Reihenfolge des Servers (eigene zuerst) */
export async function ladeListe(): Promise<KursBoardInfo[]> {
	return (await ladeListeMitEinstellungen()).boards
}

export async function legeAn(eingabe: Eingabe): Promise<Angelegt> {
	const res = await sende(
		'/board/kurs-boards',
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(eingabe),
		},
		t('The course board could not be created', 'Das Kurs-Board konnte nicht angelegt werden'),
	)
	return (await res.json()) as Angelegt
}

/** Neuer Gruppenlink; der alte gilt nicht mehr, Gäste fliegen vom Board. */
export async function erneuereLink(id: string): Promise<KursBoardInfo['link']> {
	const res = await sende(
		`/board/kurs-boards/${encodeURIComponent(id)}/link`,
		{ method: 'POST' },
		t('The link could not be renewed', 'Der Link konnte nicht erneuert werden'),
	)
	return ((await res.json()) as { link: KursBoardInfo['link'] }).link
}

/** Aktuelle Folien des Kurses auf ein bestehendes Board übernehmen; `updated` ist falsch, wenn es sie schon zeigt. */
export async function aktualisiereFolien(id: string): Promise<{ updated: boolean }> {
	const res = await sende(
		`/board/kurs-boards/${encodeURIComponent(id)}/slides`,
		{ method: 'POST' },
		t('The slides could not be updated', 'Die Folien konnten nicht aktualisiert werden'),
	)
	return (await res.json()) as { updated: boolean }
}

/** Gruppenlink eines Kurs-Boards in die Zwischenablage (Token aus der Liste des Servers). */
export async function kopiereGruppenlink(id: string): Promise<void> {
	const { boards, einstellungen } = await ladeListeMitEinstellungen()
	const board = boards.find((b) => b.id === id)
	if (!board)
		throw new ApiFehler(
			t('This course board no longer exists.', 'Das Kurs-Board gibt es nicht mehr.'),
			404,
		)
	await copyText(gruppenLink(board.link.token, einstellungen.adresse))
}

/** Antwort des Löschens; `hinweis` nur, wenn die Dateien auf dem Server bleiben */
export interface Geloescht {
	id: string
	dateienEntfernt: boolean
	hinweis?: string
	/** Der Server kannte das Board nicht mehr (404): ein früherer Versuch war schon durch, seine Antwort fehlt */
	bereitsGeloescht?: boolean
}

/**
 * Löscht ein Kurs-Board endgültig; der Server vergleicht `name` mit dem Namen des Boards. „Nicht gefunden“ gilt als
 * schon gelöscht (zum Beispiel, wenn die Antwort verloren ging und der Versuch wiederholt wird).
 */
export async function loescheBoard(id: string, name: string): Promise<Geloescht> {
	try {
		return await loescheBoardAnfrage(id, name)
	} catch (e) {
		if (e instanceof ApiFehler && e.status === 404) {
			return { id, dateienEntfernt: true, bereitsGeloescht: true }
		}
		throw e
	}
}

async function loescheBoardAnfrage(id: string, name: string): Promise<Geloescht> {
	const res = await sende(
		`/board/kurs-boards/${encodeURIComponent(id)}`,
		{
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name }),
		},
		t('The course board could not be deleted', 'Das Kurs-Board konnte nicht gelöscht werden'),
	)
	// Ein 200 mit unlesbarem Rumpf heißt trotzdem: gelöscht
	try {
		return (await res.json()) as Geloescht
	} catch {
		return { id, dateienEntfernt: true }
	}
}

/** Auf der Seite des gelöschten Boards: weiter zur Vorlage des Moduls. */
export function geheZurVorlage(modul: string): void {
	window.location.assign(`/?vorlage=${encodeURIComponent(modul)}`)
}

/** Steht gerade dieses Kurs-Board im Adressfeld (`/?board=<id>`)? */
export function istOffenesBoard(id: string): boolean {
	return new URLSearchParams(window.location.search).get('board') === id
}
