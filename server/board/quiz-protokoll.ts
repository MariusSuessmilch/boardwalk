/**
 * Gemeinsames Protokoll des Quiz auf dem Board (Server und Client).
 * Beschreibung: `docs/board-protocol.md`, Abschnitt „Quiz“; Plan `docs/superpowers/plans/2026-11-21-quiz.md`, 2.1.
 * Diese Datei hat keine Importe und nutzt keine Node-APIs, damit der Client sie ebenfalls einbinden kann.
 */

/** Y.Maps im Kurs-Dokument */
export const QUIZ_STEUERUNG_MAP = 'quiz'
export const QUIZ_STAND_MAP = 'quizStand'

export const QUIZ_PHASEN = ['bereit', 'frage', 'aufgeloest', 'beendet'] as const
export type QuizPhase = (typeof QUIZ_PHASEN)[number]

export const QUIZ_ANTWORTEN = 4
export const QUIZ_MAX_FRAGEN = 20
export const QUIZ_MAX_NACHRICHT_BYTES = 512
export const QUIZ_RATE = { anzahl: 20, fensterMs: 10_000 } as const
export const QUIZ_MAX_QUIZZE_JE_BOARD = 50
export const QUIZ_MAX_PERSONEN = 300
/** Längste `anzeige` (und `userId`), die `leseNachrichtAnClient` in `quiz-staff` annimmt */
export const QUIZ_MAX_ANZEIGE = 200

/** `frame:<id>#<nr>`, nr 1 bis 99 */
export const QUIZ_SCHLUESSEL_MUSTER = /^frame:[A-Za-z0-9_-]{1,100}#[1-9][0-9]?$/
export const QUIZ_LAUF_MUSTER = /^[A-Za-z0-9_-]{8,32}$/
export const QUIZ_HASH_MUSTER = /^[0-9a-f]{12}$/

export const quizSchluessel = (frameId: string, nr: number) => `${frameId}#${nr}`

/** Wert in `quiz` (schreibt Staff) */
export interface QuizSteuerung {
	lauf: string
	hash: string
	anzahl: number
	phase: QuizPhase
	/** 0-basiert; in `bereit` 0, in `beendet` anzahl − 1 */
	frage: number
}

/** Wert in `quizStand` (schreibt nur der Server) */
export interface QuizSumme {
	lauf: string
	hash: string
	frage: number
	antworten: number
	/** je Antwort A bis D; erst ab `aufgeloest` dieser Frage, sonst null */
	verteilung: [number, number, number, number] | null
}

export type QuizAntwortwert = 0 | 1 | 2 | 3 | null

export interface QuizAntwortNachricht {
	type: 'quiz-antwort'
	quiz: string
	lauf: string
	hash: string
	frage: number
	antwort: 0 | 1 | 2 | 3
	/** vom Client hochgezählt, 0 bis 2^31 − 1; kommt in quiz-ok/quiz-fehler zurück */
	id: number
}
export type QuizAnServer = QuizAntwortNachricht

export type QuizFehlerGrund =
	| 'ungueltig'
	| 'nicht-offen'
	| 'anderer-lauf'
	| 'andere-frage'
	| 'nur-teilnehmende'
	| 'zu-schnell'
	| 'voll'
	| 'server'

export interface QuizOkNachricht {
	type: 'quiz-ok'
	quiz: string
	lauf: string
	frage: number
	antwort: 0 | 1 | 2 | 3
	id: number
}
export interface QuizFehlerNachricht {
	type: 'quiz-fehler'
	quiz?: string
	id?: number
	grund: QuizFehlerGrund
}
export interface QuizMeineNachricht {
	type: 'quiz-meine'
	quiz: string
	lauf: string
	/** Länge = anzahl */
	antworten: QuizAntwortwert[]
}
export interface QuizStaffPerson {
	userId: string
	/** Name, bei gleichen Namen mit Zusatz „ (2)“, „ (3)“ … */
	anzeige: string
	verbunden: boolean
	antworten: QuizAntwortwert[]
}
export interface QuizStaffNachricht {
	type: 'quiz-staff'
	quiz: string
	lauf: string
	hash: string
	anzahl: number
	/** nach `anzeige` sortiert (localeCompare 'de') */
	personen: QuizStaffPerson[]
}
export type QuizAnClient =
	| QuizOkNachricht
	| QuizFehlerNachricht
	| QuizMeineNachricht
	| QuizStaffNachricht

