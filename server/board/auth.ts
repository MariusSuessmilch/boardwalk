/**
 * server/board/auth.ts — Zugriffsprüfung für den Board-Sync (Hocuspocus) und, über raumRecht, für die Assets.
 *
 * Token kommt ausschließlich aus der Hocuspocus-Auth-Nachricht. Raum, Rolle, Modul und Name kommen aus dem Konto
 * (kontoAusSitzung in server/auth.ts: users.json bzw. das Kurs-Board eines Gasts; aktueller Stand, nicht der im
 * Token eingefrorene). Ein Board ist (Raum, Modul), das Modul steht im Dokumentnamen (rooms.ts).
 *
 * Angenommen werden zwei Tokentypen, beide mit sessionVersion und für Nutzer wie Gäste:
 *   WebSocket-Token  so verbindet der Browser (GET /auth/ws-token, kurzlebig;
 *                    das session-Cookie ist HttpOnly)
 *   Session-Token    Tabs, die noch den Client von vor dieser Umstellung
 *                    geladen haben (Token aus dem Cookie im Speicher), und
 *                    Werkzeuge ohne Browser. Öffnet nichts Neues: Wer es hat,
 *                    kommt damit ohnehin an alle HTTP-Routen.
 *
 *   trainer/freelancer  eigener Raum, jedes Modul; kurs + arbeit schreibend
 *   teilnehmer          eigener Raum, nur das eigene Modul; kurs nur lesend, arbeit schreibend
 *
 * Reservierte Räume (module.ts), unabhängig von der courseId in users.json:
 *
 *   vorlage             Trainer schreiben, Freelancer lesen (kurs und arbeit), jedes Modul
 *   k-… (Kurs-Board)    nur mit Eintrag in kurs-boards.json und nur im Modul des Boards (sonst foreign-module, auch
 *                       für Staff); Staff jedes Kurs-Board schreibend, Gäste nur ihr Board (kurs nur lesend)
 *
 * Der Kontext, der an der Verbindung hängt, enthält nie die E-Mail; `userId`
 * ist ein anonymer, stabiler HMAC der E-Mail.
 */

import { createHmac } from 'node:crypto'
import {
	getServerSecret,
	getUser,
	istGastEmail,
	kontoAusSitzung,
	validateSessionToken,
	validateWsToken,
	type Konto,
	type UserRole,
} from '../auth.js'
import { kursBoards } from './kurs-boards.js'
import { istKursBoardRaum, istVorlageRaum, type BoardModul } from './module.js'
import { parseBoardDocName, type BoardDocRef } from './rooms.js'

export interface BoardContext {
	userId: string
	name: string
	role: UserRole
	courseId: string
	/** Modul des Boards, mit dem die Verbindung besteht (aus dem Dokumentnamen) */
	modul: BoardModul
	/** Gast über den Gruppenlink eines Kurs-Boards („Link erneuern“ schließt genau diese Verbindungen) */
	gast?: true
}

export interface BoardAccess {
	context: BoardContext
	readOnly: boolean
	/** geprüfter Dokumentname (Generation prüft server.ts, sie braucht das Kurs-Dokument) */
	ref: BoardDocRef
}

/**
 * `stale-generation`: Arbeitsdokument einer anderen als der aktuellen Generation (nach einem Reset). Der Client
 * wartet dann auf die neue Generation im Kurs-Dokument, statt aufzugeben.
 * `server-error`: unerwarteter Fehler beim Prüfen oder Laden (z. B. I/O); kein Urteil über den Zugriff, der Client
 * darf es später erneut versuchen.
 */
export type BoardDenyReason =
	| 'invalid-token'
	| 'unknown-user'
	| 'invalid-document'
	| 'foreign-room'
	| 'foreign-module'
	| 'stale-generation'
	| 'server-error'

/**
 * Abweisung mit `reason` (geht als permission-denied-Grund an den Client).
 * Bewusst ohne `message`: Hocuspocus loggt Hook-Fehler mit `message` per
 * console.error; wir loggen strukturiert selbst.
 */
export class BoardAccessDenied {
	readonly reason: BoardDenyReason
	constructor(reason: BoardDenyReason) {
		this.reason = reason
	}
}

/** Erste 16 Hex-Zeichen von HMAC-SHA256(Server-Secret, E-Mail). */
export function boardUserId(email: string): string {
	return createHmac('sha256', getServerSecret()).update(email).digest('hex').slice(0, 16)
}

export type RaumRecht = 'schreiben' | 'lesen'

/**
 * Recht des Kontos am Raum, gemeinsam für Board-Sync und Assets: `schreiben`, `lesen` oder `null` (kein Zugang).
 * Gewöhnliche Räume nur der eigene; Vorlage und Kurs-Boards siehe Kopf der Datei.
 */
export function raumRecht(konto: Konto, courseId: string): RaumRecht | null {
	const staff = konto.role === 'trainer' || konto.role === 'freelancer'
	if (istVorlageRaum(courseId)) {
		return konto.role === 'trainer' ? 'schreiben' : konto.role === 'freelancer' ? 'lesen' : null
	}
	if (istKursBoardRaum(courseId)) {
		if (!kursBoards().get(courseId)) return null
		return staff || konto.courseId === courseId ? 'schreiben' : null
	}
	return konto.courseId === courseId ? 'schreiben' : null
}

/** Prüft Token (WebSocket- oder Session-Token, siehe oben) + Dokumentname. Wirft BoardAccessDenied. */
export function authorizeBoardAccess(token: string, documentName: string): BoardAccess {
	const session = validateWsToken(token) ?? validateSessionToken(token)
	if (!session) throw new BoardAccessDenied('invalid-token')

	const konto = kontoAusSitzung(session)
	if (!konto) {
		// Nutzer gibt es noch, aber seine Sitzungen sind beendet (sessionVersion hochgezählt): Token gilt nicht mehr
		const bekannt = !istGastEmail(session.email) && getUser(session.email) !== null
		throw new BoardAccessDenied(bekannt ? 'invalid-token' : 'unknown-user')
	}

	const ref = parseBoardDocName(documentName)
	if (!ref) throw new BoardAccessDenied('invalid-document')

	const recht = raumRecht(konto, ref.courseId)
	if (!recht) throw new BoardAccessDenied('foreign-room')

	// Im Kurs-Board ist das Modul fest, auch für Staff
	const kursBoard = istKursBoardRaum(ref.courseId) ? kursBoards().get(ref.courseId) : null
	if (kursBoard && ref.modul !== kursBoard.modul) throw new BoardAccessDenied('foreign-module')

	const isStaff = konto.role === 'trainer' || konto.role === 'freelancer'
	// Teilnehmer nur im Board ihres Moduls; Staff darf jedes Board des eigenen Raums öffnen (Adresse `?modul=`).
	if (!isStaff && ref.modul !== konto.modul) {
		throw new BoardAccessDenied('foreign-module')
	}
	const readOnly = recht === 'lesen' || (!isStaff && ref.kind === 'kurs')

	return {
		context: {
			userId: boardUserId(session.email),
			name: konto.name,
			role: konto.role,
			courseId: ref.courseId,
			modul: ref.modul,
			...(konto.gast ? { gast: true as const } : {}),
		},
		readOnly,
		ref,
	}
}
