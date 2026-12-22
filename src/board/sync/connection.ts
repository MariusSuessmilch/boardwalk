import {
	HocuspocusProvider,
	HocuspocusProviderWebsocket,
	WebSocketStatus,
} from '@hocuspocus/provider'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { standardModul, wurzelOrdnerModul } from '../content/modul'
import { BoardStore, type RichText } from '../core'
import { KursState } from './kurs'
import { Presence } from './presence'
import { erzeugeQuizKanal, type QuizKanal } from './quiz-kanal'
import { steadyInterval } from './steady-tick'

/**
 * Verbindung zum Board-Sync-Server (server/board, Pfad /board-ws): eine
 * WebSocket-Verbindung, darüber zwei Dokumente eines Boards (Raum, Modul):
 * `<präfix>/kurs` und `<präfix>/arbeit@<n>` mit Präfix `<courseId>` (Automation)
 * bzw. `<courseId>/<modul>` (andere Module, boardDocPrefix; spiegelt
 * server/board/rooms.ts). Presence läuft nur über die Awareness von `arbeit`.
 * Reconnect (mit Backoff) übernimmt HocuspocusProviderWebsocket.
 *
 * Generationen: `n` steht in `kurs.session.arbeitGeneration` (schreibt nur der
 * Server). Das Arbeitsdokument wird erst geöffnet, wenn das Kurs-Dokument
 * abgeglichen ist. Wechselt `n` (Reset), entsteht ein frisches Y.Doc samt
 * Provider, Store und Presence; der alte Stand wird verworfen und nie in die
 * neue Generation hochgeladen. `subscribeArbeit` meldet den Wechsel (Editor:
 * `setStore`, `setPresence`; der Undo-Verlauf beginnt neu).
 *
 * Was dabei verloren geht, bleibt nicht still: `unsent` meldet lokale
 * Änderungen, die der Server noch nicht bestätigt hat (Warnung beim Verlassen,
 * Banner), `subscribeLoss` den Grund, wenn lokale Arbeit verworfen wird oder
 * nicht mehr gespeichert werden kann, samt der Texte zum Kopieren.
 */

export const BOARD_WS_PATH = '/board-ws'

export type BoardRole = 'trainer' | 'freelancer' | 'teilnehmer'

export interface BoardIdentity {
	/** anonyme, stabile ID (HMAC der E-Mail), nie die E-Mail */
	userId: string
	name: string
	role: BoardRole
}

/**
 * - `connecting`: erster Aufbau läuft (auch: Wechsel auf eine neue Generation nach einem Reset, neuer Abgleich nach
 *   einem zu großen Update)
 * - `synced`: beide Dokumente authentifiziert und abgeglichen
 * - `offline`: Verbindung weg oder vorübergehende Abweisung (Serverfehler); neuer Versuch mit Backoff, bis wieder `synced`
 * - `denied`: Server hat endgültig abgewiesen (Token, Nutzer, Raum, Dokumentname); kein weiterer Versuch
 * - `full`: Arbeitsdokument hat die Größengrenze erreicht (server/board/limits.ts) und nimmt keine Änderungen mehr an.
 *   Der Client liest mit frischem Dokument weiter (Inhalt, Presence, Folgen), schreibt aber nicht mehr (Editor
 *   schreibgeschützt); endet mit einem Reset (neue Generation)
 * - `too-large`: eine Änderung war auch nach einem neuen Abgleich noch zu groß; endgültig wie `denied` (kein weiterer
 *   Versuch, Editor schreibgeschützt, Seite neu laden)
 */
export type BoardStatus = 'connecting' | 'synced' | 'offline' | 'denied' | 'full' | 'too-large'

/** In diesen Zuständen darf der Editor nichts mehr ändern (abgewiesen, Dokument voll, Änderung zu groß). */
export function isReadOnlyStatus(status: BoardStatus): boolean {
	return status === 'denied' || status === 'full' || status === 'too-large'
}

export interface BoardStatusSource {
	get(): BoardStatus
	subscribe(listener: (status: BoardStatus) => void): () => void
}

/**
 * Warum lokale Arbeit verloren geht: `reset` = neue Generation (der alte Stand wird verworfen), `full` = das Dokument
 * hat abgelehnt und wird frisch gelesen, `too-large` = eine Änderung ist nicht speicherbar (bis zum Neuladen).
 */