const FEHLER_GRUENDE: readonly string[] = [
	'ungueltig',
	'nicht-offen',
	'anderer-lauf',
	'andere-frage',
	'nur-teilnehmende',
	'zu-schnell',
	'voll',
	'server',
]

const MAX_ID = 2 ** 31 - 1
const MAX_TEXT = QUIZ_MAX_ANZEIGE

function istObjekt(x: unknown): x is Record<string, unknown> {
	return typeof x === 'object' && x !== null && !Array.isArray(x)
}

function istGanz(x: unknown, min: number, max: number): x is number {
	return typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max
}

function istText(x: unknown, muster: RegExp): x is string {
	return typeof x === 'string' && muster.test(x)
}

function istKurzerText(x: unknown): x is string {
	return typeof x === 'string' && x.length >= 1 && x.length <= MAX_TEXT
}

function istAntwort(x: unknown): x is 0 | 1 | 2 | 3 {
	return istGanz(x, 0, QUIZ_ANTWORTEN - 1)
}

function leseAntwortwerte(x: unknown): QuizAntwortwert[] | null {
	if (!Array.isArray(x) || x.length < 1 || x.length > QUIZ_MAX_FRAGEN) return null
	const aus: QuizAntwortwert[] = []
	for (const w of x) {
		if (w === null) aus.push(null)
		else if (istAntwort(w)) aus.push(w)
		else return null
	}
	return aus
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text)
	} catch {
		return undefined
	}
}

/** Wert aus dem Dokument → Steuerung oder null (ungültig = nicht vorhanden) */
export function leseSteuerung(roh: unknown): QuizSteuerung | null {
	if (!istObjekt(roh)) return null
	const { lauf, hash, anzahl, phase, frage } = roh
	if (!istText(lauf, QUIZ_LAUF_MUSTER) || !istText(hash, QUIZ_HASH_MUSTER)) return null
	if (!istGanz(anzahl, 1, QUIZ_MAX_FRAGEN)) return null
	if (typeof phase !== 'string' || !(QUIZ_PHASEN as readonly string[]).includes(phase)) return null
	if (!istGanz(frage, 0, anzahl - 1)) return null
	return { lauf, hash, anzahl, phase: phase as QuizPhase, frage }
}

export function leseSumme(roh: unknown): QuizSumme | null {
	if (!istObjekt(roh)) return null
	const { lauf, hash, frage, antworten, verteilung } = roh
	if (!istText(lauf, QUIZ_LAUF_MUSTER) || !istText(hash, QUIZ_HASH_MUSTER)) return null
	if (!istGanz(frage, 0, QUIZ_MAX_FRAGEN - 1)) return null
	if (!istGanz(antworten, 0, QUIZ_MAX_PERSONEN)) return null
	if (verteilung === null) return { lauf, hash, frage, antworten, verteilung: null }
	if (!Array.isArray(verteilung) || verteilung.length !== QUIZ_ANTWORTEN) return null
	if (!verteilung.every((n) => istGanz(n, 0, Number.MAX_SAFE_INTEGER))) return null
	const [a, b, c, d] = verteilung as number[]
	return { lauf, hash, frage, antworten, verteilung: [a, b, c, d] }
}

/**
 * Text vom Client: null = keine Quiz-Nachricht (Typ beginnt nicht mit `quiz-`, still ignorieren),
 * 'ungueltig' = Quiz-Nachricht mit falscher Form oder über QUIZ_MAX_NACHRICHT_BYTES (UTF-8, TextEncoder).
 * Text, der kein JSON ist, und zu lange Texte gelten ebenfalls als 'ungueltig'.
 */
