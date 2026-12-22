import { describe, expect, it } from 'vitest'
import type {
	QuizStaffNachricht,
	QuizSteuerung,
	QuizSumme,
} from '../../../../server/board/quiz-protokoll'
import type { QuizDatei } from '../../content/types'
import {
	eigenesErgebnis,
	quizAnsicht,
	uebersichtJeFrage,
	uebersichtJePerson,
	type AnsichtEingabe,
} from './ansicht'

const HASH = '0a1b2c3d4e5f'
const LAUF = 'Xy3kP0aQ9bR_'

const frage = (n: number, richtig: 0 | 1 | 2 | 3) => ({
	frage: `Frage ${n}?`,
	antworten: [`A${n}`, `B${n}`, `C${n}`, `D${n}`] as [string, string, string, string],
	richtig,
	begruendung: `Darum ${n}.`,
})
const DATEI: QuizDatei = {
	titel: 'Mini-Quiz',
	fragen: [frage(1, 1), frage(2, 2), frage(3, 0)],
}

const steuerung = (phase: QuizSteuerung['phase'], f = 0): QuizSteuerung => ({
	lauf: LAUF,
	hash: HASH,
	anzahl: 3,
	phase,
	frage: f,
})
const summe = (
	f: number,
	antworten: number,
	verteilung: QuizSumme['verteilung'] = null,
): QuizSumme => ({
	lauf: LAUF,
	hash: HASH,
	frage: f,
	antworten,
	verteilung,
})
const staffDaten = (personen: QuizStaffNachricht['personen']): QuizStaffNachricht => ({
	type: 'quiz-staff',
	quiz: 'frame:x#1',
	lauf: LAUF,
	hash: HASH,
	anzahl: 3,
	personen,
})

function eingabe(extra: Partial<AnsichtEingabe> = {}): AnsichtEingabe {
	return {
		datei: DATEI,
		dateiFehler: false,
		info: { hash: HASH, anzahl: 3 },
		steuerung: null,
		stand: null,
		rolle: 'teilnehmer',
		schreibbar: false,
		verbunden: true,
		dev: false,
		vorlage: false,
		meine: null,
		staff: null,
		ausstehend: null,
		fehler: null,
		jetzt: 10_000,
		namenZeigen: false,
		rueckfrage: false,
		nurLesenHinweis: 'Du kannst das Quiz hier nur ansehen.',
		...extra,
	}
}

describe('quizAnsicht: Sonderzustände', () => {
	it('Datei lädt: Art laedt, nichts zu zeigen', () => {
		const a = quizAnsicht(eingabe({ datei: null }))
		expect(a.art).toBe('laedt')
		expect(a.aktionen).toEqual([])
	})

	it('Datei nicht ladbar: Meldung und „Noch einmal“', () => {
		const a = quizAnsicht(eingabe({ datei: null, dateiFehler: true }))
		expect(a.art).toBe('fehler')
		expect(a.fuss).toBe('Die Fragen lassen sich gerade nicht laden.')
		expect(a.aktionen).toEqual(['nochmal'])
	})

	it('Hash ungleich: geaendert; Teilnehmende ohne Knopf, Staff nur Zurücksetzen', () => {
		const alt = steuerung('frage')
		alt.hash = 'ffffffffffff'
		const tn = quizAnsicht(eingabe({ steuerung: alt }))
		expect(tn.art).toBe('geaendert')
		expect(tn.fuss).toBe('Die Fragen haben sich geändert. Lade die Seite neu.')
		expect(tn.aktionen).toEqual([])
		expect(tn.antworten.every((x) => x.gesperrt)).toBe(true)
		const staff = quizAnsicht(eingabe({ steuerung: alt, rolle: 'staff', schreibbar: true }))
		expect(staff.art).toBe('geaendert')
		expect(staff.fuss).toContain('Oder setz das Quiz zurück, dann gilt der neue Stand.')
		expect(staff.aktionen).toEqual(['zuruecksetzen'])
	})
})

