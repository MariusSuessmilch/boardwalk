/**
 * server/board/quiz.ts: Quiz auf dem Board (Plan `docs/superpowers/plans/2026-11-21-quiz.md`, Teil 2).
 *
 * Staff steuert das Quiz über die Y.Map `quiz` des Kurs-Dokuments (ein JSON-Wert je Quiz). Teilnehmende schicken
 * ihre Antwort als Stateless-Nachricht über ihre schreibgeschützte Verbindung zum Kurs-Dokument. Der Server prüft sie,
 * hält je Board den Durchlauf je Quiz im Speicher und in `quiz.json` (quiz-ablage.ts), schreibt nur Summen in die
 * server-eigene Y.Map `quizStand` und schickt Namen und Einzelantworten per Stateless-Nachricht nur an Staff.
 * Er kennt die Fragen nicht: Er braucht nur Hash, Zahl der Fragen und vier Antworten je Frage.
 *
 * Nachrichten eines Boards laufen nacheinander (eine Promise-Kette je Board). Kein Fehler darf den Prozess beenden:
 * Hocuspocus ruft den Stateless-Hook ohne await, eine Ablehnung bliebe unbehandelt; `nachricht` fängt deshalb alles
 * und antwortet mit `quiz-fehler`/`server`. Dasselbe gilt für alle Timer-Rückrufe.
 */

import type { Connection, Document, Hocuspocus, LocalTransactionOrigin } from '@hocuspocus/server'
import { isTransactionOrigin } from '@hocuspocus/server'
import type { Logger } from 'pino'
import type { BoardContext } from './auth.js'
import type { BoardPersistence } from './persistence.js'
import { istVorlageRaum } from './module.js'
import { isBoardContext } from './presence.js'
import {
	QUIZ_MAX_PERSONEN,
	QUIZ_MAX_QUIZZE_JE_BOARD,
	QUIZ_RATE,
	QUIZ_SCHLUESSEL_MUSTER,
	QUIZ_STAND_MAP,
	QUIZ_STEUERUNG_MAP,
	leseNachrichtAnServer,
	leseSteuerung,
	leseSumme,
	type QuizAntwortNachricht,
	type QuizAntwortwert,
	type QuizAnClient,
	type QuizFehlerGrund,
	type QuizPhase,
	type QuizSteuerung,
} from './quiz-protokoll.js'
import { dateiAblage, type QuizAblage } from './quiz-ablage.js'
import { istRaumVerworfen } from './verworfene-raeume.js'
import {
	Takt,
	neuerDurchlauf,
	passt,
	pruefeAntwort,
	staffPersonen,
	summe,
	type QuizDurchlauf,
} from './quiz-regeln.js'
import { boardDocName, boardPrefix, parseBoardDocName, type BoardKey } from './rooms.js'

/** Kontext der server-eigenen Schreibzugriffe; kein BoardContext, zählt nicht als Aktivität. */
export const QUIZ_CONTEXT = Object.freeze({ server: 'board-quiz' })
const QUIZ_ORIGIN: LocalTransactionOrigin = { source: 'local', context: QUIZ_CONTEXT }

export interface BoardQuizOptions {
	hocuspocus: Hocuspocus
	/** Speicher der Dokumente; der Reset speichert das Kurs-Dokument selbst (wie `writeGeneration`) */
	persistence: Pick<BoardPersistence, 'store'>
	dataDir: string
	logger: Logger
	/** Speicher von `quiz.json` (Default: Datei im Ordner des Boards) */
	ablage?: QuizAblage
	/** ms bis zum Schreiben nach der letzten Änderung (Default 1000) */
	speicherVerzoegerungMs?: number
	/** spätestens nach so vielen ms wird geschrieben (Default 5000) */
	speicherHoechstensMs?: number
	/** Bündelung der Nachrichten an Staff (Default 250) */
	staffVerzoegerungMs?: number
	jetzt?: () => number
	/** Höchstzahl Personen je Durchlauf (Default QUIZ_MAX_PERSONEN; Tests) */
	maxPersonen?: number
}

/** Was Hocuspocus dem Hook `onStateless` übergibt. */
export interface QuizStatelessPayload {
	connection: Connection
	documentName: string
	document: Document
	payload: string
}

