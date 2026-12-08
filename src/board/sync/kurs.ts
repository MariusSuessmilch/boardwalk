import type * as Y from 'yjs'
import {
	QUIZ_STAND_MAP,
	QUIZ_STEUERUNG_MAP,
	leseSteuerung,
	leseSumme,
	type QuizSteuerung,
	type QuizSumme,
} from '../../../server/board/quiz-protokoll'
import { serverNow } from './server-clock'
import { SLIDE_TEXT_MAP } from '../../../server/board/slide-text'
import { SlideTexts } from './slide-texts'

/**
 * Kurs-Zustand im Y.Doc `<courseId>/kurs`: `hidden` (Frame-ID → true) und
 * `session` (`timer`, `followUserId`, `arbeitGeneration`). Schreiben dürfen nur
 * Trainer/Freelancer; der Server verwirft Teilnehmer-Updates. Damit lokal nichts
 * divergiert, wirft jeder Schreibzugriff bei `readOnly` einen KursReadOnlyError.
 * `arbeitGeneration` schreibt nur der Server (Reset); hier wird es nur gelesen.
 * Quiz: `quiz` (Steuerung, schreibt Staff, ein JSON-Wert je Schlüssel) und `quizStand` (Summen, schreibt nur der
 * Server, hier nur gelesen); Schlüssel `frame:<id>#<nr>`.
 * Folientexte: `slideTexts` (`SlideTexts`, Überschreibungen von Textblöcken der Folien, schreibt Staff).
 */

const MINUTE_MS = 60 * 1000

/** Generation des Arbeitsdokuments in `session`; gespiegelt in server/board/generations.ts. */
export const ARBEIT_GENERATION_KEY = 'arbeitGeneration'

/**
 * Timer wie im alten TimerShape: läuft er, zählt die absolute Endzeit;
 * pausiert, die gespeicherte Restzeit. Zeitpunkte (`endsAt`, `alarmAt`) sind
 * Serverzeit: Jeder Client rechnet mit seiner um den gemessenen Versatz
 * korrigierten Uhr (`serverNow`, server-clock.ts, Standard für `now` unten).
 * So zeigen auch Geräte mit falsch gehender Uhr dieselbe Restzeit, bis auf
 * die halbe Antwortzeit der Messung. Ist der Versatz eines Geräts (noch)
 * nicht gemessen, rechnet es mit seiner eigenen Uhr und weicht um deren
 * Fehler ab.
 * Wird als ein Wert gespeichert, damit gleichzeitige Änderungen zweier
 * Trainer nie gemischte Zustände ergeben (letzte Änderung gewinnt).
 */
export interface TimerState {
	/** eingestellte Dauer in ms */
	durationMs: number
	running: boolean
	/** läuft: absolute Endzeit (Unix ms, Serverzeit), sonst 0 */
	endsAt: number
	/** pausiert: Restzeit in ms; 0 = volle Dauer */
	remainingMs: number
	/** Unix ms (Serverzeit), zu dem der Alarm ausgelöst wurde (0 = noch nie) */
	alarmAt: number
}

export const DEFAULT_TIMER: Readonly<TimerState> = Object.freeze({
	durationMs: 5 * MINUTE_MS,
	running: false,
	endsAt: 0,
	remainingMs: 0,
	alarmAt: 0,
})

export class KursReadOnlyError extends Error {
	constructor() {
		super('Kurs-Zustand ist für diese Verbindung schreibgeschützt')
		this.name = 'KursReadOnlyError'
	}
}

// --- Timer: reine Übergänge --------------------------------------------------

/** Restzeit in ms zum Zeitpunkt `now` (Serverzeit). */
export function timerRemainingMs(timer: TimerState, now = serverNow()): number {
	if (timer.running) return Math.max(0, timer.endsAt - now)
	return timer.remainingMs > 0 ? timer.remainingMs : timer.durationMs
}

/** Neue Dauer; mit `start` läuft der Timer sofort. alarmAt bleibt. */
export function timerWithDuration(
	timer: TimerState,
	durationMs: number,
	start: boolean,
	now: number,
): TimerState {
	return {
		durationMs,
		running: start,
		endsAt: start ? now + durationMs : 0,
		remainingMs: 0,
		alarmAt: timer.alarmAt,
	}
}