describe('quizAnsicht: bereit', () => {
	it('ohne Eintrag und mit Phase bereit: Überzeile, Punkte, Fußzeile', () => {
		for (const s of [null, steuerung('bereit')]) {
			const a = quizAnsicht(eingabe({ steuerung: s }))
			expect(a.art).toBe('bereit')
			expect(a.ueberzeile).toBe('Quiz mit 3 Fragen')
			expect(a.titel).toBe('Mini-Quiz')
			expect(a.punkte).toHaveLength(3)
			expect(a.fuss).toBe('Die Kursleitung startet das Quiz.')
			expect(a.aktionen).toEqual([])
		}
	})

	it('Staff mit Schreibrecht bekommt „Quiz starten“, nur lesend einen Hinweis', () => {
		const a = quizAnsicht(eingabe({ rolle: 'staff', schreibbar: true }))
		expect(a.aktionen).toEqual(['starten'])
		expect(a.hauptAktion).toBe('starten')
		const lesend = quizAnsicht(eingabe({ rolle: 'staff', schreibbar: false }))
		expect(lesend.aktionen).toEqual([])
		expect(lesend.fuss).toBe('Du kannst das Quiz hier nur ansehen.')
	})
})

describe('quizAnsicht: Frage läuft, Teilnehmende', () => {
	const basis = () => eingabe({ steuerung: steuerung('frage', 1) })

	it('zeigt Frage, vier Antworten, Markierung der richtigen fehlt', () => {
		const a = quizAnsicht(basis())
		expect(a.art).toBe('frage')
		expect(a.ueberzeile).toBe('Frage 2 von 3')
		expect(a.frage).toBe('Frage 2?')
		expect(a.antworten.map((x) => x.text)).toEqual(['A2', 'B2', 'C2', 'D2'])
		expect(a.antworten.map((x) => x.buchstabe)).toEqual(['A', 'B', 'C', 'D'])
		expect(a.antworten.some((x) => x.richtig)).toBe(false)
		expect(a.antworten.every((x) => !x.gesperrt)).toBe(true)
		expect(a.punkte).toEqual(['fertig', 'aktuell', 'offen'])
		expect(a.status).toEqual({
			art: 'waehlen',
			text: 'Wähl eine Antwort. Bis zur Auflösung kannst du sie ändern.',
		})
		expect(a.begruendung).toBeNull()
	})

	it('eigene bestätigte Wahl: gesendet, Marke „Deine Wahl“', () => {
		const a = quizAnsicht({ ...basis(), meine: { lauf: LAUF, antworten: [null, 2, null] } })
		expect(a.antworten[2]).toMatchObject({ gewaehlt: true, marke: 'Deine Wahl' })
		expect(a.status).toEqual({
			art: 'gesendet',
			text: '✓ Antwort gesendet. Bis zur Auflösung kannst du sie ändern.',
		})
	})

	it('Wahl aus einem anderen Durchlauf zählt nicht', () => {
		const a = quizAnsicht({
			...basis(),
			meine: { lauf: 'AndererLauf1', antworten: [null, 2, null] },
		})
		expect(a.antworten.some((x) => x.gewaehlt)).toBe(false)
		expect(a.status?.art).toBe('waehlen')
	})

	it('ausstehende Antwort: sendet, nach 5 s nicht gesendet', () => {
		const offen = { id: 3, lauf: LAUF, frage: 1, antwort: 3 as const, seit: 10_000 }
		const a = quizAnsicht({ ...basis(), ausstehend: offen, jetzt: 12_000 })
		expect(a.antworten[3]!.gewaehlt).toBe(true)
		expect(a.status).toEqual({ art: 'sendet', text: 'Wird gesendet …' })
		const spaet = quizAnsicht({ ...basis(), ausstehend: offen, jetzt: 15_001 })
		expect(spaet.status).toEqual({
			art: 'nicht-gesendet',
			text: 'Nicht gesendet. Tippe deine Antwort noch einmal an.',
		})
	})

	it('ohne Verbindung: Antworten gesperrt, Meldung', () => {
		const a = quizAnsicht({ ...basis(), verbunden: false })
		expect(a.antworten.every((x) => x.gesperrt)).toBe(true)
		expect(a.status).toEqual({
			art: 'offline',
			text: 'Keine Verbindung. Deine Antwort geht erst wieder, wenn das Board verbunden ist.',
		})
	})

	it('Zahl der Antworten aus quizStand, fehlt bei 0 und bei fremder Frage', () => {
		expect(quizAnsicht({ ...basis(), stand: summe(1, 12) }).zaehler?.text).toBe(
			'12 haben geantwortet',
		)
		expect(quizAnsicht({ ...basis(), stand: summe(1, 1) }).zaehler?.text).toBe('1 hat geantwortet')
		expect(quizAnsicht({ ...basis(), stand: summe(1, 0) }).zaehler).toBeNull()
		expect(quizAnsicht({ ...basis(), stand: summe(0, 5) }).zaehler).toBeNull()
	})

	it('Ablehnung andere-frage/nicht-offen zur selben Frage nach dem Auflösen: zu spät', () => {
		const a = quizAnsicht({
			...eingabe({ steuerung: steuerung('aufgeloest', 1) }),
			fehler: { grund: 'nicht-offen', frage: 1 },
		})
		expect(a.status).toEqual({ art: 'zu-spaet', text: 'Zu spät: Die Frage ist schon aufgelöst.' })
		const alt = quizAnsicht({
			...eingabe({ steuerung: steuerung('aufgeloest', 2) }),
			fehler: { grund: 'nicht-offen', frage: 1 },
		})
		expect(alt.status?.art).not.toBe('zu-spaet')
	})

	it('Ablehnung in laufender Frage: nicht gesendet', () => {
		const a = quizAnsicht({ ...basis(), fehler: { grund: 'zu-schnell', frage: 1 } })
		expect(a.status?.art).toBe('nicht-gesendet')
	})
})

