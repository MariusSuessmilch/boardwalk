import { t } from '../../i18n'
import { installationGruppenNamen, mitInstallationsNamen } from './gruppen-namen'
import type { BoardContentManifest } from './types'

/**
 * Modul-Auswahl des Clients. Die Liste der Module steht nur auf dem Server (Kursindex, server/board/courses.ts); der Client
 * nimmt das Modul aus /auth/status (`AuthUser.modul`, für Staff zusätzlich `boards`) und fragt die Dateien dieses
 * Moduls ab. Ein Board ist (Raum, Modul): Teilnehmer sehen immer das Board ihres Moduls. Staff arbeitet in
 * Vorlagen und Kurs-Boards (`bestimmeZiel`); das Board des eigenen Raums öffnet nur noch die Adresse `?modul=`.
 */

/**
 * Was der Client vom Kursindex weiß: der Kurs, dessen Boards direkt im Raumordner liegen (zweiteilige Dokumentnamen,
 * `rootFolder`), und der Standardkurs. Beides kommt aus `/auth/status` (`rootFolder`, `defaultModul`), in der lokalen
 * Vorschau (`?dev=1`, kein Server) aus `/board-content/courses.json`. Davor sind beide leer.
 */
export interface KursIndexInfo {
	rootFolder: string | null
	defaultModul: string | null
}

let kursIndex: KursIndexInfo = { rootFolder: null, defaultModul: null }

export function setzeKursIndex(info: Partial<KursIndexInfo>): void {
	kursIndex = { rootFolder: info.rootFolder ?? null, defaultModul: info.defaultModul ?? null }
}

/** Kurs, dessen Boards im Raumordner liegen; `null`, wenn kein Kurs das Merkmal hat. */
export function wurzelOrdnerModul(): string | null {
	return kursIndex.rootFolder
}

/** Modul von Nutzern ohne Angabe: der Standardkurs des Kursindex (leer, solange der Index nicht geladen ist). */
export function standardModul(): string {
	return kursIndex.defaultModul ?? ''
}

/** Standardkurs und Raumordner-Kurs aus dem Kursindex der Vorschau (`courses.json`: `default`, sonst der erste). */
export function kursIndexAusDatei(daten: unknown): KursIndexInfo {
	const kurse = (daten as { courses?: unknown } | null)?.courses
	const liste = Array.isArray(kurse)
		? (kurse as { id?: unknown; rootFolder?: unknown; default?: unknown }[]).filter(
				(c) => typeof c?.id === 'string',
			)
		: []
	return {
		rootFolder: (liste.find((c) => c.rootFolder === true)?.id as string | undefined) ?? null,
		defaultModul:
			((liste.find((c) => c.default === true) ?? liste[0])?.id as string | null) ?? null,
	}
}

/**
 * Lädt den Kursindex, wenn die Seite ihn nicht schon aus der Anmeldung (`initAuth`) hat: erst `/auth/status`, in der
 * lokalen Vorschau ohne Server `/board-content/courses.json`. Fehler bleiben still, die Angaben bleiben dann leer.
 */
export async function ladeKursIndex(fetchFn: typeof fetch = fetch): Promise<void> {
	try {
		const res = await fetchFn('/auth/status')
		if (res.ok) {
			const daten = (await res.json()) as {
				authenticated?: boolean
				rootFolder?: string | null
				defaultModul?: string | null
			}
			// ohne die Kursfelder (alter Serverprozess) ist nichts bekannt: nichts setzen, nichts raten
			if (
				daten.authenticated === true &&
				daten.rootFolder !== undefined &&
				daten.defaultModul !== undefined
			) {
				setzeKursIndex(daten)
				return
			}
		}
	} catch {
		// kein Server: die Vorschau liest den Index aus dem Paketordner
	}
	try {
		const res = await fetchFn('/board-content/courses.json')
		if (res.ok) {
			const info = kursIndexAusDatei(await res.json())
			// nur ein brauchbarer Index ersetzt, was die Seite schon weiß (die Antwort kann etwas anderes sein)
			if (info.defaultModul) setzeKursIndex(info)
		}
	} catch {
		// ohne Index bleiben die Angaben leer
	}
}

/** Modulnamen sind Ordnernamen unter public/board-content/ und server/board-content/ */
const MODUL_NAME = /^[a-z0-9-]{1,40}$/

