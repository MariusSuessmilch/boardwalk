import { useMemo, useSyncExternalStore } from 'react'
import type { QuizSteuerung, QuizSumme } from '../../../../server/board/quiz-protokoll'
import type { KursState, QuizKanal } from '../../sync'

interface Store<T> {
	subscribe: (listener: () => void) => () => void
	get: () => T
}

const noop = () => {}

/**
 * Wert aus dem Kurs-Dokument als Schnappschuss: neu nur, wenn sich der Inhalt ändert (die Leser liefern jedes Mal ein
 * neues Objekt).
 */
function kursWertStore<T>(
	kurs: KursState | null,
	lies: (kurs: KursState) => T | null,
): Store<T | null> {
	let schnappschuss: T | null = null
	let schluessel = 'null'
	return {
		subscribe: (listener) => (kurs ? kurs.subscribeQuiz(() => listener()) : noop),
		get: () => {
			const wert = kurs ? lies(kurs) : null
			const neu = JSON.stringify(wert)
			if (neu !== schluessel) {
				schluessel = neu
				schnappschuss = wert
			}
			return schnappschuss
		},
	}
}

/** Steuerung des Quiz `schluessel` (`null` = bereit ohne Durchlauf). */
export function useQuizSteuerung(kurs: KursState | null, schluessel: string): QuizSteuerung | null {
	const store = useMemo(() => kursWertStore(kurs, (k) => k.getQuiz(schluessel)), [kurs, schluessel])
	return useSyncExternalStore(store.subscribe, store.get)
}

/** Summen des Servers zum Quiz `schluessel`. */
export function useQuizStand(kurs: KursState | null, schluessel: string): QuizSumme | null {
	const store = useMemo(
		() => kursWertStore(kurs, (k) => k.getQuizStand(schluessel)),
		[kurs, schluessel],
	)
	return useSyncExternalStore(store.subscribe, store.get)
}

export interface KanalStand {
	meine: ReturnType<QuizKanal['meine']>
	staff: ReturnType<QuizKanal['staff']>
	ausstehend: ReturnType<QuizKanal['ausstehend']>
	fehler: ReturnType<QuizKanal['fehler']>
	verbunden: boolean
}

const KEIN_KANAL: KanalStand = {
	meine: null,
	staff: null,
	ausstehend: null,
	fehler: null,
	verbunden: false,
}

function kanalStore(kanal: QuizKanal | null, quiz: string): Store<KanalStand> {
	let schnappschuss = KEIN_KANAL
	return {
		subscribe: (listener) => (kanal ? kanal.subscribe(listener) : noop),
		get: () => {
			if (!kanal) return KEIN_KANAL
			const neu: KanalStand = {
				meine: kanal.meine(quiz),
				staff: kanal.staff(quiz),
				ausstehend: kanal.ausstehend(quiz),
				fehler: kanal.fehler(quiz),
				verbunden: kanal.verbunden,
			}
			const s = schnappschuss
			if (
				s.meine === neu.meine &&
				s.staff === neu.staff &&
				s.ausstehend === neu.ausstehend &&
				s.fehler === neu.fehler &&
				s.verbunden === neu.verbunden
			)
				return s
			schnappschuss = neu
			return neu
		},
	}
}

/** Alles, was der Kanal zu einem Quiz weiß; neu nur, wenn sich eine der Angaben ändert (Objekte bleiben stehen). */
export function useKanalStand(kanal: QuizKanal | null, quiz: string): KanalStand {
	const store = useMemo(() => kanalStore(kanal, quiz), [kanal, quiz])
	return useSyncExternalStore(store.subscribe, store.get)
}

function steuerungenStore(kurs: KursState | null): Store<ReadonlyMap<string, QuizSteuerung>> {
	let schnappschuss: ReadonlyMap<string, QuizSteuerung> = new Map()
	let schluessel = '[]'
	return {
		subscribe: (listener) => (kurs ? kurs.subscribeQuiz(() => listener()) : noop),
		get: () => {
			if (!kurs) return schnappschuss
			const liste: [string, QuizSteuerung][] = []
			for (const k of kurs.getQuizSchluessel()) {
				const s = kurs.getQuiz(k)
				if (s) liste.push([k, s])
			}
			const neu = JSON.stringify(liste)
			if (neu !== schluessel) {
				schluessel = neu
				schnappschuss = new Map(liste)
			}
			return schnappschuss
		},
	}
}

/** Alle Schlüssel mit Eintrag in `quiz` samt Steuerung (für den Hinweis „Quiz läuft“); neu nur bei Änderung. */
export function useQuizSteuerungen(kurs: KursState | null): ReadonlyMap<string, QuizSteuerung> {
	const store = useMemo(() => steuerungenStore(kurs), [kurs])
	return useSyncExternalStore(store.subscribe, store.get)
}