describe('quizAnsicht: Frage läuft, Staff', () => {
	const staffEingabe = (extra: Partial<AnsichtEingabe> = {}) =>
		eingabe({
			rolle: 'staff',
			schreibbar: true,
			steuerung: steuerung('frage', 1),
			stand: summe(1, 1),
			staff: staffDaten([
				{ userId: 'a', anzeige: 'Anna Teil', verbunden: true, antworten: [null, 2, null] },
				{ userId: 'b', anzeige: 'Carl Teil', verbunden: true, antworten: [null, null, null] },
				{ userId: 'c', anzeige: 'Dora Weg', verbunden: false, antworten: [null, null, null] },
			]),
			...extra,
		})

	it('Antworten nicht klickbar und ohne Markierung; Zähler „1 von 2“; Auflösen und Zurücksetzen', () => {
		const a = quizAnsicht(staffEingabe())
		expect(a.antworten.every((x) => x.gesperrt)).toBe(true)
		expect(a.antworten.some((x) => x.richtig)).toBe(false)
		expect(a.zaehler).toMatchObject({ antworten: 1, gesamt: 2, text: '1 von 2 haben geantwortet' })
		expect(a.aktionen).toEqual(['namen', 'zuruecksetzen', 'aufloesen'])
		expect(a.hauptAktion).toBe('aufloesen')
		expect(a.fehlt).toMatchObject({ anzahl: 1, namen: [], weitere: 0 })
		expect(a.status).toBeNull()
	})

	it('Namen erst nach „Namen zeigen“', () => {
		const a = quizAnsicht(staffEingabe({ namenZeigen: true }))
		expect(a.fehlt).toMatchObject({ anzahl: 1, namen: ['Carl Teil'], weitere: 0 })
	})

	it('Liste „Fehlt noch“ zeigt höchstens 12 Namen, dann „+ n weitere“', () => {
		const viele = Array.from({ length: 15 }, (_, i) => ({
			userId: `u${i}`,
			anzeige: `Person ${String(i).padStart(2, '0')}`,
			verbunden: true,
			antworten: [null, null, null] as QuizStaffNachricht['personen'][number]['antworten'],
		}))
		const a = quizAnsicht(
			staffEingabe({ staff: staffDaten(viele), stand: summe(1, 0), namenZeigen: true }),
		)
		expect(a.fehlt!.namen).toHaveLength(12)
		expect(a.fehlt!.weitere).toBe(3)
	})

	it('Alle haben geantwortet', () => {
		const a = quizAnsicht(
			staffEingabe({
				stand: summe(1, 2),
				staff: staffDaten([
					{ userId: 'a', anzeige: 'Anna', verbunden: true, antworten: [null, 2, null] },
					{ userId: 'b', anzeige: 'Carl', verbunden: true, antworten: [null, 0, null] },
				]),
			}),
		)
		expect(a.zaehler).toMatchObject({ antworten: 2, gesamt: 2, text: 'Alle haben geantwortet.' })
		expect(a.fehlt).toBeNull()
	})

	it('nur lesend: keine Knöpfe, Hinweis in der Fußzeile', () => {
		const a = quizAnsicht(staffEingabe({ schreibbar: false }))
		expect(a.aktionen).toEqual(['namen'])
		expect(a.fuss).toBe('Du kannst das Quiz hier nur ansehen.')
	})

	it('Rückfrage ersetzt die Knöpfe', () => {
		const a = quizAnsicht(staffEingabe({ rueckfrage: true }))
		expect(a.rueckfrage).toBe(true)
		expect(a.fuss).toBe('Alle Antworten dieses Durchlaufs löschen und neu beginnen?')
		expect(a.aktionen).toEqual(['abbrechen', 'bestaetigen'])
	})

	it('im Kurs-Board sagt eine Zeile, wer antwortet; keine Antwortknöpfe', () => {
		const a = quizAnsicht(staffEingabe())
		expect(a.hinweis).toBe('Du leitest das Quiz. Deine Gruppe antwortet auf ihren eigenen Geräten.')
		expect(a.status).toBeNull()
		expect(a.antworten.every((x) => x.gesperrt)).toBe(true)
	})
})

