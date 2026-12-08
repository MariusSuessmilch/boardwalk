/**
 * server/board/quiz-regeln.ts: Regeln des Quiz als reine Funktionen (ohne Hocuspocus, ohne Dateien).
 * Annahme, Takt, Summen und Namen; verwendet von quiz.ts. Protokoll: quiz-protokoll.ts.
 */

import {
	QUIZ_ANTWORTEN,
	QUIZ_MAX_ANZEIGE,
	QUIZ_MAX_PERSONEN,
	type QuizAntwortNachricht,
	type QuizAntwortwert,
	type QuizFehlerGrund,
	type QuizStaffPerson,
	type QuizSteuerung,
	type QuizSumme,
} from './quiz-protokoll.js'

/** Antworten einer Person im Durchlauf (Form wie in `quiz.json`) */
export interface QuizPersonEintrag {
	name: string
	/** ms seit Epoche: erste Antwort der Person im Durchlauf */
	seit: number
	/** Länge = anzahl */
	antworten: QuizAntwortwert[]
}

/** Aktueller Durchlauf eines Quiz (Form wie in `quiz.json`) */
export interface QuizDurchlauf {
	lauf: string
	hash: string
	anzahl: number
	/** ISO-Zeit */
	begonnen: string
	personen: Record<string, QuizPersonEintrag>
}

/** 2.4 Punkte 6 bis 8: offen, richtiger Durchlauf, laufende Frage. */
export function pruefeAntwort(
	steuerung: QuizSteuerung | null,
	nachricht: QuizAntwortNachricht,
): QuizFehlerGrund | null {
	if (!steuerung || steuerung.phase !== 'frage') return 'nicht-offen'
	if (nachricht.lauf !== steuerung.lauf || nachricht.hash !== steuerung.hash) return 'anderer-lauf'
	if (nachricht.frage !== steuerung.frage) return 'andere-frage'
	return null
}

export interface TaktErgebnis {
	ok: boolean
	/** nur bei Ablehnung: erste Ablehnung seit einem Fenster, nur dann wird dem Absender geantwortet */
	melden: boolean
}

/** Gleitendes Fenster je Person: höchstens `anzahl` angenommene Nachrichten in `fensterMs`. */
export class Takt {
	private readonly zeiten = new Map<string, number[]>()
	private readonly gemeldet = new Map<string, number>()

	private readonly grenze: { readonly anzahl: number; readonly fensterMs: number }

	constructor(grenze: { readonly anzahl: number; readonly fensterMs: number }) {
		this.grenze = grenze
	}

	erlaubt(userId: string, jetzt: number): TaktErgebnis {
		const von = jetzt - this.grenze.fensterMs
		const liste = (this.zeiten.get(userId) ?? []).filter((t) => t > von)
		if (liste.length < this.grenze.anzahl) {
			liste.push(jetzt)
			this.zeiten.set(userId, liste)
			return { ok: true, melden: false }
		}
		this.zeiten.set(userId, liste)
		const zuletzt = this.gemeldet.get(userId)
		const melden = zuletzt === undefined || zuletzt <= von
		if (melden) this.gemeldet.set(userId, jetzt)
		return { ok: false, melden }
	}

	/** Räumt Personen ohne Nachricht im Fenster weg (Speicher). */
	aufraeumen(jetzt: number): void {
		const von = jetzt - this.grenze.fensterMs
		for (const [userId, liste] of this.zeiten) {
			if (!liste.some((t) => t > von)) {
				this.zeiten.delete(userId)
				this.gemeldet.delete(userId)
			}
		}
	}
}

export function neuerDurchlauf(steuerung: QuizSteuerung, jetzt: number): QuizDurchlauf {
	return {
		lauf: steuerung.lauf,
		hash: steuerung.hash,
		anzahl: steuerung.anzahl,
		begonnen: new Date(jetzt).toISOString(),
		personen: {},
	}
}

/** Gehört der Durchlauf zur Steuerung? Ändert sich Lauf, Hash oder Anzahl, beginnt ein neuer. */
export function passt(durchlauf: QuizDurchlauf, steuerung: QuizSteuerung): boolean {
	return (
		durchlauf.lauf === steuerung.lauf &&
		durchlauf.hash === steuerung.hash &&
		durchlauf.anzahl === steuerung.anzahl
	)
}