export type LossReason = 'reset' | 'full' | 'too-large'

export interface BoardLoss {
	reason: LossReason
	/**
	 * Klartext der Shapes mit lokalen Änderungen, die der Server nicht bestätigt hat (Zeichenreihenfolge, ohne leere).
	 * Nur Texte: Zeichnungen, Lage, Bilder und Löschungen lassen sich nicht als Text retten.
	 */
	texts: string[]
}

/** Gibt es lokale Änderungen (Arbeits- oder Kurs-Dokument), die der Server noch nicht bestätigt hat? */
export interface BoardUnsentSource {
	get(): boolean
	subscribe(listener: (unsent: boolean) => void): () => void
}

/** Abweisung durch den Server; `reason` z. B. 'invalid-token', 'foreign-room', 'foreign-module'. */
export class BoardAccessError extends Error {
	readonly reason: string
	constructor(reason: string) {
		super(`Board-Zugriff abgewiesen: ${reason}`)
		this.name = 'BoardAccessError'
		this.reason = reason
	}
}

export interface ConnectBoardOptions {
	/** z. B. boardWsUrl() */
	url: string
	/**
	 * Token für die Auth-Nachricht. Funktion (Browser: `fetchWsToken` aus src/auth.ts): der Provider ruft sie bei jedem
	 * Verbindungsaufbau und jeder Wiederverbindung je Dokument neu auf, das kurzlebige WebSocket-Token ist also nie
	 * abgelaufen. Ein fester Wert (Tests, Werkzeuge) gilt für alle Versuche.
	 */
	token: string | (() => Promise<string>)
	courseId: string
	/** Modul des Boards; Standard ist der Standardkurs des Kursindex */
	modul?: string
	/** Nur außerhalb des Browsers (Tests): WebSocket-Implementierung, z. B. aus `ws` */
	WebSocketPolyfill?: unknown
	/**
	 * `false`: keine eigene Presence (Druckansicht des Backups). Der Awareness-State bleibt `{}`, die Verbindung
	 * taucht bei niemandem als Person auf. Default `true`.
	 */
	presence?: boolean
}

export interface BoardConnection {
	kursDoc: Y.Doc
	/** Arbeitsdokument der aktuellen Generation; wechselt beim Reset (`subscribeArbeit`) */
	readonly arbeitDoc: Y.Doc
	/** Arbeitsinhalt (Shapes) auf `arbeitDoc` */
	readonly store: BoardStore
	kurs: KursState
	/** Quiz: Antworten senden, Stände empfangen (über die Verbindung zum Kurs-Dokument). */
	readonly quiz: QuizKanal
	/** Presence über die Awareness von `arbeitDoc`; wechselt mit ihm */
	readonly presence: Presence
	/** Generation von `arbeitDoc`; `null`, solange das Kurs-Dokument noch nicht abgeglichen ist */
	readonly generation: number | null
	/**
	 * Neues Arbeitsdokument (Reset auf eine neue Generation, oder frisch abgeglichen nach `full`): `store`, `presence`
	 * und `arbeitDoc` sind danach neu.
	 */
	subscribeArbeit(listener: () => void): () => void
	/** löst mit dem ersten whoami auf, lehnt bei Abweisung ab (BoardAccessError) */
	me: Promise<BoardIdentity>
	status: BoardStatusSource
	/** Lokale Änderungen, die der Server noch nicht bestätigt hat */
	unsent: BoardUnsentSource
	/**
	 * Lokale Arbeit wird verworfen (Reset, `full`) oder ist nicht speicherbar (`too-large`). Bei Reset und `full` erst
	 * nach den `subscribeArbeit`-Listenern: Was der Editor beim Wechsel noch in den alten Store schreibt, ist dabei.
	 */
	subscribeLoss(listener: (loss: BoardLoss) => void): () => void
	/**
	 * Folienstand, den dieses Kurs-Board gerade zeigt: beim Verbinden und nach jedem Aktualisieren der Folien
	 * (server/board/slide-update.ts)
	 */
	subscribeSlides(listener: (stand: string) => void): () => void
	destroy(): void
}