describe('quizAnsicht: Staff spielt mit (Vorlage, lokaler Lauf)', () => {
	const PROBELAUF = 'Probelauf in der Vorlage. Kurs-Boards starten ohne diese Antworten.'
	const LOKAL = 'Lokale Vorschau. Antworten bleiben nur in diesem Browser-Tab.'
	const vorlage = (extra: Partial<AnsichtEingabe> = {}) =>
		eingabe({
			rolle: 'staff',
			vorlage: true,
			schreibbar: true,
			steuerung: steuerung('frage', 1),
			stand: summe(1, 0),
			meine: { lauf: LAUF, antworten: [null, null, null] },
			nurLesenHinweis: 'In der Vorlage steuern Trainer das Quiz.',
			...extra,
		})

	it('Trainer in der Vorlage: Antworten klickbar, Knöpfe zum Steuern, Probelauf-Zeile', () => {
		const a = quizAnsicht(vorlage())
		expect(a.antworten.every((x) => !x.gesperrt)).toBe(true)
		expect(a.aktionen).toEqual(['namen', 'zuruecksetzen', 'aufloesen'])
		expect(a.hauptAktion).toBe('aufloesen')
		expect(a.hinweis).toBe(PROBELAUF)
		expect(a.status).toMatchObject({ art: 'waehlen' })
		expect(a.zaehler).toMatchObject({ antworten: 0 })
	})

	it('zwei Trainer in der Vorlage, einer hat geantwortet: nur die Zahl, kein „von 2“, niemand „fehlt“', () => {
		const personen = staffDaten([
			{ userId: 't1', anzeige: 'Tina Trainer', verbunden: true, antworten: [null, 2, null] },
			{ userId: 't2', anzeige: 'Uwe Trainer', verbunden: true, antworten: [null, null, null] },
		])
		const a = quizAnsicht(vorlage({ stand: summe(1, 1), staff: personen, namenZeigen: true }))
		expect(a.zaehler).toMatchObject({ antworten: 1, gesamt: null, text: '1 hat geantwortet' })
		expect(a.fehlt).toBeNull()

		const beide = staffDaten([
			{ userId: 't1', anzeige: 'Tina Trainer', verbunden: true, antworten: [null, 2, null] },
			{ userId: 't2', anzeige: 'Uwe Trainer', verbunden: true, antworten: [null, 0, null] },
		])
		const b = quizAnsicht(vorlage({ stand: summe(1, 2), staff: beide }))
		expect(b.zaehler).toMatchObject({ antworten: 2, gesamt: null, text: '2 haben geantwortet' })
	})

	it('Trainer in der Vorlage: eigene Wahl und gesendet', () => {
		const a = quizAnsicht(vorlage({ meine: { lauf: LAUF, antworten: [null, 3, null] } }))
		expect(a.antworten[3]).toMatchObject({ gewaehlt: true, marke: 'Deine Wahl' })
		expect(a.status).toMatchObject({ art: 'gesendet' })
	})

	it('Freelancer in der Vorlage: Antworten klickbar, keine Steuerknöpfe außer Namen, Probelauf-Zeile', () => {
		const a = quizAnsicht(vorlage({ schreibbar: false }))
		expect(a.antworten.every((x) => !x.gesperrt)).toBe(true)
		expect(a.aktionen).toEqual(['namen'])
		expect(a.hauptAktion).toBeNull()
		expect(a.fuss).toBe('In der Vorlage steuern Trainer das Quiz.')
		expect(a.hinweis).toBe(PROBELAUF)
	})

	it('nach dem Auflösen: eigene Antwort markiert wie bei Teilnehmenden, dazu die Verteilung', () => {
		const a = quizAnsicht(
			vorlage({
				steuerung: steuerung('aufgeloest', 1),
				stand: summe(1, 2, [0, 0, 1, 1]),
				meine: { lauf: LAUF, antworten: [null, 3, null] },
			}),
		)
		expect(a.antworten[3]).toMatchObject({ eigene: true, marke: 'Deine Antwort', anzahl: 1 })
		expect(a.antworten[2]).toMatchObject({ richtig: true, marke: 'Richtig', anzahl: 1 })
		expect(a.fuss).toBe('Nicht richtig. Richtig ist C.')
		expect(a.hinweis).toBe(PROBELAUF)
		expect(a.aktionen).toEqual(['namen', 'zuruecksetzen', 'weiter'])
	})

	it('ohne Verbindung sind die Antworten auch für Staff gesperrt', () => {
		const a = quizAnsicht(vorlage({ verbunden: false }))
		expect(a.antworten.every((x) => x.gesperrt)).toBe(true)
		expect(a.status?.art).toBe('offline')
	})

	it('Kurs-Board als Trainer ohne Gruppe: nichts klickbar, die Zeile nennt den Weg zum Ausprobieren', () => {
		const a = quizAnsicht(vorlage({ vorlage: false }))
		expect(a.antworten.every((x) => x.gesperrt)).toBe(true)
		expect(a.hinweis).toBe(
			'Hier antwortet deine Gruppe. Zum Ausprobieren öffne den Gruppenlink in einem privaten Fenster.',
		)
		expect(a.status).toBeNull()
		expect(a.fuss).toBeNull()
	})

	it('Teilnehmende bekommen in der Vorlage-Kennung keine Zeile', () => {
		const a = quizAnsicht(eingabe({ vorlage: true, steuerung: steuerung('frage', 1) }))
		expect(a.hinweis).toBeNull()
	})

	it('lokaler Lauf (Dev): spielt mit, Zeile zur lokalen Vorschau, Verteilung mit einer Antwort', () => {
		const frage = quizAnsicht(
			vorlage({ vorlage: false, dev: true, meine: { lauf: LAUF, antworten: [null, 2, null] } }),
		)
		expect(frage.antworten.every((x) => !x.gesperrt)).toBe(true)
		expect(frage.hinweis).toBe(LOKAL)
		const aufgeloest = quizAnsicht(
			vorlage({
				vorlage: false,
				dev: true,
				steuerung: steuerung('aufgeloest', 1),
				stand: summe(1, 1, [0, 0, 1, 0]),
				meine: { lauf: LAUF, antworten: [null, 2, null] },
			}),
		)
		expect(aufgeloest.antworten.map((x) => x.anzahl)).toEqual([0, 0, 1, 0])
		expect(aufgeloest.antworten[2]).toMatchObject({ richtig: true, eigene: true })
		expect(aufgeloest.hinweis).toBe(LOKAL)
	})
})