export function leseNachrichtAnServer(text: string): QuizAnServer | 'ungueltig' | null {
	if (new TextEncoder().encode(text).length > QUIZ_MAX_NACHRICHT_BYTES) return 'ungueltig'
	const roh = parseJson(text)
	if (roh === undefined) return 'ungueltig'
	if (!istObjekt(roh)) return null
	const typ = roh.type
	if (typeof typ !== 'string' || !typ.startsWith('quiz-')) return null
	if (typ !== 'quiz-antwort') return 'ungueltig'
	const { quiz, lauf, hash, frage, antwort, id } = roh
	if (
		!istText(quiz, QUIZ_SCHLUESSEL_MUSTER) ||
		!istText(lauf, QUIZ_LAUF_MUSTER) ||
		!istText(hash, QUIZ_HASH_MUSTER) ||
		!istGanz(frage, 0, QUIZ_MAX_FRAGEN - 1) ||
		!istAntwort(antwort) ||
		!istGanz(id, 0, MAX_ID)
	) {
		return 'ungueltig'
	}
	return { type: 'quiz-antwort', quiz, lauf, hash, frage, antwort, id }
}

function lesePerson(roh: unknown): QuizStaffPerson | null {
	if (!istObjekt(roh)) return null
	const { userId, anzeige, verbunden, antworten } = roh
	if (!istKurzerText(userId) || !istKurzerText(anzeige) || typeof verbunden !== 'boolean')
		return null
	const werte = leseAntwortwerte(antworten)
	if (!werte) return null
	return { userId, anzeige, verbunden, antworten: werte }
}

/** Text vom Server: null für alles, was keine gültige Quiz-Nachricht ist (z. B. whoami) */
export function leseNachrichtAnClient(text: string): QuizAnClient | null {
	const roh = parseJson(text)
	if (!istObjekt(roh)) return null
	switch (roh.type) {
		case 'quiz-ok': {
			const { quiz, lauf, frage, antwort, id } = roh
			if (
				!istText(quiz, QUIZ_SCHLUESSEL_MUSTER) ||
				!istText(lauf, QUIZ_LAUF_MUSTER) ||
				!istGanz(frage, 0, QUIZ_MAX_FRAGEN - 1) ||
				!istAntwort(antwort) ||
				!istGanz(id, 0, MAX_ID)
			) {
				return null
			}
			return { type: 'quiz-ok', quiz, lauf, frage, antwort, id }
		}
		case 'quiz-fehler': {
			const { quiz, id, grund } = roh
			if (typeof grund !== 'string' || !FEHLER_GRUENDE.includes(grund)) return null
			const aus: QuizFehlerNachricht = { type: 'quiz-fehler', grund: grund as QuizFehlerGrund }
			if (quiz !== undefined) {
				if (!istText(quiz, QUIZ_SCHLUESSEL_MUSTER)) return null
				aus.quiz = quiz
			}
			if (id !== undefined) {
				if (!istGanz(id, 0, MAX_ID)) return null
				aus.id = id
			}
			return aus
		}
		case 'quiz-meine': {
			const { quiz, lauf, antworten } = roh
			if (!istText(quiz, QUIZ_SCHLUESSEL_MUSTER) || !istText(lauf, QUIZ_LAUF_MUSTER)) return null
			const werte = leseAntwortwerte(antworten)
			if (!werte) return null
			return { type: 'quiz-meine', quiz, lauf, antworten: werte }
		}
		case 'quiz-staff': {
			const { quiz, lauf, hash, anzahl, personen } = roh
			if (
				!istText(quiz, QUIZ_SCHLUESSEL_MUSTER) ||
				!istText(lauf, QUIZ_LAUF_MUSTER) ||
				!istText(hash, QUIZ_HASH_MUSTER) ||
				!istGanz(anzahl, 1, QUIZ_MAX_FRAGEN) ||
				!Array.isArray(personen) ||
				personen.length > QUIZ_MAX_PERSONEN
			) {
				return null
			}
			const liste: QuizStaffPerson[] = []
			for (const p of personen) {
				const person = lesePerson(p)
				if (!person) return null
				liste.push(person)
			}
			return { type: 'quiz-staff', quiz, lauf, hash, anzahl, personen: liste }
		}
		default:
			return null
	}
}
