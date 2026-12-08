import { describe, expect, it } from 'vitest'
import {
	kanonischeQuizDatei,
	pruefeQuizDatei,
	QUIZ_BREITE,
	QUIZ_HOEHE,
	quizFaktor,
	standbildMass,
} from './quiz'

const gueltig = () => ({
	titel: 'n8n-Grundlagen aus Tag 1 und 2',
	fragen: [
		{
			frage: 'Welcher Trigger startet jeden Morgen?',
			antworten: ['Manual Trigger', 'Schedule Trigger', 'Webhook', 'Email Trigger'],
			richtig: 1,
			begruendung: 'Der Schedule Trigger startet zu festgelegten Zeiten.',
		},
		{
			frage: 'Welcher Baustein ist eine Action?',
			antworten: ['Montag 9:00', 'Neue E-Mail', 'Nachricht in Slack posten', 'Externes System'],
			richtig: 2,
			begruendung: 'Eine Action ist das Y in „Wenn X passiert, dann Y“.',
		},
	],
})

const fehler = (roh: unknown) => {
	try {
		pruefeQuizDatei(roh, 'quiz.json')
	} catch (e) {
		return (e as Error).message
	}
	return null
}

describe('pruefeQuizDatei', () => {
	it('nimmt eine gültige Datei', () => {
		const datei = pruefeQuizDatei(gueltig(), 'quiz.json')
		expect(datei.fragen).toHaveLength(2)
		expect(datei.fragen[0]!.richtig).toBe(1)
	})

	it('meldet fehlenden Titel mit Dateiname', () => {
		const roh: Record<string, unknown> = gueltig()
		delete roh.titel
		expect(fehler(roh)).toMatch(/quiz\.json.*titel/)
	})

	it('lehnt 0 und 21 Fragen ab', () => {
		const leer = { ...gueltig(), fragen: [] }
		expect(fehler(leer)).toMatch(/Fragen/)
		const viele = { ...gueltig(), fragen: Array.from({ length: 21 }, () => gueltig().fragen[0]) }
		expect(fehler(viele)).toMatch(/Fragen/)
	})

	it('lehnt drei Antworten mit Fragennummer ab', () => {
		const d = gueltig()
		d.fragen[1]!.antworten = ['a', 'b', 'c'] as never
		expect(fehler(d)).toBe('quiz.json, Frage 2: „antworten“ braucht genau 4 Einträge')
	})

	it('lehnt doppelte Antworten ohne Beachtung der Schreibweise ab', () => {
		const d = gueltig()
		d.fragen[0]!.antworten = ['Webhook', 'webhook ', 'x', 'y']
		expect(fehler(d)).toMatch(/Frage 1.*verschieden/)
	})

	it('lehnt richtig 4 und 1.5 ab', () => {
		const a = gueltig()
		a.fragen[0]!.richtig = 4
		expect(fehler(a)).toMatch(/Frage 1.*richtig/)
		const b = gueltig()
		b.fragen[0]!.richtig = 1.5
		expect(fehler(b)).toMatch(/Frage 1.*richtig/)
	})

	it('lehnt leere Begründung ab', () => {
		const d = gueltig()
		d.fragen[0]!.begruendung = '   '
		expect(fehler(d)).toMatch(/Frage 1.*begruendung/)
	})

	it('lehnt unbekannte Schlüssel ab, auch begründung', () => {
		const d = gueltig() as Record<string, unknown>
		;(d.fragen as Record<string, unknown>[])[0]!.begründung = 'x'
		expect(fehler(d)).toMatch(/Frage 1.*begründung/)
		expect(fehler({ ...gueltig(), extra: 1 })).toMatch(/extra/)
	})

	it('lehnt Gedankenstriche ab', () => {
		const a = gueltig()
		a.fragen[0]!.frage = 'Eins — zwei?'
		expect(fehler(a)).toMatch(/Gedankenstrich/)
		const b = gueltig()
		b.fragen[0]!.begruendung = 'Eins – zwei.'
		expect(fehler(b)).toMatch(/Gedankenstrich/)
		const c = gueltig()
		c.fragen[0]!.begruendung = 'Eins –zwei.'
		expect(fehler(c)).toMatch(/Gedankenstrich/)
	})

	it('erlaubt Halbgeviertstrich ohne Leerraum (Bereiche)', () => {
		const d = gueltig()
		d.fragen[0]!.begruendung = 'Seiten 3–5 sind relevant.'
		expect(fehler(d)).toBeNull()
	})

	it('lehnt eine Antwort mit 91 Zeichen ab, 90 geht', () => {
		const d = gueltig()
		d.fragen[0]!.antworten[0] = 'a'.repeat(91)
		expect(fehler(d)).toMatch(/Frage 1.*90/)
		d.fragen[0]!.antworten[0] = 'a'.repeat(90)
		expect(fehler(d)).toBeNull()
	})

	it('lehnt Nicht-Objekte ab', () => {
		expect(fehler(null)).toMatch(/quiz\.json/)
		expect(fehler([])).toMatch(/quiz\.json/)
	})
})

