import { setzeKursIndex } from './board/content/modul'

export interface AuthUser {
	/** Fehlt bei Gästen eines Kurs-Boards (Gruppenlink): nie anzeigen oder als Schlüssel nehmen, ohne zu prüfen */
	email?: string
	name: string
	role: 'trainer' | 'freelancer' | 'teilnehmer'
	courseId: string
	/** Kursmodul, bestimmt Manifest und Leitfaden (ohne Angabe der Standardkurs des Kursindex) */
	modul?: string
	/** Nur Staff: alle Module mit Board (Menü „Vorlagen“, Kurs-Boards anlegen, eigener Raum über `?modul=`; server/board/courses.ts) */
	boards?: { modul: string; name: string; manifestUrl?: string }[]
	/** Manifest of the user's own course as the server says it (an uploaded current version is not under /board-content/) */
	manifestUrl?: string
	/** Gast eines Kurs-Boards (Gruppenlink, ohne E-Mail und ohne Konto) */
	gast?: boolean
	/** Das Kurs-Board dieser Anmeldung (Gast oder eingeladener Teilnehmer); `courseId` ist dann seine ID */
	kursBoard?: { id: string; name: string; stand: string }
}

let _currentUser: AuthUser | null = null

/** So lange wartet die Statusabfrage höchstens auf den Server. */
export const AUTH_TIMEOUT_MS = 10_000

/**
 * Ergebnis der Statusabfrage: `abgemeldet` nur, wenn der Server es ausdrücklich sagt (`authenticated: false` oder 401);
 * Netzfehler, Zeitüberschreitung, 5xx und unlesbare Antworten heißen `nicht-erreichbar` (neuer Versuch lohnt).
 */
export type AuthStatus =
	| { status: 'angemeldet'; user: AuthUser }
	| { status: 'abgemeldet' }
	| { status: 'nicht-erreichbar' }

/** Beim Start (und bei jedem neuen Versuch): Anmeldung beim Server prüfen. */
export async function initAuth(): Promise<AuthStatus> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS)
	try {
		const res = await fetch('/auth/status', { signal: controller.signal })
		if (res.status === 401) return { status: 'abgemeldet' }
		if (!res.ok) return { status: 'nicht-erreichbar' }
		const data = await res.json()
		if (data?.authenticated === true && data.user) {
			// Ohne die Kursfelder (ein alter Serverprozess beim Neustart eines Deploys) ist der Kursindex unbekannt: Aus
			// einer Vermutung dürfen keine Dokumentnamen werden (der Server weist sie endgültig ab). Wie ein Netzfehler:
			// `nicht-erreichbar`, der Start versucht es nach Plan erneut (auth-gate.ts).
			if (data.rootFolder === undefined || data.defaultModul === undefined) {
				return { status: 'nicht-erreichbar' }
			}
			_currentUser = data.user
			// Kursindex für Dokumentnamen und Standardkurs (content/modul.ts)
			setzeKursIndex(data)
			return { status: 'angemeldet', user: data.user }
		}
		if (data?.authenticated === false) return { status: 'abgemeldet' }
	} catch {
		// Netzfehler, Zeitüberschreitung, keine JSON-Antwort
	} finally {
		clearTimeout(timer)
	}
	return { status: 'nicht-erreichbar' }
}

/** Die Kurse des Kursindex für Staff (`boards` aus `/auth/status`); leer ohne Anmeldung und für Teilnehmer. */
export function kursListe(): { modul: string; name: string }[] {
	return _currentUser?.boards ?? []
}

export function isStaff(): boolean {
	return _currentUser?.role === 'trainer' || _currentUser?.role === 'freelancer'
}

export function isTrainer(): boolean {
	return _currentUser?.role === 'trainer'
}

/**
 * Kurzlebiges Token für die Board-Anmeldung (WebSocket). connectBoard ruft es bei jedem Verbindungsaufbau und jeder
 * Wiederverbindung neu auf. Das session-Cookie ist HttpOnly und geht mit der Anfrage von selbst mit.
 * Sitzung ungültig (401): leeres Token, der Board-Server weist dann endgültig ab. Andere Fehler werfen; die
 * Verbindung gilt dann als vorübergehend gestört und versucht es später erneut.
 */
export async function fetchWsToken(): Promise<string> {
	const res = await fetch('/auth/ws-token', { cache: 'no-store' })
	if (res.status === 401) return ''
	if (!res.ok) throw new Error(`WebSocket-Token: HTTP ${res.status}`)
	const data = (await res.json()) as { token?: unknown }
	if (typeof data.token !== 'string') throw new Error('WebSocket-Token fehlt in der Antwort')
	return data.token
}
