/**
 * server/auth.ts — Core auth module für Boardwalk
 *
 * Verwaltet Nutzer (JSON-Datei), Invite-Tokens und HMAC-signierte Session-Tokens.
 * Keine externen Abhängigkeiten — nur Node.js built-ins (crypto, fs, path).
 */

import { t } from './language.js'
import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'fs'
import { fileURLToPath } from 'url'
import path from 'path'
import { logger } from './logger.js'
import { kursBoards } from './board/kurs-boards.js'
import { courses } from './board/courses.js'
import { istReservierterRaum, type BoardModul } from './board/module.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type UserRole = 'trainer' | 'freelancer' | 'teilnehmer'

export interface User {
	email: string
	name: string
	role: UserRole
	courseId: string
	/** Kursmodul; fehlt bei älteren Konten, dann gilt der Standardkurs des Kursindex (`userModul`) */
	modul?: BoardModul
	inviteToken: string
	/** Ablauf des Einladungslinks (ISO). Fehlt nur bei Altbestand bis zum ersten Lesen (migrateInviteExpiry). */
	inviteExpiresAt?: string
	createdAt: string
	/** Steht auch im Session-Token; Hochzählen beendet alle Sitzungen. Fehlt bei Altbestand = 0. */
	sessionVersion?: number
}

export interface UserStore {
	users: Record<string, User>
	serverSecret: string
}

export interface SessionPayload {
	email: string
	name: string
	role: UserRole
	/** Tokens von vor der Einführung haben keine Version = 0 */
	sessionVersion: number
	/** Ablauf (ms seit 1970) */
	expiresAt: number
	/** Token im Format von vor der sessionVersion (ohne diesen Teil); /auth/status stellt es auf das neue Format um */
	altesFormat?: true
}

// ---------------------------------------------------------------------------
// File path
// ---------------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.AUTH_DATA_DIR ?? path.join(__dirname, 'data')
const USERS_FILE = path.join(DATA_DIR, 'users.json')

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 Tage
const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_INVITE_TTL_DAYS = 14

/** Ablauf für einen jetzt ausgestellten Einladungslink: INVITE_TTL_DAYS Tage (Standard 14). */
function inviteExpiry(): string {
	const days = Number(process.env.INVITE_TTL_DAYS)
	const ttlDays = Number.isFinite(days) && days > 0 ? days : DEFAULT_INVITE_TTL_DAYS
	return new Date(Date.now() + ttlDays * DAY_MS).toISOString()
}

function newInviteToken(): string {
	return randomBytes(16).toString('hex') // 32-stelliger Hex-String
}

// ---------------------------------------------------------------------------
// Server secret (lazy-init, cached in memory)
// ---------------------------------------------------------------------------

let _cachedSecret: string | null = null

/**
 * Liefert das Server-Secret — entweder aus der Umgebungsvariable AUTH_SECRET,
 * dem gespeicherten Wert in users.json, oder generiert und speichert einen neuen Wert.
 */
export function getServerSecret(): string {
	if (_cachedSecret) return _cachedSecret

	// Umgebungsvariable hat Vorrang (Mindestlänge 32 Zeichen)
	if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32) {
		_cachedSecret = process.env.AUTH_SECRET
		return _cachedSecret
	}

	// Aus users.json lesen (wenn vorhanden und Secret gesetzt)
	const store = loadUsers()
	if (store.serverSecret) {
		_cachedSecret = store.serverSecret
		return _cachedSecret
	}

	// Neues Secret generieren und persistieren
	const newSecret = randomBytes(32).toString('hex') // 64-stelliger Hex-String
	store.serverSecret = newSecret
	saveUsers(store)
	_cachedSecret = newSecret
	return _cachedSecret
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** Liest users.json; legt Datei und Verzeichnis an wenn nicht vorhanden. */
export function loadUsers(): UserStore {
	if (!existsSync(DATA_DIR)) {
		mkdirSync(DATA_DIR, { recursive: true })
	}

	if (!existsSync(USERS_FILE)) {
		const empty: UserStore = { users: {}, serverSecret: '' }
		writeFileSync(USERS_FILE, JSON.stringify(empty, null, 2), 'utf-8')
		return empty
	}

	let store: UserStore
	try {
		const raw = readFileSync(USERS_FILE, 'utf-8')
		store = JSON.parse(raw) as UserStore
	} catch (err) {
		logger.error({ err }, '[auth] Fehler beim Laden von users.json, starte mit leerem Store')
		const empty: UserStore = { users: {}, serverSecret: '' }
		return empty
	}
	// Außerhalb des try: Ein Fehler hier darf nicht zum leeren Store führen.
	migrateInviteExpiry(store)
	return store
}

