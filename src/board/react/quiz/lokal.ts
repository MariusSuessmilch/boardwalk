/**
 * Lokaler Lauf der Quiz-Karte für den Dev-Server ohne Anmeldung (`?dev=1`, kein Sync-Server): Eine Person steuert und
 * antwortet zugleich. Es gibt keinen Server und keine Ablage; Antworten liegen nur im Kanal dieses Tabs. Die Karte
 * wird mit demselben `quizAnsicht` berechnet wie sonst, nur Summen und Staff-Stand kommen aus diesen Funktionen
 * statt vom Server.
 */
import {
	leseNachrichtAnServer,
	type QuizStaffNachricht,
	type QuizSteuerung,
	type QuizSumme,
} from '../../../../server/board/quiz-protokoll'
import { pruefeAntwort } from '../../../../server/board/quiz-regeln'
import { erzeugeQuizKanal, type QuizKanal } from '../../sync/quiz-kanal'
import { t } from '../../../i18n'

type MeineAntworten = { lauf: string; antworten: (0 | 1 | 2 | 3 | null)[] } | null

/** Kanal, der Antworten gegen die Steuerung im lokalen Kurs-Zustand prüft und selbst bestätigt (wie der Server). */
export function erzeugeLokalenKanal(kurs: {
	getQuiz(schluessel: string): QuizSteuerung | null
}): QuizKanal {
	const kanal = erzeugeQuizKanal({
		verbunden: () => true,
		senden(text) {
			const n = leseNachrichtAnServer(text)
			if (n === null || n === 'ungueltig') return false
			const grund = pruefeAntwort(kurs.getQuiz(n.quiz), n)
			const antwort = grund
				? { type: 'quiz-fehler', quiz: n.quiz, id: n.id, grund }
				: {
						type: 'quiz-ok',
						quiz: n.quiz,
						lauf: n.lauf,
						frage: n.frage,
						antwort: n.antwort,
						id: n.id,
					}
			// Erst nach dem Senden: Der Kanal trägt die Antwort als ausstehend ein, wenn `senden` zurück ist.
			queueMicrotask(() => kanal.empfange(JSON.stringify(antwort)))
			return true
		},
	})
	return kanal
}

/** Summe wie sie der Server schriebe: eine Person, Verteilung erst ab Auflösung. */
export function lokaleSumme(s: QuizSteuerung | null, meine: MeineAntworten): QuizSumme | null {
	if (!s) return null
	const { lauf, hash } = s
	if (s.phase === 'bereit') return { lauf, hash, frage: 0, antworten: 0, verteilung: null }
	const wert = meine && meine.lauf === lauf ? (meine.antworten[s.frage] ?? null) : null
	const verteilung: [number, number, number, number] = [0, 0, 0, 0]
	if (wert !== null) verteilung[wert] = 1
	const aufgeloest = s.phase === 'aufgeloest' || s.phase === 'beendet'
	return {
		lauf,
		hash,
		frage: s.frage,
		antworten: wert === null ? 0 : 1,
		verteilung: aufgeloest ? verteilung : null,
	}
}

/** Staff-Stand mit der einen Person („Du“), für Zähler, Namen und Übersicht am Ende. */
export function lokalerStaffStand(
	quiz: string,
	s: QuizSteuerung | null,
	meine: MeineAntworten,
): QuizStaffNachricht | null {
	if (!s) return null
	const antworten = meine && meine.lauf === s.lauf ? [...meine.antworten] : []
	while (antworten.length < s.anzahl) antworten.push(null)
	return {
		type: 'quiz-staff',
		quiz,
		lauf: s.lauf,
		hash: s.hash,
		anzahl: s.anzahl,
		personen: [{ userId: 'lokal', anzeige: t('You', 'Du'), verbunden: true, antworten }],
	}
}