/** Gültiger Modulname oder der Standard (für `?modul=` aus der Adresse, die jede Person ändern kann). */
export function gueltigesModul(wert: string | null | undefined): string {
	return wert && MODUL_NAME.test(wert) ? wert : standardModul()
}

export function manifestUrl(modul: string): string {
	return `/board-content/${modul}/manifest.json`
}

/**
 * The manifest address the server announced for a course (the list `boards`, or the user's own course); an uploaded
 * current version is not under `/board-content/`. Without an announcement (local preview, old server) the address is
 * built from the module name as before.
 */
export function manifestUrlVomServer(
	user: { modul?: string; manifestUrl?: string; boards?: readonly BoardWahl[] } | null,
	modul: string,
): string {
	const aus = user?.boards?.find((b) => b.modul === modul)?.manifestUrl
	if (aus && bekannteManifestUrl(aus)) return aus
	if (user?.manifestUrl && user.modul === modul && bekannteManifestUrl(user.manifestUrl)) {
		return user.manifestUrl
	}
	return manifestUrl(modul)
}

/**
 * Only the two shapes a server gives: a course's own files, or one frozen version of an uploaded course. Whatever else
 * an announcement carries (another origin, a path with `..`, a query) is not loaded.
 */
const MANIFEST_URL =
	/^\/(?:board-content\/[a-z0-9-]{1,40}|board\/inhalt\/[a-z0-9-]{1,40}@[0-9a-f]{12})\/manifest\.json$/

export function bekannteManifestUrl(url: unknown): url is string {
	return typeof url === 'string' && MANIFEST_URL.test(url)
}

export function leitfadenUrl(modul: string): string {
	return `/board/leitfaden/${modul}`
}

/** Ein Board, das Staff im Menü wählen kann (`/auth/status` → `user.boards`) */
export interface BoardWahl {
	modul: string
	name: string
	/** Where the server says the manifest is (`/auth/status`); without it the address is built from the module name */
	manifestUrl?: string
}

/** Schlüssel des zuletzt gewählten Moduls im localStorage (je Browser) */
export const GEMERKTES_MODUL_KEY = 'kurs-board-modul'

/** Zuletzt im Menü gewähltes Modul; `null`, wenn keins gemerkt ist oder der Speicher nicht geht. */
export function gemerktesModul(): string | null {
	try {
		return localStorage.getItem(GEMERKTES_MODUL_KEY)
	} catch {
		return null
	}
}

/** Merkt das Modul der zuletzt geöffneten Vorlage (Menü „Vorlagen“); ohne Speicher (privates Fenster, gesperrt) gilt beim Start das eigene Modul. */
export function merkeModul(modul: string): void {
	try {
		localStorage.setItem(GEMERKTES_MODUL_KEY, modul)
	} catch {
		// ohne Speicher: die Adresse trägt die Wahl
	}
}

/** Adresse der Vorlage eines Moduls (`?vorlage=`); `?board=` und `?modul=` entfallen (sie gingen dem Modul vor). */
export function vorlageAdresse(modul: string, href: string): string {
	const url = new URL(href)
	url.searchParams.set('vorlage', modul)
	url.searchParams.delete('board')
	url.searchParams.delete('modul')
	return url.toString()
}

/**
 * Modul für das Board.
 * - Staff (`user.boards`): `?modul=`, sonst die letzte Wahl (`gemerkt`), sonst `user.modul`; jeweils nur Module aus
 *   `boards` (der Server prüft trotzdem selbst).
 * - Teilnehmer: immer `user.modul`; ein `?modul=` in der Adresse zählt nicht.
 * - Nur im Dev-Server ohne Anmeldung (`?dev=1`, `user === null`) wählt `?modul=` das Modul, damit sich ein Modul
 *   lokal ohne Sync-Server ansehen lässt.
 */
export function boardModul(
	user: { modul?: string; boards?: readonly BoardWahl[] } | null,
	search: string,
	dev: boolean,
	gemerkt: string | null = null,
): string {
	const ausAdresse = new URLSearchParams(search).get('modul')
	if (!user) return dev ? gueltigesModul(ausAdresse) : standardModul()
	const boards = user.boards ?? []
	const waehlbar = (modul: string | null): modul is string =>
		modul !== null && boards.some((b) => b.modul === modul)
	if (waehlbar(ausAdresse)) return ausAdresse
	if (waehlbar(gemerkt)) return gemerkt
	return gueltigesModul(user.modul)
}