describe('quizAnsicht: aufgelöst', () => {
	const basis = (extra: Partial<AnsichtEingabe> = {}) =>
		eingabe({
			steuerung: steuerung('aufgeloest', 1),
			stand: summe(1, 12, [2, 1, 8, 1]),
			...extra,
		})

	it('Richtige Antwort, Balken mit Anzahl und Prozent, Begründung', () => {
		const a = quizAnsicht(basis({ meine: { lauf: LAUF, antworten: [null, null, null] } }))
		expect(a.art).toBe('aufgeloest')
		expect(a.ueberzeile).toBe('Frage 2 von 3')
		expect(a.antworten.map((x) => x.richtig)).toEqual([false, false, true, false])
		expect(a.antworten.map((x) => x.anzahl)).toEqual([2, 1, 8, 1])
		expect(a.antworten.map((x) => x.prozent)).toEqual([17, 8, 67, 8])
		expect(a.begruendung).toBe('Darum 2.')
		expect(a.fuss).toBe('Du hast diese Frage nicht beantwortet.')
	})

	it('eigene richtige und falsche Antwort', () => {
		const richtig = quizAnsicht(basis({ meine: { lauf: LAUF, antworten: [null, 2, null] } }))
		expect(richtig.antworten[2]).toMatchObject({ richtig: true, eigene: true, marke: 'Richtig' })
		expect(richtig.fuss).toBe('Richtig.')
		const falsch = quizAnsicht(basis({ meine: { lauf: LAUF, antworten: [null, 3, null] } }))
		expect(falsch.antworten[3]).toMatchObject({
			eigene: true,
			richtig: false,
			marke: 'Deine Antwort',
		})
		expect(falsch.antworten[2]).toMatchObject({ richtig: true, marke: 'Richtig' })
		expect(falsch.fuss).toBe('Nicht richtig. Richtig ist C.')
	})

	it('Verteilung noch nicht da: Anzahl unbekannt (null)', () => {
		const a = quizAnsicht(basis({ stand: summe(1, 12, null) }))
		expect(a.antworten.map((x) => x.anzahl)).toEqual([null, null, null, null])
	})

	it('Staff: Knöpfe Zurücksetzen und Nächste Frage; bei der letzten Quiz beenden; Namen unter den Balken', () => {
		const staff = (frageNr: number, extra: Partial<AnsichtEingabe> = {}) =>
			basis({
				rolle: 'staff',
				schreibbar: true,
				steuerung: steuerung('aufgeloest', frageNr),
				stand: summe(frageNr, 3, [1, 2, 0, 0]),
				staff: staffDaten([
					{ userId: 'a', anzeige: 'Anna', verbunden: true, antworten: [null, 1, 0] },
					{ userId: 'b', anzeige: 'Carl', verbunden: true, antworten: [null, 1, 0] },
					{ userId: 'c', anzeige: 'Dora', verbunden: true, antworten: [null, 0, 0] },
				]),
				...extra,
			})
		expect(quizAnsicht(staff(1)).aktionen).toEqual(['namen', 'zuruecksetzen', 'weiter'])
		expect(quizAnsicht(staff(2)).aktionen).toEqual(['namen', 'zuruecksetzen', 'beenden'])
		expect(quizAnsicht(staff(1)).antworten.every((x) => x.namen === null)).toBe(true)
		const mitNamen = quizAnsicht(staff(1, { namenZeigen: true }))
		expect(mitNamen.antworten[1]!.namen).toEqual(['Anna', 'Carl'])
		expect(mitNamen.antworten[0]!.namen).toEqual(['Dora'])
		expect(quizAnsicht(staff(1)).fuss).toBeNull()
	})
})