/** Abweisungsgrund des Servers für eine nicht (mehr) aktuelle Generation (server/board/auth.ts). */
const STALE_GENERATION = 'stale-generation'

/**
 * Endgültige Abweisungen (server/board/auth.ts): ein neuer Versuch mit demselben Token scheitert wieder. Alle anderen
 * Gründe (z. B. `server-error` oder Hocuspocus' `permission-denied` nach einem Fehler beim Laden) gelten als
 * vorübergehend.
 */
const FINAL_DENIALS: ReadonlySet<string> = new Set([
	'invalid-token',
	'unknown-user',
	'foreign-room',
	'foreign-module',
	'invalid-document',
])

/** Backoff für neue Versuche nach vorübergehender Abweisung: 1 s, 2 s, 4 s … bis 30 s (±25 %). */
const RETRY_MIN_MS = 1000
const RETRY_MAX_MS = 30_000

/** Anwesenheit erneuern, wenn sie älter ist als dies (andere streichen eine Person nach 30 s); so oft wird nachgesehen. */
const PRESENCE_RENEW_MS = 14_000
const PRESENCE_TICK_MS = 5_000

/** Folge, wenn der Server ein Dokument schließt (Grund der CLOSE-Nachricht, server/board/limits.ts). */
export type CloseAction = 'offline' | 'reconnect' | 'again' | 'too-large' | 'full'

/**
 * - `update-too-large` (Update > 2 MiB): einmal neu verbinden; die Änderung geht dann im SyncStep2 mit (bis 8 MiB
 *   erlaubt). Kommt es vor dem nächsten Abgleich wieder (`retried`), aufgeben statt endlos neu zu verbinden.
 * - `document-too-large` (Arbeitsdokument > 100 MB): `full`.
 * - `Reset Connection` (Gruppenlink erneuert, Board gelöscht): `again`, sofort neu anmelden.
 * - sonst (Socket zu, Server beendet): `offline`, der Provider verbindet selbst neu.
 */
export function closeAction(reason: string | undefined, retried: boolean): CloseAction {
	if (reason === 'document-too-large') return 'full'
	if (reason === 'update-too-large') return retried ? 'too-large' : 'reconnect'
	if (reason === 'Reset Connection') return 'again'
	return 'offline'
}

/** Arbeitsdokument einer Generation mit allem, was daran hängt. */
interface Arbeit {
	doc: Y.Doc
	awareness: Awareness
	store: BoardStore
	presence: Presence
	provider: HocuspocusProvider | null
	generation: number | null
	/** Shapes mit lokalen Änderungen, die der Server noch nicht bestätigt hat (leer = nichts offen) */
	unsentIds: Set<string>
}

/** Klartext eines TipTap-Dokuments: Blöcke zeilenweise, Zeilenumbrüche als `\n`. */
function plainText(node: RichText): string {
	if (typeof node.text === 'string') return node.text
	if (node.type === 'hardBreak') return '\n'
	const children = node.content ?? []
	const inline = children.every((c) => typeof c.text === 'string' || c.type === 'hardBreak')
	return children.map(plainText).join(inline ? '' : '\n')
}

/** Texte der Shapes mit offenen lokalen Änderungen (BoardLoss.texts). */
function unsentTexts(target: Arbeit): string[] {
	return target.store.getAll().flatMap((shape) => {
		if (!target.unsentIds.has(shape.id) || !('richText' in shape.props)) return []
		const text = plainText(shape.props.richText as RichText)
		return text.trim() ? [text] : []
	})
}

/**
 * Präfix der Dokumentnamen eines Boards: `<courseId>` für den Kurs mit `rootFolder` im Kursindex (Namen wie vor den
 * Modulen), sonst `<courseId>/<modul>` (server/board/rooms.ts, boardPrefix). Den Kurs kennt der Client aus der
 * Anmeldung (`/auth/status`) bzw. dem Kursindex der Vorschau (content/modul.ts).
 */
export function boardDocPrefix(courseId: string, modul: string = standardModul()): string {
	return modul === wurzelOrdnerModul() ? courseId : `${courseId}/${modul}`
}

