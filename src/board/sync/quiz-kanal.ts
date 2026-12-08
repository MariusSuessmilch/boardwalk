/**
 * Quiz-Kanal des Clients: Antworten als Stateless-Nachricht über die Verbindung zum Kurs-Dokument senden, Bestätigungen
 * (`quiz-ok`, `quiz-fehler`) und Stände (`quiz-meine`, `quiz-staff`) empfangen. Protokoll: Plan
 * docs/superpowers/plans/2026-11-21-quiz.md, 2.3; Typen `server/board/quiz-protokoll.ts`.
 */
import {
	leseNachrichtAnClient,
	type QuizAntwortwert,
	type QuizFehlerGrund,
	type QuizStaffNachricht,
} from '../../../server/board/quiz-protokoll'

export interface QuizAntwortEingabe {
	quiz: string
	lauf: string
	hash: string
	frage: number
	antwort: 0 | 1 | 2 | 3
}

export interface QuizAusstehend {
	id: number
	/** Durchlauf, zu dem die Antwort gesendet wurde */
	lauf: string
	frage: number
	antwort: 0 | 1 | 2 | 3
	/** Zeitpunkt des Sendens (Unix ms) */
	seit: number
}

/** Ablehnung des Servers; `frage` aus der gesendeten Antwort, soweit sie noch bekannt war. */
export interface QuizKanalFehler {
	grund: QuizFehlerGrund
	id?: number
	frage?: number
	/** Durchlauf der abgelehnten Antwort, soweit sie noch bekannt war */
	lauf?: string
}

export interface QuizKanal {
	/** Sendet die Antwort; Id der Nachricht, oder `null`, wenn gerade keine Verbindung besteht (nichts gesendet). */
	antworten(eingabe: QuizAntwortEingabe): number | null
	/** Eigene Antworten laut Server im Durchlauf `lauf`; `null`, solange der Server keine gemeldet hat. */
	meine(quiz: string): { lauf: string; antworten: QuizAntwortwert[] } | null
	/** Stand für Staff (Namen und Antworten); nur Staff bekommt ihn. */
	staff(quiz: string): QuizStaffNachricht | null
	/** Gesendete, noch nicht bestätigte Antwort. Geht mit der Verbindung verloren. */
	ausstehend(quiz: string): QuizAusstehend | null
	/** Letzte Ablehnung des Servers zu diesem Quiz (bis zur nächsten Antwort). */
	fehler(quiz: string): QuizKanalFehler | null
	/** Kurs-Dokument authentifiziert und Socket verbunden. */
	readonly verbunden: boolean
	/** Meldet jede Änderung (Nachricht, Verbindung, Senden). */
	subscribe(listener: () => void): () => void
}

/** Teil für die Verbindung: Nachrichten hereingeben, Verbindungswechsel melden. */
export interface QuizKanalIntern extends QuizKanal {
	/** Text einer Stateless-Nachricht des Servers; Nicht-Quiz-Nachrichten (whoami) werden still ignoriert. */
	empfange(text: string): void
	verbindungGeaendert(): void
}

export interface QuizKanalOptionen {
	/** Text über das Kurs-Dokument senden; `false`: nicht gesendet (keine Verbindung). */
	senden(text: string): boolean
	verbunden(): boolean
	jetzt?: () => number
}

export function erzeugeQuizKanal(optionen: QuizKanalOptionen): QuizKanalIntern {
	const jetzt = optionen.jetzt ?? Date.now
	const meine = new Map<string, { lauf: string; antworten: QuizAntwortwert[] }>()
	const staff = new Map<string, QuizStaffNachricht>()
	const ausstehend = new Map<string, QuizAusstehend>()
	const fehler = new Map<string, QuizKanalFehler>()
	const listeners = new Set<() => void>()
	let naechsteId = 1
	// Beim Erzeugen ist noch nichts verbunden (die Verbindung baut sich erst auf; `verbunden()` darf hier nicht laufen).
	let verbundenZuletzt = false

	const melde = () => {
		for (const listener of [...listeners]) listener()
	}

	return {
		get verbunden() {
			return optionen.verbunden()
		},
		antworten(eingabe) {
			if (!optionen.verbunden()) return null
			const id = naechsteId++
			if (naechsteId > 2_147_483_647) naechsteId = 1
			const gesendet = optionen.senden(JSON.stringify({ type: 'quiz-antwort', ...eingabe, id }))
			if (!gesendet) return null
			verbundenZuletzt = true
			fehler.delete(eingabe.quiz)
			ausstehend.set(eingabe.quiz, {
				id,
				lauf: eingabe.lauf,
				frage: eingabe.frage,
				antwort: eingabe.antwort,
				seit: jetzt(),
			})
			melde()
			return id
		},
		meine: (quiz) => meine.get(quiz) ?? null,
		staff: (quiz) => staff.get(quiz) ?? null,
		ausstehend: (quiz) => ausstehend.get(quiz) ?? null,
		fehler: (quiz) => fehler.get(quiz) ?? null,
		subscribe(listener) {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		empfange(text) {
			const nachricht = leseNachrichtAnClient(text)
			if (!nachricht) return
			switch (nachricht.type) {
				case 'quiz-ok': {
					const alt = meine.get(nachricht.quiz)
					const antworten: QuizAntwortwert[] =
						alt && alt.lauf === nachricht.lauf ? [...alt.antworten] : []
					while (antworten.length <= nachricht.frage) antworten.push(null)
					antworten[nachricht.frage] = nachricht.antwort
					meine.set(nachricht.quiz, { lauf: nachricht.lauf, antworten })
					if (ausstehend.get(nachricht.quiz)?.id === nachricht.id) ausstehend.delete(nachricht.quiz)
					break
				}
				case 'quiz-fehler': {
					const quiz = nachricht.quiz
					if (quiz !== undefined) {
						const offen = ausstehend.get(quiz)
						const trifft =
							offen !== undefined && (nachricht.id === undefined || offen.id === nachricht.id)
						if (trifft) ausstehend.delete(quiz)
						fehler.set(quiz, {
							grund: nachricht.grund,
							...(nachricht.id !== undefined ? { id: nachricht.id } : {}),
							...(trifft ? { frage: offen.frage, lauf: offen.lauf } : {}),
						})
					}
					break
				}
				case 'quiz-meine':
					meine.set(nachricht.quiz, { lauf: nachricht.lauf, antworten: nachricht.antworten })
					break
				case 'quiz-staff':
					staff.set(nachricht.quiz, nachricht)
					break
			}
			melde()
		},
		verbindungGeaendert() {
			const jetztVerbunden = optionen.verbunden()
			if (jetztVerbunden === verbundenZuletzt) return
			verbundenZuletzt = jetztVerbunden
			if (!jetztVerbunden) ausstehend.clear()
			melde()
		},
	}
}