describe('quizAnsicht: beendet', () => {
	it('Teilnehmende: eigenes Ergebnis', () => {
		const a = quizAnsicht(
			eingabe({
				steuerung: steuerung('beendet', 2),
				meine: { lauf: LAUF, antworten: [1, 2, 3] },
			}),
		)
		expect(a.art).toBe('beendet')
		expect(a.ueberzeile).toBe('Dein Ergebnis')
		expect(a.ergebnis).toMatchObject({
			richtig: 2,
			gesamt: 3,
			text: '2 von 3 richtig',
			jeFrage: ['richtig', 'richtig', 'falsch'],
		})
		expect(a.fuss).toBe('Danke fürs Mitmachen.')
	})

	it('ohne jede Antwort', () => {
		const a = quizAnsicht(
			eingabe({
				steuerung: steuerung('beendet', 2),
				meine: { lauf: LAUF, antworten: [null, null, null] },
			}),
		)
		expect(a.ergebnis).toMatchObject({
			richtig: 0,
			gesamt: 3,
			jeFrage: ['keine', 'keine', 'keine'],
		})
		expect(a.fuss).toBe('Du hast in diesem Durchlauf keine Frage beantwortet.')
	})

	it('Staff: Übersicht je Frage, Teilnehmende gezählt, Person nur nach Knopf', () => {
		const personen: QuizStaffNachricht['personen'] = [
			{ userId: 'a', anzeige: 'Anna', verbunden: true, antworten: [1, 2, 3] },
			{ userId: 'b', anzeige: 'Carl', verbunden: false, antworten: [1, 0, null] },
			{ userId: 'c', anzeige: 'Dora', verbunden: true, antworten: [null, null, null] },
		]
		const zu = quizAnsicht(
			eingabe({
				rolle: 'staff',
				schreibbar: true,
				steuerung: steuerung('beendet', 2),
				staff: staffDaten(personen),
			}),
		)
		expect(zu.ueberzeile).toBe('Quiz beendet')
		expect(zu.zaehler?.text).toBe('2 haben mitgemacht')
		expect(zu.uebersicht!.jeFrage.map((f) => [f.richtig, f.antworten, f.prozent])).toEqual([
			[2, 2, 100],
			[1, 2, 50],
			[0, 1, 0],
		])
		expect(zu.uebersicht!.personen).toBeNull()
		expect(zu.aktionen).toEqual(['namen', 'zuruecksetzen'])
		const auf = quizAnsicht(
			eingabe({
				rolle: 'staff',
				schreibbar: true,
				steuerung: steuerung('beendet', 2),
				staff: staffDaten(personen),
				namenZeigen: true,
			}),
		)
		expect(auf.uebersicht!.personen!.zeilen.map((z) => [z.anzeige, z.richtig])).toEqual([
			['Anna', 2],
			['Carl', 1],
		])
	})
})