export interface BoardQuiz {
	/** `afterLoadDocument` eines Kurs-Dokuments: Beobachter, Ablage laden, abgleichen. Wirft nie. */
	dokumentGeladen(documentName: string, document: Document): Promise<void>
	/** `onStateless`: Wirft nie. */
	nachricht(payload: QuizStatelessPayload): Promise<void>
	/** `connected` (nach whoami): Wirft nie. */
	verbunden(connection: Connection, documentName: string): Promise<void>
	/** `onDisconnect` */
	getrennt(documentName: string): void
	/** `afterUnloadDocument` eines Kurs-Dokuments: schreibt sofort. Wirft nie. */
	entladen(documentName: string): Promise<void>
	/** Leert `quiz`, `quizStand` und `quiz.json` des Boards (Board-Reset). */
	zuruecksetzen(board: BoardKey): Promise<void>
	/** Schreibt alle ausstehenden Ablagen sofort (Herunterfahren). */
	flush(): Promise<void>
	/**
	 * Board wird gelöscht: Zustand und Zeitgeber verwerfen, nichts mehr schreiben, laufende Schreibvorgänge abwarten.
	 * Wirft nie.
	 */
	verwerfen(raum: string): Promise<void>
}

interface Zustand {
	board: BoardKey
	documentName: string
	document: Document
	quizze: Map<string, QuizDurchlauf>
	/** Schlüssel in `quiz`, die der Server beachtet (höchstens QUIZ_MAX_QUIZZE_JE_BOARD) */
	akzeptiert: Set<string>
	phasen: Map<string, QuizPhase>
	laden: Promise<void>
	geladen: boolean
	kette: Promise<void>
	takt: Takt
	nachrichten: number
	dirty: boolean
	ersteAenderung: number | null
	speicherTimer: ReturnType<typeof setTimeout> | null
	staffTimer: ReturnType<typeof setTimeout> | null
	schreiben: Promise<void>
}

type Konto = Pick<BoardContext, 'userId' | 'name' | 'role'> & {
	requestId?: string
}

const istStaff = (c: Konto) => c.role === 'trainer' || c.role === 'freelancer'
const istTeilnehmer = (c: Konto) => c.role === 'teilnehmer'
/**
 * Wer antworten darf: Teilnehmende (Gäste auch) immer; Staff nur in der Vorlage (Probelauf), im Kurs-Board und in
 * gewöhnlichen Räumen steuert Staff und spielt nicht mit.
 */
const spielt = (z: Zustand, c: Konto) =>
	istTeilnehmer(c) || (istStaff(c) && istVorlageRaum(z.board.courseId))

