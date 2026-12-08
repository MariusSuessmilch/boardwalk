/**
 * Question file of a quiz (`quiz.json` next to `folie.html`): validation and canonical form. Moved here from
 * src/board/content/quiz.ts (which exports it again) because the content checks run in the sync image, which holds only
 * server/. Used by the import, the client (the card) and the pack check. Plan `docs/superpowers/plans/2026-11-21-quiz.md`,
 * section 3. Names and error messages are the ones of the original, they are part of the stored format and of the tests.
 */

/** Shape of `QuizFrage` and `QuizDatei` in src/board/content/types.ts (a type test keeps the two equal). */
export interface QuizFrage {
	frage: string
	antworten: [string, string, string, string]
	richtig: 0 | 1 | 2 | 3
	begruendung: string
}

export interface QuizDatei {
	titel: string
	fragen: QuizFrage[]
}

export const QUIZ_MAX_FRAGEN = 20
const TITEL_MAX = 80
const FRAGE_MAX = 200
const ANTWORT_MAX = 90
const BEGRUENDUNG_MAX = 240

const FRAGE_SCHLUESSEL = ['frage', 'antworten', 'richtig', 'begruendung']

const istObjekt = (x: unknown): x is Record<string, unknown> =>
	typeof x === 'object' && x !== null && !Array.isArray(x)
const laenge = (s: string) => [...s].length

/** `trim`, Leerraum in einer Zeile zusammengefasst. */
const bereinige = (s: string) => s.replace(/\s+/g, ' ').trim()

function pruefeText(wert: unknown, ort: string, feld: string, max: number): string {
	if (typeof wert !== 'string') throw new Error(`${ort}„${feld}“ fehlt oder ist kein Text`)
	const text = bereinige(wert)
	if (text.length === 0) throw new Error(`${ort}„${feld}“ darf nicht leer sein`)
	if (laenge(text) > max) throw new Error(`${ort}„${feld}“ darf höchstens ${max} Zeichen haben`)
	if (text.includes('—') || /\s–|–\s/.test(text)) {
		throw new Error(`${ort}„${feld}“ enthält einen Gedankenstrich (— oder – mit Leerraum)`)
	}
	return text
}

/** Prüft die geparste Datei und gibt sie bereinigt zurück. Wirft mit Meldung `<datei>, Frage n: …`. */
export function pruefeQuizDatei(roh: unknown, datei: string): QuizDatei {
	const kopf = `${datei}: `
	if (!istObjekt(roh)) throw new Error(`${kopf}Die Datei muss ein JSON-Objekt sein`)
	for (const k of Object.keys(roh)) {
		if (k !== 'titel' && k !== 'fragen') throw new Error(`${kopf}unbekannter Schlüssel „${k}“`)
	}
	const titel = pruefeText(roh.titel, kopf, 'titel', TITEL_MAX)
	const rohFragen = roh.fragen
	if (!Array.isArray(rohFragen) || rohFragen.length < 1 || rohFragen.length > QUIZ_MAX_FRAGEN) {
		throw new Error(`${kopf}„fragen“ braucht 1 bis ${QUIZ_MAX_FRAGEN} Fragen`)
	}
	const fragen = rohFragen.map((f, i): QuizFrage => {
		const ort = `${datei}, Frage ${i + 1}: `
		if (!istObjekt(f)) throw new Error(`${ort}muss ein Objekt sein`)
		for (const k of Object.keys(f)) {
			if (!FRAGE_SCHLUESSEL.includes(k)) throw new Error(`${ort}unbekannter Schlüssel „${k}“`)
		}
		const frage = pruefeText(f.frage, ort, 'frage', FRAGE_MAX)
		if (!Array.isArray(f.antworten) || f.antworten.length !== 4) {
			throw new Error(`${ort}„antworten“ braucht genau 4 Einträge`)
		}
		const antworten = f.antworten.map((a) => pruefeText(a, ort, 'antworten', ANTWORT_MAX))
		const klein = new Set(antworten.map((a) => a.toLowerCase()))
		if (klein.size !== 4) throw new Error(`${ort}„antworten“ müssen untereinander verschieden sein`)
		const richtig = f.richtig
		if (richtig !== 0 && richtig !== 1 && richtig !== 2 && richtig !== 3) {
			throw new Error(`${ort}„richtig“ muss eine ganze Zahl von 0 bis 3 sein`)
		}
		const begruendung = pruefeText(f.begruendung, ort, 'begruendung', BEGRUENDUNG_MAX)
		return { frage, antworten: antworten as QuizFrage['antworten'], richtig, begruendung }
	})
	return { titel, fragen }
}

/** Bereinigtes Objekt in fester Schlüsselreihenfolge (Grundlage für Ausgabedatei und Hash). */
export function kanonischeQuizDatei(datei: QuizDatei): QuizDatei {
	return {
		titel: datei.titel,
		fragen: datei.fragen.map((f) => ({
			frage: f.frage,
			antworten: [f.antworten[0], f.antworten[1], f.antworten[2], f.antworten[3]],
			richtig: f.richtig,
			begruendung: f.begruendung,
		})),
	}
}