describe('Ableitungen', () => {
	it('eigenesErgebnis zählt richtige und markiert je Frage', () => {
		expect(eigenesErgebnis(DATEI, [1, 0, null])).toEqual({
			richtig: 1,
			gesamt: 3,
			beantwortet: 2,
			jeFrage: ['richtig', 'falsch', 'keine'],
		})
	})

	it('uebersichtJeFrage: Prozent = Richtige unter den Antworten, Rundung', () => {
		const personen = [
			{ userId: 'a', anzeige: 'A', verbunden: true, antworten: [1, null, null] },
			{ userId: 'b', anzeige: 'B', verbunden: true, antworten: [1, null, null] },
			{ userId: 'c', anzeige: 'C', verbunden: true, antworten: [0, null, null] },
		] as QuizStaffNachricht['personen']
		expect(uebersichtJeFrage(DATEI, personen)[0]).toEqual({ richtig: 2, antworten: 3, prozent: 67 })
		expect(uebersichtJeFrage(DATEI, personen)[1]).toEqual({ richtig: 0, antworten: 0, prozent: 0 })
	})

	it('uebersichtJePerson: nach Name, höchstens 30 Zeilen, Rest als weitere', () => {
		const personen = Array.from({ length: 33 }, (_, i) => ({
			userId: `u${i}`,
			anzeige: `Person ${String(i).padStart(2, '0')}`,
			verbunden: true,
			antworten: [1, null, null],
		})) as QuizStaffNachricht['personen']
		const r = uebersichtJePerson(DATEI, personen)
		expect(r.zeilen).toHaveLength(30)
		expect(r.weitere).toBe(3)
		expect(r.zeilen[0]!.anzeige).toBe('Person 00')
	})
})