/** Fester Folienstand eines Kurs-Boards: `<modul>@<12 Hex>` (server/board/inhalte.ts, STAND_MUSTER) */
export const STAND_MUSTER = /^[a-z0-9-]{1,40}@[0-9a-f]{12}$/

/** ID eines Kurs-Boards (`k-<datum>-<modul>-<6 Hex>`); hier bewusst nur das enge Grundmuster. */
export const BOARD_ID_MUSTER = /^k-[a-z0-9-]{1,80}$/

/** Manifest-URL eines eingefrorenen Standes; `null`, wenn der Stand nicht dem Muster entspricht. */
export function standManifestUrl(stand: string | null | undefined): string | null {
	return typeof stand === 'string' && STAND_MUSTER.test(stand)
		? `/board/inhalt/${stand}/manifest.json`
		: null
}

/** Raum der Vorlage (server/board/module.ts): ein Board je Modul, gemeinsam für alle Trainer */
export const VORLAGE_RAUM = 'vorlage'

/** Das Board, das die Seite öffnet: Raum der Verbindung, Modul und Manifest. */
export interface BoardZiel {
	art: 'raum' | 'vorlage' | 'kurs-board'
	/** `courseId` der Verbindung */
	raum: string
	modul: string
	/** `/board-content/<modul>/manifest.json` oder `/board/inhalt/<stand>/manifest.json` */
	manifestUrl: string
	/** Voller Name des Kurs-Boards */
	name?: string
	/** Nur Kurs-Board */
	stand?: string
	/** Vorlage für Freelancer: nur Ansehen (der Server lässt nur Trainer schreiben) */
	nurLesen?: boolean
	/** Staff ohne Angabe in der Adresse (Start): Die Seite öffnet dazu das Panel „Kurs-Boards“ */
	start?: boolean
}

/** Eintrag der Liste `GET /board/kurs-boards` (nur die Felder, die der Client braucht) */
export interface KursBoardEintrag {
	id: string
	modul: string
	name: string
	stand: string
}

/** Die Angaben aus `/auth/status`, die das Ziel bestimmen */
export interface ZielNutzer {
	role?: string
	courseId?: string
	modul?: string
	/** Manifest of the user's own course as the server says it (`/auth/status`) */
	manifestUrl?: string
	boards?: readonly BoardWahl[]
	gast?: boolean
	kursBoard?: { id: string; name: string; stand: string } | null
}

export type ZielErgebnis = { ziel: BoardZiel } | { fehler: string }

const istStaffRolle = (user: ZielNutzer) => user.role === 'trainer' || user.role === 'freelancer'

function kursBoardZiel(eintrag: {
	id: string
	name: string
	stand: string
	modul?: string
}): ZielErgebnis {
	const manifest = standManifestUrl(eintrag.stand)
	if (!BOARD_ID_MUSTER.test(eintrag.id) || !manifest) {
		return {
			fehler: t(
				'The details of this course board are not valid.',
				'Die Angaben zum Kurs-Board sind ungültig.',
			),
		}
	}
	return {
		ziel: {
			art: 'kurs-board',
			raum: eintrag.id,
			modul: eintrag.modul ?? eintrag.stand.split('@')[0],
			manifestUrl: manifest,
			name: eintrag.name,
			stand: eintrag.stand,
		},
	}
}

/**
 * Welche Kurs-Boards der Server kennt, muss die Seite erst laden: nur bei Staff mit `?board=` (und ohne eigenes
 * Kurs-Board in der Anmeldung).
 */
export function brauchtKursBoardListe(user: ZielNutzer | null, search: string): boolean {
	if (!user || user.kursBoard || !istStaffRolle(user)) return false
	return new URLSearchParams(search).get('board') !== null
}

/**
 * Board-Ziel (reine Funktion, Spec „Board-Ziel“), in dieser Reihenfolge:
 * 1. Gast oder Teilnehmer mit `user.kursBoard`: immer dieses Kurs-Board; Parameter der Adresse zählen nicht.
 * 2. Staff mit `?board=<id>`: das Kurs-Board mit dieser ID aus `kursBoards` (Liste vom Server); unbekannt = Fehler.
 * 3. Staff mit `?vorlage=<modul>`: Raum `vorlage`, nur Module aus `user.boards`, aktuelles Manifest; Freelancer nur
 *    lesend.
 * 4. Staff ohne `?modul=` (Start): die Vorlage des zuletzt gewählten Moduls (`gemerkt`), sonst des eigenen, sonst
 *    des ersten aus `user.boards`; das Ziel trägt `start`. Staff arbeitet nur noch in Vorlagen und Kurs-Boards.
 * 5. Sonst das Board des eigenen Raums: Teilnehmer mit Konto immer (`user.modul`), Staff nur noch über die Adresse
 *    `?modul=` (`boardModul`).
 * Ohne Anmeldung (Dev-Server) gilt nur 5; `?modul=` gilt nie in 1 bis 3.
 */