/** `ws(s)://<host>/board-ws` zur aktuellen Seite (Vite-Dev: per Proxy auf den Sync-Server). */
export function boardWsUrl(
	location: Pick<Location, 'protocol' | 'host'> = window.location,
): string {
	const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
	return `${protocol}//${location.host}${BOARD_WS_PATH}`
}

interface WhoamiMessage {
	type: 'whoami'
	userId: string
	name: string
	role: BoardRole
	readOnly: boolean
}

function parseWhoami(payload: string): WhoamiMessage | null {
	let msg: unknown
	try {
		msg = JSON.parse(payload)
	} catch {
		return null
	}
	if (!msg || typeof msg !== 'object') return null
	const m = msg as Partial<WhoamiMessage>
	if (m.type !== 'whoami' || typeof m.userId !== 'string' || typeof m.name !== 'string') return null
	if (m.role !== 'trainer' && m.role !== 'freelancer' && m.role !== 'teilnehmer') return null
	return {
		type: 'whoami',
		userId: m.userId,
		name: m.name,
		role: m.role,
		readOnly: m.readOnly === true,
	}
}

/** Folienstand aus `{ type: 'slides', stand }` (server/board/slide-update.ts), sonst `null`. */
function parseSlides(payload: string): string | null {
	try {
		const msg = JSON.parse(payload) as { type?: unknown; stand?: unknown } | null
		return msg?.type === 'slides' && typeof msg.stand === 'string' ? msg.stand : null
	} catch {
		return null
	}
}