describe('kanonischeQuizDatei', () => {
	it('ist unabhängig von Einrückung, Leerraum und Schlüsselreihenfolge', () => {
		const a = gueltig()
		const b = JSON.parse(
			`{ "fragen": ${JSON.stringify(
				a.fragen.map((f) => ({
					begruendung: `  ${f.begruendung.replace(' ', '   ')} `,
					richtig: f.richtig,
					antworten: f.antworten,
					frage: f.frage,
				})),
				null,
				4,
			)}, "titel": " ${a.titel} " }`,
		)
		const ka = JSON.stringify(kanonischeQuizDatei(pruefeQuizDatei(a, 'q.json')))
		const kb = JSON.stringify(kanonischeQuizDatei(pruefeQuizDatei(b, 'q.json')))
		expect(kb).toBe(ka)
		expect(Object.keys(JSON.parse(ka))).toEqual(['titel', 'fragen'])
		expect(Object.keys(JSON.parse(ka).fragen[0])).toEqual([
			'frage',
			'antworten',
			'richtig',
			'begruendung',
		])
	})

	it('ändert sich bei geänderter Antwort', () => {
		const a = gueltig()
		const b = gueltig()
		b.fragen[0]!.antworten[3] = 'Anders'
		expect(JSON.stringify(kanonischeQuizDatei(pruefeQuizDatei(b, 'q.json')))).not.toBe(
			JSON.stringify(kanonischeQuizDatei(pruefeQuizDatei(a, 'q.json'))),
		)
	})
})

describe('Bezugsmaß der Karte', () => {
	it('1080 × 746, Verhältnis rund 1,448', () => {
		expect(QUIZ_BREITE).toBe(1080)
		expect(QUIZ_HOEHE).toBe(746)
	})

	it('Box im Bezugsmaß ergibt Faktor 1', () => {
		expect(quizFaktor({ w: 1080, h: 746 })).toBe(1)
	})

	it('Box für eine 1920er-Folie (1296 × 895) ergibt 1,2', () => {
		expect(quizFaktor({ w: 1296, h: 895 })).toBeCloseTo(1.2, 2)
	})

	it('eine breitere Box wird über die Höhe eingepasst', () => {
		expect(quizFaktor({ w: 2000, h: 746 })).toBe(1)
	})

	it('eine höhere Box wird über die Breite eingepasst', () => {
		expect(quizFaktor({ w: 540, h: 2000 })).toBe(0.5)
	})

	it('Standbild-Maß je Folienbreite: 1600 → 1080 × 746, 1920 → 1296 × 895', () => {
		expect(standbildMass(1600)).toEqual({ w: 1080, h: 746 })
		expect(standbildMass(1920)).toEqual({ w: 1296, h: 895 })
	})
})