/** Startet ab Restzeit (bzw. voller Dauer); `null`, wenn es nichts zu starten gibt. */
export function timerStarted(timer: TimerState, now: number): TimerState | null {
	if (timer.running) return null
	const remaining = timerRemainingMs(timer, now)
	if (remaining <= 0) return null
	return { ...timer, running: true, endsAt: now + remaining, remainingMs: 0 }
}

/** Pausiert und merkt sich die Restzeit; `null`, wenn er nicht läuft. */
export function timerPaused(timer: TimerState, now: number): TimerState | null {
	if (!timer.running) return null
	return { ...timer, running: false, endsAt: 0, remainingMs: Math.max(0, timer.endsAt - now) }
}

/**
 * Abgelaufen: stoppt, setzt auf volle Dauer zurück und löst den Alarm aus.
 * `alarmAt` = Endzeit, damit mehrere Staff-Clients denselben Wert schreiben.
 * `null`, solange er nicht fällig ist.
 */
export function timerExpired(timer: TimerState, now: number): TimerState | null {
	if (!timer.running || now < timer.endsAt) return null
	return { ...timer, running: false, endsAt: 0, remainingMs: 0, alarmAt: timer.endsAt }
}

function num(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Wert aus dem Netz → vollständiger TimerState (fehlende Felder = Default). */
export function normalizeTimer(raw: unknown): TimerState {
	if (!raw || typeof raw !== 'object') return { ...DEFAULT_TIMER }
	const t = raw as Partial<Record<keyof TimerState, unknown>>
	return {
		durationMs: num(t.durationMs, DEFAULT_TIMER.durationMs),
		running: t.running === true,
		endsAt: num(t.endsAt, 0),
		remainingMs: num(t.remainingMs, 0),
		alarmAt: num(t.alarmAt, 0),
	}
}

// --- KursState ---------------------------------------------------------------

export interface KursStateOptions {
	/** Default `true`: bis die Verbindung das Schreibrecht meldet, wird nichts geschrieben. */
	readOnly?: boolean
}

export class KursState {
	readonly doc: Y.Doc
	private readonly hidden: Y.Map<boolean>
	private readonly session: Y.Map<unknown>
	private readonly quiz: Y.Map<unknown>
	private readonly quizStand: Y.Map<unknown>
	/** Text overrides of slides (`slideTexts`); writes throw `KursReadOnlyError` for read-only connections */
	readonly slideTexts: SlideTexts
	private _readOnly: boolean

	constructor(doc: Y.Doc, options: KursStateOptions = {}) {
		this.doc = doc
		this.hidden = doc.getMap<boolean>('hidden')
		this.session = doc.getMap<unknown>('session')
		this.quiz = doc.getMap<unknown>(QUIZ_STEUERUNG_MAP)
		this.quizStand = doc.getMap<unknown>(QUIZ_STAND_MAP)
		this._readOnly = options.readOnly ?? true
		this.slideTexts = new SlideTexts(doc.getMap<unknown>(SLIDE_TEXT_MAP), (fn) => this.write(fn))
	}

	get readOnly(): boolean {
		return this._readOnly
	}

	/** Von der Verbindung gesetzt (Auth-Scope bzw. whoami des kurs-Dokuments). */
	setReadOnly(readOnly: boolean) {
		this._readOnly = readOnly
	}

	// --- hidden ---

	isHidden(frameId: string): boolean {
		return this.hidden.get(frameId) === true
	}

	getHiddenIds(): string[] {
		const ids: string[] = []
		for (const [id, value] of this.hidden.entries()) if (value === true) ids.push(id)
		return ids
	}

	setHidden(frameId: string, hidden: boolean) {
		this.setHiddenMany([frameId], hidden)
	}

	/** Mehrere Frames in einer Transaktion (z. B. „alle ausblenden“). */
	setHiddenMany(frameIds: Iterable<string>, hidden: boolean) {
		this.write(() => {
			for (const id of frameIds) {
				if (hidden) {
					if (this.hidden.get(id) !== true) this.hidden.set(id, true)
				} else if (this.hidden.has(id)) {
					this.hidden.delete(id)
				}
			}
		})
	}

	/** Listener bekommt je Transaktion die geänderten Frame-IDs. */
	subscribeHidden(listener: (changedIds: ReadonlySet<string>) => void): () => void {
		const handler = (event: Y.YMapEvent<boolean>) => listener(event.keysChanged)
		this.hidden.observe(handler)
		return () => this.hidden.unobserve(handler)
	}

	// --- session ---

	getTimer(): TimerState {
		return normalizeTimer(this.session.get('timer'))
	}

	/** Dauer setzen (Presets, Eingabe); mit `start` läuft er sofort. */
	setTimer(durationMs: number, { start = false, now = serverNow() } = {}) {
		this.writeTimer(timerWithDuration(this.getTimer(), durationMs, start, now))
	}

	startTimer(now = serverNow()) {
		const next = timerStarted(this.getTimer(), now)
		if (next) this.writeTimer(next)
	}

	pauseTimer(now = serverNow()) {
		const next = timerPaused(this.getTimer(), now)
		if (next) this.writeTimer(next)
	}

	/** Start/Pause wie der ▶/⏸-Knopf. */
	toggleTimer(now = serverNow()) {
		if (this.getTimer().running) this.pauseTimer(now)
		else this.startTimer(now)
	}

	/**
	 * Für Staff-Clients im Sekundentakt: stoppt einen abgelaufenen Timer und
	 * setzt `alarmAt`. Gibt `true` zurück, wenn geschrieben wurde.
	 */
	expireTimerIfDue(now = serverNow()): boolean {
		const next = timerExpired(this.getTimer(), now)
		if (!next) return false
		this.writeTimer(next)
		return true
	}

	getFollowUserId(): string | null {
		const id = this.session.get('followUserId')
		return typeof id === 'string' && id !== '' ? id : null
	}

	/** `null` beendet das „Teilnehmer zu mir holen“. */
	setFollowUserId(userId: string | null) {
		this.write(() => {
			if (userId) this.session.set('followUserId', userId)
			else if (this.session.has('followUserId')) this.session.delete('followUserId')
		})
	}

	/** Aktuelle Generation des Arbeitsdokuments (`<courseId>/arbeit@<n>`); fehlt sie, gilt 0. */
	getArbeitGeneration(): number {
		const value = this.session.get(ARBEIT_GENERATION_KEY)
		return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
	}

	/** Timer-, Folgen- oder Generations-Änderung (lokal oder vom Server). */
	subscribeSession(listener: () => void): () => void {
		const handler = () => listener()
		this.session.observe(handler)
		return () => this.session.unobserve(handler)
	}

	// --- quiz ---

	/** Steuerung eines Quiz; fehlt oder ist ungültig: `null` (gilt als „bereit, ohne Durchlauf“). */
	getQuiz(schluessel: string): QuizSteuerung | null {
		return leseSteuerung(this.quiz.get(schluessel))
	}

	/** Summen des Servers zu einem Quiz; fehlt oder ist ungültig: `null`. */
	getQuizStand(schluessel: string): QuizSumme | null {
		return leseSumme(this.quizStand.get(schluessel))
	}

	/** Alle Schlüssel mit einem Eintrag in `quiz`. */
	getQuizSchluessel(): string[] {
		return [...this.quiz.keys()]
	}

	setQuiz(schluessel: string, steuerung: QuizSteuerung) {
		this.write(() => this.quiz.set(schluessel, steuerung))
	}

	/** Listener bekommt je Transaktion die geänderten Schlüssel aus `quiz` und `quizStand`. */
	subscribeQuiz(listener: (schluessel: ReadonlySet<string>) => void): () => void {
		const handler = (event: Y.YMapEvent<unknown>) => listener(event.keysChanged)
		this.quiz.observe(handler)
		this.quizStand.observe(handler)
		return () => {
			this.quiz.unobserve(handler)
			this.quizStand.unobserve(handler)
		}
	}

	private writeTimer(timer: TimerState) {
		this.write(() => this.session.set('timer', timer))
	}

	private write(fn: () => void) {
		if (this._readOnly) throw new KursReadOnlyError()
		this.doc.transact(fn, this)
	}
}