export function bestimmeZiel(
	user: ZielNutzer | null,
	search: string,
	dev: boolean,
	gemerkt: string | null = null,
	kursBoards: readonly KursBoardEintrag[] | null = null,
): ZielErgebnis {
	const params = new URLSearchParams(search)
	if (user?.kursBoard) {
		const modul = user.modul && MODUL_NAME.test(user.modul) ? user.modul : undefined
		return kursBoardZiel({ ...user.kursBoard, modul })
	}
	if (user && istStaffRolle(user)) {
		const boardId = params.get('board')
		if (boardId !== null) {
			if (!BOARD_ID_MUSTER.test(boardId))
				return {
					fehler: t(
						'The board ID in the address is not valid.',
						'Die Board-ID in der Adresse ist ungültig.',
					),
				}
			const eintrag = kursBoards?.find((b) => b.id === boardId)
			if (!eintrag)
				return {
					fehler: t(
						`The course board “${boardId}” does not exist (or you cannot open it).`,
						`Das Kurs-Board „${boardId}“ gibt es nicht (oder es ist nicht abrufbar).`,
					),
				}
			return kursBoardZiel(eintrag)
		}
		const boards = user.boards ?? []
		const hatVorlage = (modul: string) => boards.some((b) => b.modul === modul)
		const start = !params.has('vorlage') && !params.has('modul') && boards.length > 0
		let vorlage = params.get('vorlage')
		if (start) {
			const wahl = boardModul(user, '', dev, gemerkt)
			vorlage = hatVorlage(wahl) ? wahl : boards[0].modul
		}
		if (vorlage !== null) {
			if (!MODUL_NAME.test(vorlage) || !hatVorlage(vorlage)) {
				return {
					fehler: t(
						`There is no template for the course “${vorlage}”.`,
						`Für das Modul „${vorlage}“ gibt es keine Vorlage.`,
					),
				}
			}
			return {
				ziel: {
					art: 'vorlage',
					raum: VORLAGE_RAUM,
					modul: vorlage,
					manifestUrl: manifestUrlVomServer(user, vorlage),
					...(user.role === 'freelancer' ? { nurLesen: true } : {}),
					...(start ? { start: true } : {}),
				},
			}
		}
	}
	const modul = boardModul(user, search, dev, gemerkt)
	return {
		ziel: {
			art: 'raum',
			raum: user?.courseId ?? 'lokal',
			modul,
			manifestUrl: manifestUrlVomServer(user, modul),
		},
	}
}

/** Liste der Kurs-Boards (nur Staff); Fehler mit verständlichem Grund. */
export async function ladeKursBoards(fetchFn: typeof fetch = fetch): Promise<KursBoardEintrag[]> {
	let res: Response
	try {
		res = await fetchFn('/board/kurs-boards', { credentials: 'same-origin' })
	} catch {
		throw new Error(
			t(
				'Could not load the list of course boards (no connection).',
				'Die Liste der Kurs-Boards lässt sich nicht laden (keine Verbindung).',
			),
		)
	}
	if (!res.ok) {
		throw new Error(
			t(
				`Could not load the list of course boards (HTTP ${res.status}).`,
				`Die Liste der Kurs-Boards lässt sich nicht laden (HTTP ${res.status}).`,
			),
		)
	}
	let daten: unknown
	try {
		daten = await res.json()
	} catch {
		throw new Error(
			t('The list of course boards cannot be read.', 'Die Liste der Kurs-Boards ist unlesbar.'),
		)
	}
	const boards = (daten as { boards?: unknown } | null)?.boards
	if (!Array.isArray(boards))
		throw new Error(
			t('The list of course boards cannot be read.', 'Die Liste der Kurs-Boards ist unlesbar.'),
		)
	return boards.flatMap((b: Record<string, unknown>) =>
		b &&
		typeof b.id === 'string' &&
		typeof b.modul === 'string' &&
		typeof b.name === 'string' &&
		typeof b.stand === 'string'
			? [{ id: b.id, modul: b.modul, name: b.name, stand: b.stand }]
			: [],
	)
}