/**
 * Übergang für Einladungen von vor der Ablauffrist (ohne inviteExpiresAt): Beim ersten erfolgreichen Lesen bekommen
 * sie die volle Frist ab jetzt, gespeichert in users.json. So wird beim Deploy niemand ausgesperrt, und alte Links
 * laufen spätestens INVITE_TTL_DAYS nach dem ersten Start ab (sync.ts liest beim Start). Läuft nur mit erfolgreich
 * gelesener Datei; den leeren Store nach einem Lesefehler schreibt sie nie.
 */
function migrateInviteExpiry(store: UserStore): void {
	const missing = Object.values(store.users ?? {}).filter((u) => !u.inviteExpiresAt)
	if (missing.length === 0) return
	const expiresAt = inviteExpiry()
	for (const user of missing) user.inviteExpiresAt = expiresAt
	try {
		saveUsers(store)
		logger.info(
			{ count: missing.length, expiresAt },
			'[auth] Ablaufdatum für bestehende Einladungen gesetzt',
		)
	} catch (err) {
		logger.error({ err }, '[auth] Ablaufdatum für bestehende Einladungen nicht gespeichert')
	}
}

/** Schreibt UserStore atomar (synchron) in users.json. */
export function saveUsers(store: UserStore): void {
	if (!existsSync(DATA_DIR)) {
		mkdirSync(DATA_DIR, { recursive: true })
	}
	const tmp = USERS_FILE + '.tmp'
	writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8')
	renameSync(tmp, USERS_FILE)
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------

/**
 * Modul des Nutzers; Konten ohne Feld gelten als Standardkurs des Kursindex (`default`, sonst der erste). Das Modul gilt je Nutzer, nicht je Raum: Ein Board ist
 * (Raum, Modul), Teilnehmer sehen nur das Board ihres Moduls, Staff wählt im Menü jedes Board des eigenen Raums.
 */
export function userModul(user: Pick<User, 'modul'>): BoardModul {
	// Standardkurs des Index; ohne Index (leer) gibt es keinen, '' passt zu keinem Board
	return user.modul ?? courses().defaultCourse() ?? ''
}

// ---------------------------------------------------------------------------
// Konto aus der Sitzung (Nutzer aus users.json oder Gast eines Kurs-Boards)
// ---------------------------------------------------------------------------

/**
 * E-Mail-Form der Gäste (Gruppenlink eines Kurs-Boards): `gast/<raum>/<linkVersion>/<16 Hex>`. Kein Nutzer in
 * users.json darf so heißen (createUser), und eine solche Adresse wird nie in users.json nachgeschlagen.
 */
export const GAST_PRAEFIX = 'gast/'

/** Gast-Form, ohne Rücksicht auf Groß- und Kleinschreibung (auch `Gast/…` ist kein gewöhnlicher Nutzer). */
export function istGastEmail(email: string): boolean {
	return email.toLowerCase().startsWith(GAST_PRAEFIX)
}

/** Wer hinter einer gültigen Sitzung steht: Rolle, Raum und Modul aktuell (nicht die im Token eingefrorenen). */
export interface Konto {
	/** bei Gästen die Gast-Form (geht nie an den Client) */
	email: string
	name: string
	role: UserRole
	/** Raum; Altsystem-Default '000' für Nutzer ohne courseId */
	courseId: string
	modul: BoardModul
	/** Gast über den Gruppenlink eines Kurs-Boards (ohne Konto, nirgends gespeichert) */
	gast?: true
}

/** `gast/<raum>/<linkVersion>/<16 Hex>`: Raum und Version stehen im signierten Teil des Sitzungs-Tokens. */
const GAST_EMAIL = /^gast\/(k-[A-Za-z0-9_-]+)\/([1-9]\d{0,8})\/[0-9a-f]{16}$/

/**
 * Konto zur Sitzung, sonst `null` (Nutzer gelöscht, Sitzungen beendet, Gast-Link erneuert oder unbekannt).
 * Gewöhnliche Nutzer kommen aus users.json, und nur solange die sessionVersion des Tokens noch die des Nutzers ist
 * (isCurrentSession); eine Adresse in Gast-Form nie, sie gilt nur mit dem Kurs-Board ihres Raums und dessen aktueller
 * Link-Version (Raum und Modul dann von dort, Rolle immer teilnehmer; „Link erneuern“ beendet Gast-Sitzungen).
 * Gilt für Session- und WebSocket-Tokens gleich.
 */
export function kontoAusSitzung(
	session: Pick<SessionPayload, 'email' | 'name' | 'role'> & { sessionVersion?: number },
): Konto | null {
	if (istGastEmail(session.email)) {
		const m = GAST_EMAIL.exec(session.email)
		if (!m || session.role !== 'teilnehmer') return null
		const board = kursBoards().get(m[1])
		if (!board || board.link.version !== Number(m[2])) return null
		return {
			email: session.email,
			name: session.name,
			role: 'teilnehmer',
			courseId: board.id,
			modul: board.modul,
			gast: true,
		}
	}
	const user = getUser(session.email)
	if (!user || !isCurrentSession(session, user)) return null
	return {
		email: user.email,
		name: user.name,
		role: user.role,
		courseId: user.courseId || '000',
		modul: userModul(user),
	}
}

/** Meldung, wenn `email` oder `courseId` einem gewöhnlichen Nutzer nicht zusteht; sonst `null`. */
export function nutzerFehler(
	email: string | undefined,
	courseId: string | undefined,
): string | null {
	if (email !== undefined && istGastEmail(email)) {
		return t(
			'Email addresses like gast/… are reserved for course board guests',
			'E-Mail-Adressen der Form gast/… sind für Gäste der Kurs-Boards reserviert',
		)
	}
	if (courseId !== undefined && istReservierterRaum(courseId)) {
		return t(
			`Room "${courseId}" is reserved (template and course boards)`,
			`Raum "${courseId}" ist reserviert (Vorlage und Kurs-Boards)`,
		)
	}
	return null
}

// ---------------------------------------------------------------------------
// User management
// ---------------------------------------------------------------------------

/**
 * Erstellt einen neuen Nutzer mit automatisch generiertem Invite-Token (gültig INVITE_TTL_DAYS, Standard 14 Tage).
 * Gibt { user, inviteToken } zurück.
 * Wirft einen Fehler wenn die E-Mail bereits existiert (neuer Link für Bestehende: reissueInvite).
 */
export function createUser(
	email: string,
	name: string,
	role: UserRole,
	courseId: string = '000',
	modul?: BoardModul,
): { user: User; inviteToken: string } {
	const fehler = nutzerFehler(email, courseId)
	if (fehler) throw new Error(fehler)

	const store = loadUsers()

	if (store.users[email]) {
		throw new Error(
			t(`An account for "${email}" already exists`, `Nutzer "${email}" existiert bereits`),
		)
	}

	const inviteToken = newInviteToken()

	const user: User = {
		email,
		name,
		role,
		courseId,
		// ohne Angabe kein Feld: der Nutzer gilt als Standardkurs (userModul)
		...(modul ? { modul } : {}),
		inviteToken,
		inviteExpiresAt: inviteExpiry(),
		createdAt: new Date().toISOString(),
	}

	store.users[email] = user
	saveUsers(store)

	return { user, inviteToken }
}

/**
 * Entfernt einen Nutzer anhand der E-Mail.
 * Gibt true zurück wenn erfolgreich, false wenn nicht gefunden.
 */
export function removeUser(email: string): boolean {
	const store = loadUsers()

	if (!store.users[email]) return false

	delete store.users[email]
	saveUsers(store)
	return true
}

/**
 * Ändert die Rolle eines Nutzers.
 * Gibt true zurück wenn erfolgreich, false wenn nicht gefunden.
 */
export function setRole(email: string, role: UserRole): boolean {
	const store = loadUsers()

	if (!store.users[email]) return false

	store.users[email].role = role
	saveUsers(store)
	return true
}

/**
 * Ändert Kurs-ID und/oder Modul eines Nutzers. Im selben Raum dürfen Nutzer verschiedener Module sein.
 * Gibt true zurück wenn erfolgreich, false wenn nicht gefunden.
 */
export function setKurs(email: string, kurs: { courseId?: string; modul?: BoardModul }): boolean {
	const fehler = nutzerFehler(undefined, kurs.courseId)
	if (fehler) throw new Error(fehler)

	const store = loadUsers()
	const user = store.users[email]

	if (!user) return false

	if (kurs.courseId) user.courseId = kurs.courseId
	if (kurs.modul) user.modul = kurs.modul
	saveUsers(store)
	return true
}

/**
 * Ändert die Kurs-ID eines Nutzers.
 * Gibt true zurück wenn erfolgreich, false wenn nicht gefunden.
 */
export function setCourseId(email: string, courseId: string): boolean {
	return setKurs(email, { courseId })
}

/** Ändert das Modul eines Nutzers; Rückgabe wie `setKurs`. */
export function setModul(email: string, modul: BoardModul): boolean {
	return setKurs(email, { modul })
}

/**
 * Beendet alle Sitzungen eines Nutzers: zählt die sessionVersion hoch, ältere Session-Tokens gelten nicht mehr.
 * Gibt true zurück wenn erfolgreich, false wenn nicht gefunden.
 */
export function endSessions(email: string): boolean {
	const store = loadUsers()

	if (!store.users[email]) return false

	store.users[email].sessionVersion = (store.users[email].sessionVersion ?? 0) + 1
	saveUsers(store)
	return true
}

/**
 * Stellt den Einladungslink neu aus: neues Token mit voller Frist, das alte gilt sofort nicht mehr, alle Sitzungen
 * enden (sessionVersion +1). Gibt den geänderten Nutzer zurück, null wenn nicht gefunden.
 */
export function reissueInvite(email: string): User | null {
	const store = loadUsers()
	const user = store.users[email]

	if (!user) return null

	user.inviteToken = newInviteToken()
	user.inviteExpiresAt = inviteExpiry()
	user.sessionVersion = (user.sessionVersion ?? 0) + 1
	saveUsers(store)
	return user
}

/** Gibt alle Nutzer als Array zurück. */
export function listUsers(): User[] {
	const store = loadUsers()
	return Object.values(store.users)
}

/** Gibt einen einzelnen Nutzer zurück, oder null wenn nicht gefunden. */
export function getUser(email: string): User | null {
	const store = loadUsers()
	return store.users[email] ?? null
}

// ---------------------------------------------------------------------------
// Invite tokens
// ---------------------------------------------------------------------------

/**
 * Findet einen Nutzer anhand seines Invite-Tokens.
 * Bis inviteExpiresAt beliebig oft nutzbar (mehrere Geräte), danach `expired`; ein unlesbares Datum gilt als
 * abgelaufen. Neu ausstellen ersetzt das Token (reissueInvite).
 */
export function validateInviteToken(
	token: string,
): { user: User } | { error: 'invalid' | 'expired' } {
	const store = loadUsers()

	for (const user of Object.values(store.users)) {
		const a = Buffer.from(user.inviteToken)
		const b = Buffer.from(token)
		if (a.length === b.length && timingSafeEqual(a, b)) {
			const expiresAt = Date.parse(user.inviteExpiresAt ?? '')
			return Date.now() < expiresAt ? { user } : { error: 'expired' }
		}
	}

	return { error: 'invalid' }
}

// ---------------------------------------------------------------------------
// Session tokens
// ---------------------------------------------------------------------------

/**
 * Erstellt ein HMAC-signiertes Session-Token mit 30-Tage-Ablauf und der aktuellen sessionVersion des Nutzers
 * aus users.json (unbekannter Nutzer: 0).
 *
 * Format: base64url(email:role:name:expiry:sessionVersion) + "." + hmacSHA256(payload, secret)
 */
export function createSessionToken(email: string, role: UserRole, name: string): string {
	const secret = getServerSecret()
	const expiry = Date.now() + SESSION_TTL_MS
	const sessionVersion = aktuelleSessionVersion(email)

	// Payload als base64url kodieren (Doppelpunkte in email/name/role durch Encode schützen)
	const raw = `${encodeURIComponent(email)}:${encodeURIComponent(role)}:${encodeURIComponent(name)}:${expiry}:${sessionVersion}`
	const payload = Buffer.from(raw, 'utf-8').toString('base64url')

	const sig = createHmac('sha256', secret).update(payload).digest('base64url')

	return `${payload}.${sig}`
}

/** sessionVersion des Nutzers für ein neues Token; Gäste (nie in users.json nachgeschlagen) und Unbekannte: 0. */
function aktuelleSessionVersion(email: string): number {
	return istGastEmail(email) ? 0 : (getUser(email)?.sessionVersion ?? 0)
}

/** sessionVersion-Teil des Tokens: fehlt bei älteren Tokens (= 0), sonst nur ganze Zahl ≥ 0. */
function parseSessionVersion(raw: string | undefined): number | null {
	if (raw === undefined) return 0
	return /^\d+$/.test(raw) ? Number(raw) : null
}

/**
 * Validiert ein Session-Token.
 * Prüft Signatur und Ablaufdatum.
 * Gibt SessionPayload | null zurück.
 */
export function validateSessionToken(token: string): SessionPayload | null {
	if (!token || typeof token !== 'string') return null

	const dotIndex = token.lastIndexOf('.')
	if (dotIndex === -1) return null

	const payload = token.slice(0, dotIndex)
	const sig = token.slice(dotIndex + 1)

	if (!payload || !sig) return null

	// Signatur prüfen (timing-safe)
	const secret = getServerSecret()
	const expectedSig = createHmac('sha256', secret).update(payload).digest('base64url')

	let sigValid: boolean
	try {
		sigValid = timingSafeEqual(Buffer.from(sig, 'base64url'), Buffer.from(expectedSig, 'base64url'))
	} catch {
		return null
	}

	if (!sigValid) return null

	// Payload dekodieren
	let raw: string
	try {
		raw = Buffer.from(payload, 'base64url').toString('utf-8')
	} catch {
		return null
	}

	// Format: email:role:name:expiry:sessionVersion; Tokens von vor der sessionVersion enden mit expiry (= Version 0).
	// email, role und name sind URI-kodiert und enthalten deshalb nie einen Doppelpunkt.
	const parts = raw.split(':')
	if (![4, 5].includes(parts.length)) return null

	const [emailEncoded, roleEncoded, nameEncoded, expiryRaw, versionRaw] = parts
	const expiry = parseInt(expiryRaw, 10)
	const sessionVersion = parseSessionVersion(versionRaw)
	if (sessionVersion === null) return null

	if (isNaN(expiry)) return null

	// Ablauf prüfen
	if (Date.now() > expiry) return null

	let email: string
	let role: UserRole
	let name: string

	try {
		email = decodeURIComponent(emailEncoded)
		role = decodeURIComponent(roleEncoded) as UserRole
		name = decodeURIComponent(nameEncoded)
	} catch {
		return null
	}

	// Rolle validieren
	const validRoles: UserRole[] = ['trainer', 'freelancer', 'teilnehmer']
	if (!validRoles.includes(role)) return null

	return {
		email,
		name,
		role,
		sessionVersion,
		expiresAt: expiry,
		...(versionRaw === undefined ? { altesFormat: true as const } : {}),
	}
}

/**
 * Gilt das Token noch für diesen Nutzer? Nein, sobald seine Sitzungen beendet wurden (sessionVersion). Fehlt die
 * Version (Tokens von vor ihrer Einführung), gilt sie als 0 wie in validateSessionToken.
 */
export function isCurrentSession(session: { sessionVersion?: number }, user: User): boolean {
	return (session.sessionVersion ?? 0) === (user.sessionVersion ?? 0)
}

/**
 * Prüft ein Session-Token und liefert das Konto (kontoAusSitzung): Rolle, Name, Raum und Modul gelten nur von dort,
 * nie aus dem Token. null ohne Token, bei ungültigem oder abgelaufenem Token, unbekanntem Nutzer, beendeter Sitzung
 * oder erneuertem Gruppenlink.
 */
export function kontoAusToken(token: string | undefined): Konto | null {
	const session = token ? validateSessionToken(token) : null
	return session ? kontoAusSitzung(session) : null
}

// ---------------------------------------------------------------------------
// WebSocket tokens (Board-Anmeldung)
// ---------------------------------------------------------------------------

/**
 * Laufzeit eines WebSocket-Tokens. Der Board-Client holt es über GET /auth/ws-token direkt vor jedem Verbindungsaufbau,
 * weil er das HttpOnly-Cookie nicht lesen kann.
 */
export const WS_TOKEN_TTL_MS = 2 * 60 * 1000

/** Kennzeichen des Tokentyps; ein Session-Token beginnt nie so (base64url enthält keinen Punkt). */
const WS_TOKEN_PREFIX = 'ws.'

/**
 * Eigene Signatur: HMAC über `ws:<payload>`. Session-Tokens signieren den reinen base64url-Payload (nie mit
 * Doppelpunkt), deshalb gilt keine Signatur für beide Typen.
 */
function wsTokenSignature(payload: string): string {
	return createHmac('sha256', getServerSecret()).update(`ws:${payload}`).digest('base64url')
}

/**
 * Erstellt ein WebSocket-Token für die Board-Anmeldung (WS_TOKEN_TTL_MS gültig) für das Konto der Sitzung, mit der
 * aktuellen sessionVersion des Nutzers aus users.json (Gast oder unbekannt: 0). Gilt nur an /board-ws, nie an
 * HTTP-Routen. Rolle und Name stehen drin, weil ein Gast sie nur in seinem Token hat (kontoAusSitzung); bei
 * gewöhnlichen Nutzern gelten beide live aus users.json.
 *
 * Format: "ws." + base64url(email:role:name:expiry:sessionVersion) + "." + hmacSHA256("ws:" + payload, secret)
 */
export function createWsToken(konto: Pick<Konto, 'email' | 'name' | 'role'>): string {
	const expiry = Date.now() + WS_TOKEN_TTL_MS
	const sessionVersion = aktuelleSessionVersion(konto.email)
	const raw = [konto.email, konto.role, konto.name].map(encodeURIComponent).join(':')
	const payload = Buffer.from(`${raw}:${expiry}:${sessionVersion}`, 'utf-8').toString('base64url')
	return `${WS_TOKEN_PREFIX}${payload}.${wsTokenSignature(payload)}`
}

/**
 * Prüft Kennzeichen, Signatur und Ablauf eines WebSocket-Tokens. Konto und sessionVersion prüft der Aufrufer
 * (kontoAusSitzung).
 */
export function validateWsToken(token: string): SessionPayload | null {
	if (!token || typeof token !== 'string' || !token.startsWith(WS_TOKEN_PREFIX)) return null

	const rest = token.slice(WS_TOKEN_PREFIX.length)
	const dotIndex = rest.indexOf('.')
	if (dotIndex === -1) return null
	const payload = rest.slice(0, dotIndex)
	const sig = rest.slice(dotIndex + 1)
	if (!payload || !sig) return null

	let sigValid: boolean
	try {
		sigValid = timingSafeEqual(
			Buffer.from(sig, 'base64url'),
			Buffer.from(wsTokenSignature(payload), 'base64url'),
		)
	} catch {
		return null
	}
	if (!sigValid) return null

	const parts = Buffer.from(payload, 'base64url').toString('utf-8').split(':')
	if (parts.length !== 5) return null
	const [emailEncoded, roleEncoded, nameEncoded, expiryRaw, versionRaw] = parts
	if (!/^\d+$/.test(expiryRaw) || !/^\d+$/.test(versionRaw)) return null
	const expiresAt = Number(expiryRaw)
	if (Date.now() > expiresAt) return null

	try {
		const role = decodeURIComponent(roleEncoded) as UserRole
		if (!(['trainer', 'freelancer', 'teilnehmer'] as const).includes(role)) return null
		return {
			email: decodeURIComponent(emailEncoded),
			name: decodeURIComponent(nameEncoded),
			role,
			sessionVersion: Number(versionRaw),
			expiresAt,
		}
	} catch {
		return null
	}
}