export function connectBoard(options: ConnectBoardOptions): BoardConnection {
	const { url, token, courseId } = options
	const prefix = boardDocPrefix(courseId, options.modul)
	const withPresence = options.presence !== false
	const socket = new HocuspocusProviderWebsocket({
		url,
		...(options.WebSocketPolyfill ? { WebSocketPolyfill: options.WebSocketPolyfill } : {}),
	})

	const kursDoc = new Y.Doc()
	const kurs = new KursState(kursDoc, { readOnly: true })
	let identity: { id: string; name: string } | null = null

	// Quiz-Kanal (Plan Quiz, 2.3): gesendet wird nur bei authentifiziertem Kurs-Dokument und offenem Socket, damit der
	// Provider nichts puffert und nach dem Wiederaufbau verspätet nachschickt.
	const quizKanal = erzeugeQuizKanal({
		senden: (text) => {
			if (destroyed || !quizVerbunden()) return false
			kursProvider.sendStateless(text)
			return true
		},
		verbunden: () => quizVerbunden(),
	})
	// `readyState === 1` (OPEN): Hängt die Verbindung, schließt der Provider den Socket (CLOSING), `status` und
	// `isAuthenticated` gelten aber noch Sekunden; was er dann annimmt, puffert er und schickt es nach dem Wiederaufbau doch.
	const quizVerbunden = () =>
		!destroyed &&
		kursProvider.isAuthenticated &&
		socket.status === WebSocketStatus.Connected &&
		socket.webSocket?.readyState === 1

	// --- Nicht gesendete lokale Änderungen ---
	// Lokal ist, was nicht der Provider eingespielt hat. Offen bleibt es, bis der Server alles Gesendete bestätigt hat:
	// Hocuspocus zählt die ausstehenden Bestätigungen (`unsyncedChanges`, 0 = alles angekommen; nach einem neuen Abgleich
	// trägt der SyncStep2 alle lokalen Änderungen). Der Zähler allein taugt nicht als Anzeige: Er steht bei jedem
	// Verbindungsaufbau auf 1, auch ohne eigene Änderung, und zählt Nachrichten statt Änderungen.
	let kursUnsent = false
	let unsentShown = false
	const unsentListeners = new Set<(unsent: boolean) => void>()
	const isUnsent = () => kursUnsent || arbeit.unsentIds.size > 0
	const notifyUnsent = () => {
		const next = isUnsent()
		if (destroyed || next === unsentShown) return
		unsentShown = next
		for (const listener of unsentListeners) listener(next)
	}

	const createArbeit = (): Arbeit => {
		const doc = new Y.Doc()
		const awareness = new Awareness(doc)
		const presence = new Presence(awareness, { publish: withPresence })
		if (withPresence && identity) presence.setUser(identity)
		const target: Arbeit = {
			doc,
			awareness,
			store: new BoardStore(doc),
			presence,
			provider: null,
			generation: null,
			unsentIds: new Set(),
		}
		target.store.subscribe((ids, origin) => {
			if (target.provider && origin === target.provider) return
			for (const id of ids) target.unsentIds.add(id)
			if (target === arbeit) notifyUnsent()
		})
		return target
	}
	let arbeit = createArbeit()
	const arbeitListeners = new Set<() => void>()

	// y-protocols erneuert die eigene Anwesenheit alle 15 s, und die anderen streichen eine Person nach 30 s ohne
	// Lebenszeichen. In einem Tab im Hintergrund bremst der Browser diesen Takt auf einmal je Minute, die Person
	// verschwände immer wieder aus der Liste. Deshalb erneuert hier ein Takt, der nicht gebremst wird.
	const stopTick = withPresence
		? steadyInterval(() => {
				const { awareness } = arbeit
				const state = awareness.getLocalState()
				const seen = awareness.meta.get(awareness.clientID)?.lastUpdated ?? 0
				if (state && Date.now() - seen > PRESENCE_RENEW_MS) awareness.setLocalState(state)
			}, PRESENCE_TICK_MS)
		: () => {}

	// --- Verworfene Arbeit ---
	const lossListeners = new Set<(loss: BoardLoss) => void>()
	const reportLoss = (loss: BoardLoss) => {
		if (destroyed) return
		for (const listener of lossListeners) listener(loss)
	}

	// --- Status ---
	let status: BoardStatus = 'connecting'
	let destroyed = false
	const statusListeners = new Set<(status: BoardStatus) => void>()
	const setStatus = (next: BoardStatus) => {
		if (destroyed || status === 'denied' || status === 'too-large' || status === next) return
		status = next
		for (const listener of statusListeners) listener(status)
	}

	// --- Identität ---
	let resolveMe!: (identity: BoardIdentity) => void
	let rejectMe!: (err: BoardAccessError) => void
	const me = new Promise<BoardIdentity>((resolve, reject) => {
		resolveMe = resolve
		rejectMe = reject
	})
	// Wer `me` nicht abwartet, bekommt keine „unhandled rejection“.
	me.catch(() => {})

	const deny = (reason: string) => {
		setStatus('denied')
		rejectMe(new BoardAccessError(reason))
		// Ein neuer Versuch mit demselben Token würde wieder abgewiesen.
		socket.disconnect()
	}

	// Socket neu aufbauen (meldet beide Dokumente neu an: Token, Abgleich). Der Server lässt den Socket nach einer
	// Abweisung oder dem Schließen eines Dokuments offen, meldet das Dokument aber nicht von selbst wieder an.
	// `before` läuft, wenn der alte Socket zu ist und bevor der neue aufgeht.
	let restartTimer: ReturnType<typeof setTimeout> | null = null
	const beforeReconnect: (() => void)[] = []
	const restart = (delay: number, before?: () => void) => {
		if (before) beforeReconnect.push(before)
		if (restartTimer || destroyed || status === 'denied') return
		socket.disconnect()
		const attempt = () => {
			restartTimer = null
			if (destroyed || status === 'denied') return
			// connect() wirkt nicht, solange der alte Socket noch als verbunden gilt.
			if (socket.status === WebSocketStatus.Connected) {
				restartTimer = setTimeout(attempt, 50)
				return
			}
			for (const fn of beforeReconnect.splice(0)) fn()
			void socket.connect()
		}
		restartTimer = setTimeout(attempt, delay)
	}

	// Vorübergehende Abweisung: neu verbinden mit wachsendem Abstand; zurückgesetzt, sobald alles abgeglichen ist.
	let retries = 0
	const retryLater = () => {
		setStatus('offline')
		if (restartTimer) return
		restart(Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** retries) * (0.75 + Math.random() * 0.5))
		retries++
	}
	const onAuthFailed = (reason: string) => {
		if (FINAL_DENIALS.has(reason)) deny(reason)
		else retryLater()
	}

	// Größengrenzen (closeAction): `oversizeRetried` bis zum nächsten Abgleich, `full` bis zum nächsten Reset.
	let oversizeRetried = false
	let full = false
	const onDocClose = (reason: string | undefined, target: Arbeit | null) => {
		if (destroyed) return
		const action = closeAction(reason, oversizeRetried)
		if (action === 'again') {
			setStatus('connecting')
			restart(0)
		} else if (action === 'reconnect') {
			oversizeRetried = true
			setStatus('connecting')
			restart(0)
		} else if (action === 'too-large') {
			setStatus('too-large')
			socket.disconnect()
			// Die Status-Listener laufen synchron (der Editor schreibt dabei die laufende Eingabe noch in den Store).
			if (status === 'too-large') reportLoss({ reason: 'too-large', texts: unsentTexts(arbeit) })
		} else if (action === 'full' && target) {
			full = true
			setStatus('full')
			setTimeout(() => readFresh(target), 0) // erst nach dem Abarbeiten der CLOSE-Nachricht
		} else {
			setStatus('offline')
		}
	}

	/**
	 * Nach `full`: frisches Dokument derselben Generation, das nur liest (Inhalt, Presence, Folgen). Die abgelehnten
	 * lokalen Änderungen fallen weg (ihre Texte gehen mit der Meldung `full` mit); im SyncStep2 würden sie wieder
	 * abgelehnt. Der alte Provider meldet sich ab, solange der Socket noch offen ist; der neue erst auf dem neu
	 * aufgebauten Socket. Gleicher Dokumentname: auf demselben Socket hielte der Server die Abmeldung fest und wendete
	 * sie nach der nächsten Anmeldung auf den neuen an.
	 */
	const readFresh = (target: Arbeit) => {
		if (destroyed || arbeit !== target || target.generation === null) return
		const generation = target.generation
		const fresh = createArbeit()
		// followGeneration erkennt die Generation und hängt nicht selbst an
		fresh.generation = generation
		arbeit = fresh
		for (const listener of arbeitListeners) listener()
		discardArbeit(target, 'full')
		restart(0, () => {
			if (arbeit === fresh && !fresh.provider) attachArbeit(fresh, generation)
		})
	}

	const onWhoami = (payload: string, isKurs: boolean) => {
		const msg = parseWhoami(payload)
		if (!msg) return
		if (isKurs) kurs.setReadOnly(msg.readOnly)
		identity = { id: msg.userId, name: msg.name }
		if (withPresence) arbeit.presence.setUser(identity)
		resolveMe({ userId: msg.userId, name: msg.name, role: msg.role })
	}

	const checkSynced = () => {
		if (!kursProvider.isSynced || !arbeit.provider?.isSynced) return
		retries = 0
		oversizeRetried = false
		setStatus(full ? 'full' : 'synced')
	}

	const attachArbeit = (target: Arbeit, generation: number) => {
		target.generation = generation
		target.provider = new HocuspocusProvider({
			websocketProvider: socket,
			name: `${prefix}/arbeit@${generation}`,
			document: target.doc,
			awareness: target.awareness,
			token,
			onAuthenticationFailed: ({ reason }) => {
				// Reset kam dazwischen: die neue Generation kommt gleich über das Kurs-Dokument.
				if (reason === STALE_GENERATION) setStatus('connecting')
				else onAuthFailed(reason)
			},
			onSynced: checkSynced,
			onClose: ({ event }) => onDocClose(event?.reason, target),
			onStateless: ({ payload }) => onWhoami(payload, false),
			onUnsyncedChanges: ({ number }) => {
				if (number !== 0 || target.unsentIds.size === 0) return
				target.unsentIds.clear()
				if (target === arbeit) notifyUnsent()
			},
		})
		target.provider.attach()
	}

	const destroyArbeit = (target: Arbeit) => {
		// provider.destroy() zerstört auch die Awareness
		target.provider?.destroy()
		if (!target.provider) target.awareness.destroy()
		target.presence.destroy()
		target.store.destroy()
		target.doc.destroy()
	}

	/**
	 * Altes Arbeitsdokument verwerfen, nachdem `arbeit` gewechselt hat und die Listener gelaufen sind: Texte der nicht
	 * bestätigten Änderungen (samt dem, was der Editor beim Wechsel noch hineingeschrieben hat) gehen mit der Meldung.
	 */
	const discardArbeit = (old: Arbeit, reason: LossReason) => {
		const texts = unsentTexts(old)
		destroyArbeit(old)
		notifyUnsent()
		reportLoss({ reason, texts })
	}

	let slidesStand: string | null = null
	const slidesListeners = new Set<(stand: string) => void>()

	/** Kurs-Dokument abgeglichen bzw. geändert: Arbeitsdokument der aktuellen Generation öffnen. */
	let kursSynced = false
	const followGeneration = () => {
		if (!kursSynced || destroyed) return
		const generation = kurs.getArbeitGeneration()
		if (arbeit.generation === generation) return
		if (arbeit.generation === null) {
			attachArbeit(arbeit, generation)
			return
		}
		// Reset: frisches Dokument, der alte Stand wird nicht übernommen (nicht Bestätigtes nur als Text in der Meldung).
		full = false
		const old = arbeit
		arbeit = createArbeit()
		setStatus('connecting')
		attachArbeit(arbeit, generation)
		for (const listener of arbeitListeners) listener()
		discardArbeit(old, 'reset')
	}

	const kursProvider = new HocuspocusProvider({
		websocketProvider: socket,
		name: `${prefix}/kurs`,
		document: kursDoc,
		token,
		// Presence läuft über `arbeit`; dort ist Awareness an (hält auch die Verbindung wach).
		awareness: null,
		onAuthenticated: ({ scope }) => {
			kurs.setReadOnly(scope === 'readonly')
			quizKanal.verbindungGeaendert()
		},
		onAuthenticationFailed: ({ reason }) => {
			quizKanal.verbindungGeaendert()
			onAuthFailed(reason)
		},
		onSynced: () => {
			kursSynced = true
			followGeneration()
			checkSynced()
		},
		onClose: ({ event }) => {
			quizKanal.verbindungGeaendert()
			onDocClose(event?.reason, null)
		},
		onStateless: ({ payload }) => {
			onWhoami(payload, true)
			quizKanal.empfange(payload)
			const stand = parseSlides(payload)
			if (stand === null) return
			slidesStand = stand
			for (const listener of [...slidesListeners]) listener(stand)
		},
		onUnsyncedChanges: ({ number }) => {
			if (number !== 0 || !kursUnsent) return
			kursUnsent = false
			notifyUnsent()
		},
	})
	const onKursUpdate = (_update: Uint8Array, origin: unknown) => {
		if (origin === kursProvider) return
		kursUnsent = true
		notifyUnsent()
	}
	kursDoc.on('update', onKursUpdate)
	const unsubscribeSession = kurs.subscribeSession(followGeneration)

	socket.on('status', ({ status: ws }: { status: WebSocketStatus }) => {
		if (ws === WebSocketStatus.Disconnected) setStatus('offline')
		quizKanal.verbindungGeaendert()
	})
	kursProvider.attach()

	return {
		kursDoc,
		get arbeitDoc() {
			return arbeit.doc
		},
		get store() {
			return arbeit.store
		},
		kurs,
		quiz: quizKanal,
		get presence() {
			return arbeit.presence
		},
		get generation() {
			return arbeit.generation
		},
		subscribeArbeit: (listener) => {
			arbeitListeners.add(listener)
			return () => arbeitListeners.delete(listener)
		},
		me,
		status: {
			get: () => status,
			subscribe: (listener) => {
				statusListeners.add(listener)
				return () => statusListeners.delete(listener)
			},
		},
		unsent: {
			get: isUnsent,
			subscribe: (listener) => {
				unsentListeners.add(listener)
				return () => unsentListeners.delete(listener)
			},
		},
		subscribeLoss: (listener) => {
			lossListeners.add(listener)
			return () => lossListeners.delete(listener)
		},
		subscribeSlides: (listener) => {
			slidesListeners.add(listener)
			if (slidesStand !== null) listener(slidesStand)
			return () => slidesListeners.delete(listener)
		},
		destroy: () => {
			if (destroyed) return
			destroyed = true
			stopTick()
			if (restartTimer) clearTimeout(restartTimer)
			statusListeners.clear()
			arbeitListeners.clear()
			unsentListeners.clear()
			lossListeners.clear()
			slidesListeners.clear()
			kursDoc.off('update', onKursUpdate)
			unsubscribeSession()
			destroyArbeit(arbeit)
			kursProvider.destroy()
			socket.destroy()
		},
	}
}