/**
 * Lädt ein Manifest von `url`. Fehlt es (HTTP-Fehler, oder der Server liefert statt der Datei die Startseite),
 * wirft die Funktion eine verständliche Meldung statt eines JSON-Parse-Fehlers; `bezeichnung` steht darin.
 */
/**
 * Inhalt mit 401 abgewiesen: nginx liefert /board-content/ und der Sync-Server die eingefrorenen Stände unter
 * /board/inhalt/ nur mit gültiger Sitzung (abgelaufen, Nutzer gelöscht oder Gruppenlink erneuert).
 */
export class InhaltAbgewiesen extends Error {
	constructor() {
		super(
			t(
				'You are no longer signed in. Please open the link from your trainer again.',
				'Deine Anmeldung gilt nicht mehr. Bitte den Link vom Trainer erneut öffnen.',
			),
		)
		this.name = 'InhaltAbgewiesen'
	}
}

async function ladeManifestVon(
	url: string,
	bezeichnung: string,
	fetchFn: typeof fetch,
): Promise<BoardContentManifest> {
	const nichtDa = () =>
		new Error(
			t(
				`There is no board content for ${bezeichnung} yet (${url} is missing). Please tell your trainer.`,
				`Für ${bezeichnung} liegt noch kein Board-Inhalt vor (${url} fehlt). Bitte den Trainer informieren.`,
			),
		)
	let res: Response
	try {
		res = await fetchFn(url)
	} catch {
		throw new Error(
			t(
				`Could not load the board for ${bezeichnung} (no connection).`,
				`Das Board für ${bezeichnung} lässt sich nicht laden (keine Verbindung).`,
			),
		)
	}
	if (res.status === 401) throw new InhaltAbgewiesen()
	if (!res.ok) throw nichtDa()
	let manifest: BoardContentManifest
	try {
		manifest = (await res.json()) as BoardContentManifest
	} catch {
		throw nichtDa()
	}
	return mitInstallationsNamen(manifest, await installationGruppenNamen())
}

/** Lädt das Manifest eines Moduls (aktueller Stand). */
export function ladeManifest(
	modul: string,
	fetchFn: typeof fetch = fetch,
): Promise<BoardContentManifest> {
	return ladeManifestVon(
		manifestUrl(modul),
		t(`the course “${modul}”`, `den Kurs „${modul}“`),
		fetchFn,
	)
}

/** Manifest von einer Adresse, die `manifestUrlVomServer` oder `standManifestUrl` geliefert hat (Druckansicht). */
export function ladeManifestUnterAdresse(
	url: string,
	bezeichnung: string,
	fetchFn: typeof fetch = fetch,
): Promise<BoardContentManifest> {
	if (!bekannteManifestUrl(url))
		return Promise.reject(
			new Error(t('The manifest address is not valid.', 'Die Manifest-Adresse ist ungültig.')),
		)
	return ladeManifestVon(url, bezeichnung, fetchFn)
}

/** Lädt das Manifest des Board-Ziels: die Adresse steht im Ziel (aktueller Stand, hochgeladene Fassung oder eingefrorener Stand). */
export function ladeZielManifest(
	ziel: BoardZiel,
	fetchFn: typeof fetch = fetch,
): Promise<BoardContentManifest> {
	const bezeichnung =
		ziel.art === 'raum' || ziel.art === 'vorlage'
			? t(`the course “${ziel.modul}”`, `den Kurs „${ziel.modul}“`)
			: t(
					`the course board “${ziel.name ?? ziel.raum}”`,
					`das Kurs-Board „${ziel.name ?? ziel.raum}“`,
				)
	return ladeManifestVon(ziel.manifestUrl, bezeichnung, fetchFn)
}

/** Manifest eines eingefrorenen Standes (Druckansicht `?stand=`). */
export function ladeStandManifest(
	stand: string,
	fetchFn: typeof fetch = fetch,
): Promise<BoardContentManifest> {
	const url = standManifestUrl(stand)
	if (!url)
		return Promise.reject(
			new Error(
				t(
					'The slide version in the address is not valid.',
					'Der Folienstand in der Adresse ist ungültig.',
				),
			),
		)
	return ladeManifestVon(
		url,
		t(`the slide version “${stand}”`, `den Folienstand „${stand}“`),
		fetchFn,
	)
}
