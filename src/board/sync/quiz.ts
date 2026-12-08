/**
 * Quiz: reine Übergänge der Steuerung (Plan docs/superpowers/plans/2026-11-21-quiz.md, 2.2). Der Staff-Client rechnet
 * sie beim Klick aus dem frisch gelesenen Wert und schreibt das Ergebnis mit `KursState.setQuiz`; `null` heißt: Der
 * Übergang gilt in diesem Zustand nicht (nichts schreiben).
 */
import type { QuizSteuerung } from '../../../server/board/quiz-protokoll'

/** Hash und Zahl der Fragen aus `ContentQuiz` des eigenen Manifests. */
export interface QuizInfo {
	hash: string
	anzahl: number
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** 9 Zufallsbytes als base64url, 12 Zeichen. */
export function neuerLauf(): string {
	const bytes = new Uint8Array(9)
	crypto.getRandomValues(bytes)
	let aus = ''
	for (let i = 0; i < 9; i += 3) {
		const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
		aus +=
			BASE64URL[(n >> 18) & 63]! +
			BASE64URL[(n >> 12) & 63]! +
			BASE64URL[(n >> 6) & 63]! +
			BASE64URL[n & 63]!
	}
	return aus
}

export function quizStarten(aktuell: QuizSteuerung | null, info: QuizInfo): QuizSteuerung | null {
	if (!aktuell)
		return { lauf: neuerLauf(), hash: info.hash, anzahl: info.anzahl, phase: 'frage', frage: 0 }
	if (aktuell.phase !== 'bereit') return null
	return { ...aktuell, phase: 'frage', frage: 0 }
}

export function quizAufloesen(aktuell: QuizSteuerung | null): QuizSteuerung | null {
	if (aktuell?.phase !== 'frage') return null
	return { ...aktuell, phase: 'aufgeloest' }
}

export function quizWeiter(aktuell: QuizSteuerung | null): QuizSteuerung | null {
	if (aktuell?.phase !== 'aufgeloest' || aktuell.frage + 1 >= aktuell.anzahl) return null
	return { ...aktuell, phase: 'frage', frage: aktuell.frage + 1 }
}

export function quizBeenden(aktuell: QuizSteuerung | null): QuizSteuerung | null {
	if (aktuell?.phase !== 'aufgeloest' || aktuell.frage + 1 !== aktuell.anzahl) return null
	return { ...aktuell, phase: 'beendet' }
}

/** Immer erlaubt: neuer Durchlauf, „bereit“, Hash und Anzahl aus dem Manifest. */
export function quizZuruecksetzen(_aktuell: QuizSteuerung | null, info: QuizInfo): QuizSteuerung {
	return { lauf: neuerLauf(), hash: info.hash, anzahl: info.anzahl, phase: 'bereit', frage: 0 }
}