export function createBoardQuiz(options: BoardQuizOptions): BoardQuiz {
	const { hocuspocus } = options
	const log = options.logger
	const ablage = options.ablage ?? dateiAblage(options.dataDir, log)
	const speicherVerzoegerungMs = options.speicherVerzoegerungMs ?? 1000
	const speicherHoechstensMs = options.speicherHoechstensMs ?? 5000
	const staffVerzoegerungMs = options.staffVerzoegerungMs ?? 250
	const jetzt = options.jetzt ?? Date.now
	const maxPersonen = options.maxPersonen ?? QUIZ_MAX_PERSONEN

	const zustaende = new Map<string, Zustand>()
	/** laufendes Entladen je Board: ein neues Laden wartet darauf, sonst läse es eine alte `quiz.json` */
	const ausstehend = new Map<string, Promise<void>>()

	const kursRef = (documentName: string) => {
		const ref = parseBoardDocName(documentName)
		return ref?.kind === 'kurs' ? ref : null
	}

	function sende(connection: Connection, nachricht: QuizAnClient): void {
		try {
			connection.sendStateless(JSON.stringify(nachricht))
		} catch (err) {
			log.debug({ err }, 'Quiz-Nachricht nicht gesendet')
		}
	}

	const konto = (connection: Connection): Konto | null => {
		const c = connection.context as unknown
		return isBoardContext(c) ? (c as Konto) : null
	}

	function verbundeneSpieler(z: Zustand): { userId: string; name: string }[] {
		const aus = new Map<string, string>()
		for (const connection of z.document.getConnections()) {
			const c = konto(connection)
			if (c && spielt(z, c)) aus.set(c.userId, c.name)
		}
		return [...aus].map(([userId, name]) => ({ userId, name }))
	}

	const leereAntworten = (anzahl: number): QuizAntwortwert[] =>
		Array<QuizAntwortwert>(anzahl).fill(null)

	function meine(key: string, d: QuizDurchlauf, userId: string): QuizAnClient {
		const eintrag = Object.hasOwn(d.personen, userId) ? d.personen[userId] : null
		return {
			type: 'quiz-meine',
			quiz: key,
			lauf: d.lauf,
			antworten: eintrag ? [...eintrag.antworten] : leereAntworten(d.anzahl),
		}
	}

	function staffNachricht(z: Zustand, key: string, d: QuizDurchlauf): QuizAnClient {
		return {
			type: 'quiz-staff',
			quiz: key,
			lauf: d.lauf,
			hash: d.hash,
			anzahl: d.anzahl,
			personen: staffPersonen(d, verbundeneSpieler(z)),
		}
	}

	function sendeStaff(z: Zustand): void {
		if (z.staffTimer) clearTimeout(z.staffTimer)
		z.staffTimer = null
		if (!z.geladen || z.quizze.size === 0) return
		const empfaenger = [...z.document.getConnections()].filter((c) => {
			const k = konto(c)
			return k !== null && istStaff(k)
		})
		if (empfaenger.length === 0) return
		for (const [key, d] of z.quizze) {
			const nachricht = staffNachricht(z, key, d)
			for (const c of empfaenger) sende(c, nachricht)
		}
	}

	function staffVormerken(z: Zustand): void {
		if (z.staffTimer) return
		z.staffTimer = setTimeout(() => {
			try {
				sendeStaff(z)
			} catch (err) {
				log.error({ err, documentName: z.documentName }, 'Quiz-Nachricht fehlgeschlagen')
			}
		}, staffVerzoegerungMs)
		z.staffTimer.unref()
	}

	function schreibeZustand(z: Zustand): Promise<void> {
		if (z.speicherTimer) clearTimeout(z.speicherTimer)
		z.speicherTimer = null
		z.schreiben = z.schreiben.then(async () => {
			if (!z.dirty) return
			z.dirty = false
			z.ersteAenderung = null
			// gelöschtes Kurs-Board: nichts mehr schreiben (Namen und Antworten dürfen nicht zurückkommen)
			if (istRaumVerworfen(z.board.courseId)) return
			try {
				// nur angenommene Schlüssel, höchstens QUIZ_MAX_QUIZZE_JE_BOARD: Mehr würde `leseInhalt` beim Laden verwerfen
				const gueltig = [...z.quizze]
					.filter(([k]) => z.akzeptiert.has(k))
					.slice(0, QUIZ_MAX_QUIZZE_JE_BOARD)
				await ablage.speichern(z.board, Object.fromEntries(gueltig))
			} catch (err) {
				z.dirty = true
				log.error({ err, documentName: z.documentName }, 'Quiz-Ablage nicht gespeichert')
			}
		})
		return z.schreiben
	}

	function vormerkenSpeichern(z: Zustand): void {
		z.dirty = true
		const jetztMs = jetzt()
		z.ersteAenderung ??= jetztMs
		const faellig = Math.min(
			speicherVerzoegerungMs,
			Math.max(0, z.ersteAenderung + speicherHoechstensMs - jetztMs),
		)
		if (z.speicherTimer) clearTimeout(z.speicherTimer)
		z.speicherTimer = setTimeout(() => {
			void schreibeZustand(z)
		}, faellig)
		z.speicherTimer.unref()
	}

	function serverSchreibt(z: Zustand, fn: () => void): void {
		z.document.transact(fn, QUIZ_ORIGIN)
	}

	/** `quizStand` auf die Summe des Durchlaufs bringen, nur bei Unterschied. */
	function schreibeSumme(
		z: Zustand,
		key: string,
		d: QuizDurchlauf,
		steuerung: QuizSteuerung,
	): void {
		const stand = z.document.getMap(QUIZ_STAND_MAP)
		const neu = summe(d, steuerung)
		const alt = leseSumme(stand.get(key))
		if (alt && JSON.stringify(alt) === JSON.stringify(neu)) return
		serverSchreibt(z, () => stand.set(key, neu))
	}

	/** Eintrag `key` in `quiz` mit Durchlauf und `quizStand` abgleichen (Plan 2.2). */
	function abgleichSchluessel(z: Zustand, key: string): void {
		const roh = z.document.getMap(QUIZ_STEUERUNG_MAP).get(key)
		const steuerung = QUIZ_SCHLUESSEL_MUSTER.test(key) ? leseSteuerung(roh) : null
		const stand = z.document.getMap(QUIZ_STAND_MAP)
		if (!steuerung) {
			const hatteDurchlauf = z.quizze.delete(key)
			z.akzeptiert.delete(key)
			z.phasen.delete(key)
			if (stand.has(key)) serverSchreibt(z, () => stand.delete(key))
			if (hatteDurchlauf) {
				vormerkenSpeichern(z)
				staffVormerken(z)
			}
			return
		}
		if (!z.akzeptiert.has(key)) {
			if (z.akzeptiert.size >= QUIZ_MAX_QUIZZE_JE_BOARD) {
				log.warn({ documentName: z.documentName }, 'Zu viele Quiz-Einträge; ignoriert')
				// ein nicht angenommener Schlüssel darf nie im Durchlaufspeicher bleiben (sonst würde er mitgeschrieben)
				if (z.quizze.delete(key)) {
					vormerkenSpeichern(z)
					staffVormerken(z)
				}
				z.phasen.delete(key)
				return
			}
			z.akzeptiert.add(key)
		}
		let d = z.quizze.get(key)
		const neu = !d || !passt(d, steuerung)
		if (!d || neu) {
			d = neuerDurchlauf(steuerung, jetzt())
			z.quizze.set(key, d)
			vormerkenSpeichern(z)
		}
		schreibeSumme(z, key, d, steuerung)
		if (neu) {
			log.info(
				{ documentName: z.documentName, quiz: key, lauf: d.lauf, anzahl: d.anzahl },
				'Quiz-Durchlauf begonnen',
			)
			for (const connection of z.document.getConnections()) {
				const c = konto(connection)
				if (c && spielt(z, c)) sende(connection, meine(key, d, c.userId))
			}
		}
		if (steuerung.phase === 'beendet' && z.phasen.get(key) !== 'beendet') {
			log.info(
				{
					documentName: z.documentName,
					quiz: key,
					lauf: d.lauf,
					personen: Object.keys(d.personen).length,
				},
				'Quiz beendet',
			)
		}
		z.phasen.set(key, steuerung.phase)
		staffVormerken(z)
	}

	function abgleichAlle(z: Zustand): void {
		const steuerungen = z.document.getMap(QUIZ_STEUERUNG_MAP)
		// Schon beendete Quizze beim Laden nicht noch einmal als „beendet“ melden
		for (const [key, roh] of steuerungen) {
			const s = leseSteuerung(roh)
			if (s) z.phasen.set(key, s.phase)
		}
		const keys = new Set<string>([
			...steuerungen.keys(),
			...z.quizze.keys(),
			...z.document.getMap(QUIZ_STAND_MAP).keys(),
		])
		for (const key of keys) abgleichSchluessel(z, key)
	}

	function beobachte(z: Zustand): void {
		const steuerung = z.document.getMap(QUIZ_STEUERUNG_MAP)
		steuerung.observe((event) => {
			if (!z.geladen) return
			try {
				for (const key of event.keysChanged) abgleichSchluessel(z, String(key))
			} catch (err) {
				log.error({ err, documentName: z.documentName }, 'Quiz-Nachricht fehlgeschlagen')
			}
		})
		// `quizStand` schreibt nur der Server: Änderungen einer Verbindung stellt er sofort zurück.
		const stand = z.document.getMap(QUIZ_STAND_MAP)
		stand.observe((event, transaction) => {
			const origin = transaction.origin
			if (isTransactionOrigin(origin) && origin.source === 'local') return
			try {
				const aenderungen = [...event.changes.keys]
				// Nicht auf den Wert von vor der Transaktion zurück (Staff kann `quiz` und `quizStand` zugleich ändern,
				// dann wäre er veraltet), sondern den Schlüssel neu abgleichen: Summe des Durchlaufs oder löschen.
				// Steht der neue Durchlauf noch aus, schreibt ihn der Beobachter von `quiz`.
				serverSchreibt(z, () => {
					for (const [key, aenderung] of aenderungen) {
						if (!z.geladen) {
							if (aenderung.action === 'add') stand.delete(key)
							else stand.set(key, aenderung.oldValue)
							continue
						}
						const steuerung = QUIZ_SCHLUESSEL_MUSTER.test(key)
							? leseSteuerung(z.document.getMap(QUIZ_STEUERUNG_MAP).get(key))
							: null
						const d = z.quizze.get(key)
						if (steuerung && d && z.akzeptiert.has(key) && passt(d, steuerung)) {
							stand.set(key, summe(d, steuerung))
						} else {
							stand.delete(key)
						}
					}
				})
				log.warn({ documentName: z.documentName }, 'Client wollte quizStand ändern; zurückgesetzt')
			} catch (err) {
				log.error({ err, documentName: z.documentName }, 'Quiz-Nachricht fehlgeschlagen')
			}
		})
	}

	async function flushZustand(z: Zustand): Promise<void> {
		if (z.speicherTimer) clearTimeout(z.speicherTimer)
		z.speicherTimer = null
		await schreibeZustand(z)
	}

	function reihe<T>(z: Zustand, fn: () => Promise<T>): Promise<T> {
		const lauf = z.kette.then(fn)
		z.kette = lauf.then(
			() => {},
			() => {},
		)
		return lauf
	}

	function fehler(
		connection: Connection,
		grund: QuizFehlerGrund,
		n?: Partial<Pick<QuizAntwortNachricht, 'quiz' | 'id'>>,
	): void {
		sende(connection, {
			type: 'quiz-fehler',
			...(n?.quiz !== undefined ? { quiz: n.quiz } : {}),
			...(n?.id !== undefined ? { id: n.id } : {}),
			grund,
		})
	}

	function ablehnung(z: Zustand, c: Konto, grund: QuizFehlerGrund): void {
		const fields = {
			requestId: c.requestId,
			userId: c.userId,
			documentName: z.documentName,
			grund,
		}
		const laut = grund === 'ungueltig' || grund === 'zu-schnell' || grund === 'voll'
		if (laut) log.warn(fields, 'Quiz-Nachricht abgelehnt')
		else log.debug(fields, 'Quiz-Nachricht abgelehnt')
	}

	/** `quiz` und `id` einer ungültigen Nachricht, soweit sie lesbar sind und dem Muster entsprechen. */
	function lesbareKennung(text: string): Partial<Pick<QuizAntwortNachricht, 'quiz' | 'id'>> {
		let roh: unknown
		try {
			roh = JSON.parse(text)
		} catch {
			return {}
		}
		if (typeof roh !== 'object' || roh === null) return {}
		const { quiz, id } = roh as Record<string, unknown>
		const aus: Partial<Pick<QuizAntwortNachricht, 'quiz' | 'id'>> = {}
		if (typeof quiz === 'string' && QUIZ_SCHLUESSEL_MUSTER.test(quiz)) aus.quiz = quiz
		if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 && id <= 2 ** 31 - 1)
			aus.id = id
		return aus
	}

	async function annehmen(
		z: Zustand,
		connection: Connection,
		c: Konto,
		n: QuizAntwortNachricht,
	): Promise<void> {
		const jetztMs = jetzt()
		if (++z.nachrichten % 200 === 0) z.takt.aufraeumen(jetztMs)
		const takt = z.takt.erlaubt(c.userId, jetztMs)
		if (!takt.ok) {
			if (takt.melden) {
				ablehnung(z, c, 'zu-schnell')
				fehler(connection, 'zu-schnell', n)
			}
			return
		}
		if (!spielt(z, c)) {
			ablehnung(z, c, 'nur-teilnehmende')
			fehler(connection, 'nur-teilnehmende', n)
			return
		}
		await z.laden
		const steuerung = z.akzeptiert.has(n.quiz)
			? leseSteuerung(z.document.getMap(QUIZ_STEUERUNG_MAP).get(n.quiz))
			: null
		const grund = pruefeAntwort(steuerung, n)
		if (grund || !steuerung) {
			ablehnung(z, c, grund ?? 'nicht-offen')
			fehler(connection, grund ?? 'nicht-offen', n)
			return
		}
		let d = z.quizze.get(n.quiz)
		if (!d || !passt(d, steuerung)) {
			abgleichSchluessel(z, n.quiz)
			d = z.quizze.get(n.quiz)
			if (!d) {
				ablehnung(z, c, 'nicht-offen')
				fehler(connection, 'nicht-offen', n)
				return
			}
		}
		let person = Object.hasOwn(d.personen, c.userId) ? d.personen[c.userId] : null
		if (!person) {
			if (Object.keys(d.personen).length >= maxPersonen) {
				ablehnung(z, c, 'voll')
				fehler(connection, 'voll', n)
				return
			}
			person = { name: c.name, seit: jetztMs, antworten: leereAntworten(d.anzahl) }
			d.personen[c.userId] = person
		}
		person.name = c.name
		person.antworten[n.frage] = n.antwort

		sende(connection, {
			type: 'quiz-ok',
			quiz: n.quiz,
			lauf: d.lauf,
			frage: n.frage,
			antwort: n.antwort,
			id: n.id,
		})
		for (const andere of z.document.getConnections()) {
			if (andere === connection) continue
			if (konto(andere)?.userId === c.userId) sende(andere, meine(n.quiz, d, c.userId))
		}
		schreibeSumme(z, n.quiz, d, steuerung)
		vormerkenSpeichern(z)
		staffVormerken(z)
		log.debug(
			{
				requestId: c.requestId,
				userId: c.userId,
				documentName: z.documentName,
				quiz: n.quiz,
				frage: n.frage,
			},
			'Quiz-Antwort',
		)
	}

	async function nachricht(p: QuizStatelessPayload): Promise<void> {
		try {
			const ref = kursRef(p.documentName)
			if (!ref) return
			const c = konto(p.connection)
			if (!c) return
			const n = leseNachrichtAnServer(p.payload)
			if (n === null) return
			const z = zustaende.get(boardPrefix(ref))
			if (!z) return
			if (n === 'ungueltig') {
				// Auch ungültige Nachrichten zählen für den Takt, sonst ließe sich das Log fluten.
				const takt = z.takt.erlaubt(c.userId, jetzt())
				if (!takt.ok) {
					if (takt.melden) {
						ablehnung(z, c, 'zu-schnell')
						fehler(p.connection, 'zu-schnell')
					}
					return
				}
				ablehnung(z, c, 'ungueltig')
				fehler(p.connection, 'ungueltig', lesbareKennung(p.payload))
				return
			}
			try {
				await reihe(z, () => annehmen(z, p.connection, c, n))
			} catch (err) {
				log.error({ err, documentName: p.documentName }, 'Quiz-Nachricht fehlgeschlagen')
				fehler(p.connection, 'server', n)
			}
		} catch (err) {
			log.error({ err, documentName: p.documentName }, 'Quiz-Nachricht fehlgeschlagen')
			try {
				fehler(p.connection, 'server')
			} catch {
				// Verbindung weg
			}
		}
	}

	async function dokumentGeladen(documentName: string, document: Document): Promise<void> {
		const ref = kursRef(documentName)
		if (!ref) return
		if (istRaumVerworfen(ref.courseId)) return
		const board: BoardKey = { courseId: ref.courseId, modul: ref.modul }
		const key = boardPrefix(board)
		try {
			await ausstehend.get(key)
			const z: Zustand = {
				board,
				documentName,
				document,
				quizze: new Map(),
				akzeptiert: new Set(),
				phasen: new Map(),
				laden: Promise.resolve(),
				geladen: false,
				kette: Promise.resolve(),
				takt: new Takt(QUIZ_RATE),
				nachrichten: 0,
				dirty: false,
				ersteAenderung: null,
				speicherTimer: null,
				staffTimer: null,
				schreiben: Promise.resolve(),
			}
			zustaende.set(key, z)
			beobachte(z)
			z.laden = (async () => {
				const inhalt = await ablage.laden(board)
				for (const [k, d] of Object.entries(inhalt)) z.quizze.set(k, d)
				z.geladen = true
				abgleichAlle(z)
			})()
			try {
				await z.laden
			} catch (err) {
				// Wartende Nachrichten antworten mit `server`; geschrieben wird nichts über eine unlesbare Ablage.
				log.error({ err, documentName }, 'Quiz-Ablage nicht geladen')
				z.laden.catch(() => {})
			}
		} catch (err) {
			log.error({ err, documentName }, 'Quiz-Ablage nicht geladen')
		}
	}

	async function verbunden(connection: Connection, documentName: string): Promise<void> {
		try {
			const ref = kursRef(documentName)
			const c = konto(connection)
			if (!ref || !c) return
			const z = zustaende.get(boardPrefix(ref))
			if (!z?.geladen) return
			if (spielt(z, c)) {
				for (const [key, d] of z.quizze) sende(connection, meine(key, d, c.userId))
				staffVormerken(z)
			}
			if (istStaff(c)) {
				for (const [key, d] of z.quizze) sende(connection, staffNachricht(z, key, d))
			}
		} catch (err) {
			log.error({ err, documentName }, 'Quiz-Nachricht fehlgeschlagen')
		}
	}

	function getrennt(documentName: string): void {
		try {
			const ref = kursRef(documentName)
			if (!ref) return
			const z = zustaende.get(boardPrefix(ref))
			if (z?.geladen && z.quizze.size > 0) staffVormerken(z)
		} catch (err) {
			log.error({ err, documentName }, 'Quiz-Nachricht fehlgeschlagen')
		}
	}

	async function entladen(documentName: string): Promise<void> {
		const ref = kursRef(documentName)
		if (!ref) return
		const key = boardPrefix(ref)
		const z = zustaende.get(key)
		if (!z) return
		zustaende.delete(key)
		if (z.staffTimer) clearTimeout(z.staffTimer)
		z.staffTimer = null
		const arbeit = (async () => {
			await z.kette
			// nur schreiben, wenn die Ablage gelesen wurde
			if (z.geladen) await flushZustand(z)
		})().catch((err) => log.error({ err, documentName }, 'Quiz-Ablage nicht gespeichert'))
		ausstehend.set(key, arbeit)
		await arbeit
		if (ausstehend.get(key) === arbeit) ausstehend.delete(key)
	}

	const leeren = (document: Document) =>
		document.transact(() => {
			for (const name of [QUIZ_STEUERUNG_MAP, QUIZ_STAND_MAP]) {
				const map = document.getMap(name)
				for (const k of [...map.keys()]) map.delete(k)
			}
		}, QUIZ_ORIGIN)

	async function zuruecksetzen(board: BoardKey): Promise<void> {
		const key = boardPrefix(board)
		await ausstehend.get(key)
		let z = zustaende.get(key)
		if (z) {
			await z.laden.catch(() => {})
			// Hat Hocuspocus das Dokument inzwischen entladen, wäre `z.document` zerstört: dann der Weg unten.
			if (zustaende.get(key) !== z) z = undefined
		}
		if (z) {
			leeren(z.document)
			z.quizze.clear()
			z.akzeptiert.clear()
			z.phasen.clear()
			z.dirty = true
			await flushZustand(z)
		} else {
			const kursName = boardDocName(board.courseId, 'kurs', 0, board.modul)
			const direct = await hocuspocus.openDirectConnection(kursName, QUIZ_CONTEXT)
			try {
				await direct.transact((document) => {
					leeren(document)
				})
				// Selbst speichern (wie `writeGeneration`): Hocuspocus schluckt einen Speicherfehler beim Trennen,
				// dann stünde das Löschen nur im Speicher und `quiz.json` wäre trotzdem weg.
				const doc = direct.document!
				await doc.saveMutex.runExclusive(() => options.persistence.store(kursName, doc))
			} finally {
				await direct.disconnect()
			}
			await ausstehend.get(key)
		}
		await ablage.speichern(board, {})
		await ablage.zuruecksetzen?.(board)
	}

	async function flush(): Promise<void> {
		await Promise.allSettled([...ausstehend.values()])
		await Promise.allSettled(
			[...zustaende.values()].map((z) => (z.geladen ? flushZustand(z) : undefined)),
		)
	}

	async function verwerfen(raum: string): Promise<void> {
		const warten: Promise<unknown>[] = []
		const gehoert = (key: string) => key === raum || key.startsWith(`${raum}/`)
		for (const [key, z] of [...zustaende]) {
			if (z.board.courseId !== raum) continue
			zustaende.delete(key)
			for (const timer of [z.speicherTimer, z.staffTimer]) if (timer) clearTimeout(timer)
			z.speicherTimer = null
			z.staffTimer = null
			z.dirty = false
			warten.push(
				z.laden.catch(() => {}),
				z.kette,
				z.schreiben,
			)
		}
		// Abläufe, die das Dokument schon entladen haben, stehen nicht mehr in `zustaende`, schreiben aber noch
		for (const [key, offen] of ausstehend) if (gehoert(key)) warten.push(offen)
		await Promise.allSettled(warten)
	}

	return {
		dokumentGeladen,
		nachricht,
		verbunden,
		getrennt,
		entladen,
		zuruecksetzen,
		flush,
		verwerfen,
	}
}