/** Was der Server in `quizStand` schreibt (2.2). */
export function summe(durchlauf: QuizDurchlauf, steuerung: QuizSteuerung): QuizSumme {
	const { lauf, hash } = steuerung
	if (steuerung.phase === 'bereit') {
		return { lauf, hash, frage: 0, antworten: 0, verteilung: null }
	}
	const frage = steuerung.frage
	let antworten = 0
	const verteilung: [number, number, number, number] = [0, 0, 0, 0]
	for (const person of Object.values(durchlauf.personen)) {
		const wert = person.antworten[frage]
		if (wert === null || wert === undefined) continue
		antworten++
		if (wert >= 0 && wert < QUIZ_ANTWORTEN) verteilung[wert]++
	}
	const aufgeloest = steuerung.phase === 'aufgeloest' || steuerung.phase === 'beendet'
	return { lauf, hash, frage, antworten, verteilung: aufgeloest ? verteilung : null }
}

/**
 * Namen unterscheidbar machen: Wer zuerst da war (`seit`), behält den Namen, die nächste bekommt „ (2)“, dann „ (3)“.
 * Gleich heißt gleich nach `trim` und ohne Beachtung der Groß- und Kleinschreibung.
 */
export function anzeigeNamen(
	personen: { userId: string; name: string; seit: number }[],
): Map<string, string> {
	const reihenfolge = personen
		.map((p, index) => ({ ...p, index }))
		.sort((a, b) => (a.seit === b.seit ? a.index - b.index : a.seit < b.seit ? -1 : 1))
	const gezaehlt = new Map<string, number>()
	const aus = new Map<string, string>()
	for (const person of reihenfolge) {
		const name = person.name.trim() || 'Ohne Namen'
		const schluessel = name.toLowerCase()
		const nr = (gezaehlt.get(schluessel) ?? 0) + 1
		gezaehlt.set(schluessel, nr)
		aus.set(person.userId, nr === 1 ? name : `${name} (${nr})`)
	}
	return aus
}

/** Kürzt auf die Länge, die der Leser erlaubt; ein Zusatz „ (2)“ am Ende bleibt erhalten. */
function kuerzeAnzeige(anzeige: string): string {
	if (anzeige.length <= QUIZ_MAX_ANZEIGE) return anzeige
	const zusatz = /\s\(\d+\)$/.exec(anzeige)?.[0] ?? ''
	return anzeige.slice(0, QUIZ_MAX_ANZEIGE - zusatz.length) + zusatz
}

/**
 * Alle mit Eintrag im Durchlauf und alle gerade verbundenen Teilnehmenden (ohne Eintrag: nichts geantwortet),
 * nach Anzeige sortiert. `verbundene` tragen den aktuellen Namen.
 */
export function staffPersonen(
	durchlauf: QuizDurchlauf,
	verbundene: { userId: string; name: string }[],
): QuizStaffPerson[] {
	// Der Leser von `quiz-staff` nimmt höchstens QUIZ_MAX_PERSONEN an: Personen mit Antwort haben Vorrang,
	// Verbundene ohne Antwort füllen nur den freien Platz auf.
	let frei = Math.max(0, QUIZ_MAX_PERSONEN - Object.keys(durchlauf.personen).length)
	const verbunden = new Map<string, string>()
	for (const v of verbundene) {
		if (Object.hasOwn(durchlauf.personen, v.userId)) verbunden.set(v.userId, v.name)
		else if (frei > 0) {
			verbunden.set(v.userId, v.name)
			frei--
		}
	}
	const alle: { userId: string; name: string; seit: number }[] = []
	for (const [userId, eintrag] of Object.entries(durchlauf.personen)) {
		alle.push({ userId, name: verbunden.get(userId) ?? eintrag.name, seit: eintrag.seit })
	}
	for (const [userId, name] of verbunden) {
		if (!Object.hasOwn(durchlauf.personen, userId)) alle.push({ userId, name, seit: Infinity })
	}
	const namen = anzeigeNamen(alle)
	return alle
		.map((p) => ({
			userId: p.userId,
			anzeige: kuerzeAnzeige(namen.get(p.userId) ?? p.name),
			verbunden: verbunden.has(p.userId),
			antworten: Object.hasOwn(durchlauf.personen, p.userId)
				? [...durchlauf.personen[p.userId].antworten]
				: Array<QuizAntwortwert>(durchlauf.anzahl).fill(null),
		}))
		.sort((a, b) => a.anzeige.localeCompare(b.anzeige, 'de'))
}