describe('quizAnsicht: Nachbesserung aus dem Review', () => {
	const tn = (extra: Partial<AnsichtEingabe> = {}) =>
		eingabe({ steuerung: steuerung('frage', 0), ...extra })
	const ALT = 'AlterLauf001'

	// Punkt 2: ausstehend und fehler gehören zu einem Lauf
	it('ausstehende Antwort aus einem früheren Lauf wird im neuen Lauf nicht gezeigt', () => {
		const a = quizAnsicht(
			tn({ ausstehend: { id: 1, lauf: ALT, frage: 0, antwort: 2, seit: 10_000 } }),
		)
		expect(a.antworten.some((x) => x.gewaehlt)).toBe(false)
		expect(a.status?.art).toBe('waehlen')
	})

	it('Ablehnung aus einem früheren Lauf wirkt im neuen Lauf nicht', () => {
		const a = quizAnsicht(tn({ fehler: { grund: 'zu-schnell', lauf: ALT, frage: 0 } }))
		expect(a.status?.art).toBe('waehlen')
		const b = quizAnsicht({
			...eingabe({ steuerung: steuerung('aufgeloest', 0) }),
			fehler: { grund: 'nicht-offen', lauf: ALT, frage: 0 },
		})
		expect(b.status?.art).not.toBe('zu-spaet')
	})

	it('Ablehnung anderer-lauf zeigt nichts an', () => {
		const a = quizAnsicht(tn({ fehler: { grund: 'anderer-lauf', lauf: LAUF, frage: 0 } }))
		expect(a.status?.art).toBe('waehlen')
	})

	// Punkt 4: Fragenzahl der Datei gegen anzahl der Steuerung
	it('Datei mit anderer Fragenzahl als die Steuerung: wie geändert, nicht klemmen', () => {
		const s = { ...steuerung('aufgeloest', 4), anzahl: 6 }
		const staff = quizAnsicht(eingabe({ steuerung: s, rolle: 'staff', schreibbar: true }))
		expect(staff.art).toBe('geaendert')
		expect(staff.aktionen).toEqual(['zuruecksetzen'])
		const teilnehmer = quizAnsicht(eingabe({ steuerung: s }))
		expect(teilnehmer.art).toBe('geaendert')
		expect(teilnehmer.fuss).toBe('Die Fragen haben sich geändert. Lade die Seite neu.')
	})

	// Punkt 6: eigene Texte je Ablehnung
	it.each([
		[
			'zu-schnell',
			'Zu viele Antworten kurz hintereinander. Warte einen Moment und tippe dann noch einmal.',
		],
		['voll', 'Dieses Quiz nimmt keine weiteren Teilnehmenden an. Sag der Kursleitung Bescheid.'],
		[
			'ungueltig',
			'Die Antwort ließ sich nicht speichern. Lade die Seite neu und versuche es noch einmal.',
		],
		[
			'server',
			'Die Antwort ließ sich nicht speichern. Lade die Seite neu und versuche es noch einmal.',
		],
		['nicht-offen', 'Nicht gesendet. Tippe deine Antwort noch einmal an.'],
		['andere-frage', 'Nicht gesendet. Tippe deine Antwort noch einmal an.'],
	] as const)('Ablehnung %s in laufender Frage: eigener Text', (grund, text) => {
		const a = quizAnsicht(tn({ fehler: { grund, id: 1, lauf: LAUF, frage: 0 } }))
		expect(a.status).toEqual({ art: 'nicht-gesendet', text })
	})

	// Punkt 7: „noch unbekannt“ ist nicht „keine Antwort“
	it('beendet ohne quiz-meine: Antworten werden geladen, keine Zahl', () => {
		const a = quizAnsicht(tn({ steuerung: steuerung('beendet', 2), meine: null }))
		expect(a.ergebnis).toBeNull()
		expect(a.fuss).toBe('Deine Antworten werden geladen …')
	})

	it('beendet mit quiz-meine eines anderen Laufs gilt ebenfalls als unbekannt', () => {
		const a = quizAnsicht(
			tn({
				steuerung: steuerung('beendet', 2),
				meine: { lauf: ALT, antworten: [1, 2, 3] },
			}),
		)
		expect(a.ergebnis).toBeNull()
		expect(a.fuss).toBe('Deine Antworten werden geladen …')
	})

	it('aufgelöst ohne quiz-meine: Antworten werden geladen statt „nicht beantwortet“', () => {
		const a = quizAnsicht(
			tn({ steuerung: steuerung('aufgeloest', 1), stand: summe(1, 12, [2, 1, 8, 1]) }),
		)
		expect(a.fuss).toBe('Deine Antworten werden geladen …')
		expect(a.antworten.some((x) => x.eigene)).toBe(false)
	})

	it('ohne Verbindung bleibt es beim bisherigen Ergebnis', () => {
		const a = quizAnsicht(tn({ steuerung: steuerung('beendet', 2), meine: null, verbunden: false }))
		expect(a.ergebnis?.text).toBe('0 von 3 richtig')
	})

	// Punkt 10
	it('Staff ohne quiz-staff: „1 hat geantwortet“', () => {
		const staff = (n: number) =>
			quizAnsicht(
				eingabe({
					rolle: 'staff',
					schreibbar: true,
					steuerung: steuerung('frage', 0),
					stand: summe(0, n),
				}),
			).zaehler?.text
		expect(staff(1)).toBe('1 hat geantwortet')
		expect(staff(2)).toBe('2 haben geantwortet')
	})
})
