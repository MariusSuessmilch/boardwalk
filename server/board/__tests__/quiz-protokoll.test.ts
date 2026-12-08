import { describe, expect, it } from 'vitest'
import {
	QUIZ_HASH_MUSTER,
	QUIZ_LAUF_MUSTER,
	QUIZ_MAX_NACHRICHT_BYTES,
	QUIZ_SCHLUESSEL_MUSTER,
	leseNachrichtAnClient,
	leseNachrichtAnServer,
	leseSteuerung,
	leseSumme,
	quizSchluessel,
} from '../quiz-protokoll.js'

const steuerung = {
	lauf: 'Xy3kP0aQ9bR_',
	hash: '0a1b2c3d4e5f',
	anzahl: 6,
	phase: 'frage',
	frage: 1,
}

const antwort = {
	type: 'quiz-antwort',
	quiz: 'frame:lokal-quiz-n8n#1',
	lauf: 'Xy3kP0aQ9bR_',
	hash: '0a1b2c3d4e5f',
	frage: 1,
	antwort: 2,
	id: 17,
}

describe('Quiz-Protokoll: Schlüssel und Muster', () => {
	it('baut den Schlüssel aus Folie und Nummer', () => {
		expect(quizSchluessel('frame:lokal-quiz-n8n', 1)).toBe('frame:lokal-quiz-n8n#1')
		expect(QUIZ_SCHLUESSEL_MUSTER.test('frame:lokal-quiz-n8n#1')).toBe(true)
		expect(QUIZ_SCHLUESSEL_MUSTER.test('frame:abc#99')).toBe(true)
	})

	it('lehnt falsche Schlüssel ab', () => {
		expect(QUIZ_SCHLUESSEL_MUSTER.test('frame:abc#0')).toBe(false)
		expect(QUIZ_SCHLUESSEL_MUSTER.test('frame:abc#100')).toBe(false)
		expect(QUIZ_SCHLUESSEL_MUSTER.test('abc#1')).toBe(false)
		expect(QUIZ_SCHLUESSEL_MUSTER.test('frame:a b#1')).toBe(false)
	})

	it('Lauf- und Hashmuster', () => {
		expect(QUIZ_LAUF_MUSTER.test('Xy3kP0aQ9bR_')).toBe(true)
		expect(QUIZ_LAUF_MUSTER.test('kurz')).toBe(false)
		expect(QUIZ_HASH_MUSTER.test('0a1b2c3d4e5f')).toBe(true)
		expect(QUIZ_HASH_MUSTER.test('0A1B2C3D4E5F')).toBe(false)
	})
})

describe('leseSteuerung', () => {
	it('nimmt den gültigen Wert und lässt Zusatzfelder weg', () => {
		expect(leseSteuerung({ ...steuerung, extra: 'x' })).toEqual(steuerung)
	})

	it('verwirft ungültige Werte', () => {
		expect(leseSteuerung({ ...steuerung, phase: 'läuft' })).toBeNull()
		expect(leseSteuerung({ ...steuerung, frage: 6 })).toBeNull()
		expect(leseSteuerung({ ...steuerung, frage: -1 })).toBeNull()
		expect(leseSteuerung({ ...steuerung, anzahl: 0, frage: 0 })).toBeNull()
		expect(leseSteuerung({ ...steuerung, anzahl: 21 })).toBeNull()
		expect(leseSteuerung({ ...steuerung, lauf: 'kurz' })).toBeNull()
		expect(leseSteuerung({ ...steuerung, hash: '0A1B2C3D4E5F' })).toBeNull()
		expect(leseSteuerung({ ...steuerung, frage: 1.5 })).toBeNull()
		expect(leseSteuerung(null)).toBeNull()
		expect(leseSteuerung('text')).toBeNull()
		expect(leseSteuerung([])).toBeNull()
	})
})

describe('leseSumme', () => {
	const summe = {
		lauf: 'Xy3kP0aQ9bR_',
		hash: '0a1b2c3d4e5f',
		frage: 0,
		antworten: 3,
		verteilung: null,
	}

	it('nimmt null und vier Zahlen als Verteilung', () => {
		expect(leseSumme(summe)).toEqual(summe)
		expect(leseSumme({ ...summe, verteilung: [1, 0, 2, 0], extra: 1 })).toEqual({
			...summe,
			verteilung: [1, 0, 2, 0],
		})
	})

	it('verlangt vier nicht-negative ganze Zahlen', () => {
		expect(leseSumme({ ...summe, verteilung: [1, 2, 3] })).toBeNull()
		expect(leseSumme({ ...summe, verteilung: [1, 2, 3, 4, 5] })).toBeNull()
		expect(leseSumme({ ...summe, verteilung: [1, -1, 0, 0] })).toBeNull()
		expect(leseSumme({ ...summe, verteilung: [1, 0.5, 0, 0] })).toBeNull()
		expect(leseSumme({ ...summe, verteilung: undefined })).toBeNull()
		expect(leseSumme({ ...summe, antworten: -1 })).toBeNull()
		expect(leseSumme(42)).toBeNull()
	})
})

describe('leseNachrichtAnServer', () => {
	it('nimmt eine gültige Antwort', () => {
		expect(leseNachrichtAnServer(JSON.stringify(antwort))).toEqual(antwort)
	})

	it('lehnt falsche Felder ab', () => {
		for (const kaputt of [
			{ ...antwort, antwort: 4 },
			{ ...antwort, frage: -1 },
			{ ...antwort, id: '17' },
			{ ...antwort, id: -1 },
			{ ...antwort, id: 2 ** 31 },
			{ ...antwort, quiz: 'ohne-frame' },
			{ ...antwort, lauf: 'x' },
			{ ...antwort, hash: 'ZZ' },
			{ ...antwort, frage: 20 },
		]) {
			expect(leseNachrichtAnServer(JSON.stringify(kaputt))).toBe('ungueltig')
		}
	})

	it('zählt Bytes, nicht Zeichen', () => {
		const roh = JSON.stringify({ ...antwort, extra: 'ä'.repeat(260) })
		expect(roh.length).toBeLessThan(QUIZ_MAX_NACHRICHT_BYTES + 100)
		expect(new TextEncoder().encode(roh).length).toBeGreaterThan(QUIZ_MAX_NACHRICHT_BYTES)
		expect(leseNachrichtAnServer(roh)).toBe('ungueltig')
		const knapp = JSON.stringify({ ...antwort, extra: 'a'.repeat(100) })
		expect(leseNachrichtAnServer(knapp)).toEqual(antwort)
	})

	it('ignoriert Nachrichten ohne quiz-Typ', () => {
		expect(leseNachrichtAnServer('{"type":"whoami"}')).toBeNull()
		expect(leseNachrichtAnServer('{"foo":1}')).toBeNull()
		expect(leseNachrichtAnServer('[1]')).toBeNull()
	})

	it('kaputtes JSON und unbekannte quiz-Typen sind ungültig', () => {
		expect(leseNachrichtAnServer('{"type":"quiz-antwort"')).toBe('ungueltig')
		expect(leseNachrichtAnServer('{"type":"quiz-unbekannt"}')).toBe('ungueltig')
	})

	it('Text, der kein JSON ist, ist ungültig', () => {
		expect(leseNachrichtAnServer('hallo')).toBe('ungueltig')
	})
})

describe('leseNachrichtAnClient', () => {
	const quiz = 'frame:lokal-quiz-n8n#1'
	const lauf = 'Xy3kP0aQ9bR_'

	it('erkennt quiz-ok', () => {
		const ok = { type: 'quiz-ok', quiz, lauf, frage: 1, antwort: 2, id: 17 }
		expect(leseNachrichtAnClient(JSON.stringify(ok))).toEqual(ok)
	})

	it('erkennt quiz-fehler mit und ohne quiz und id', () => {
		expect(leseNachrichtAnClient('{"type":"quiz-fehler","grund":"ungueltig"}')).toEqual({
			type: 'quiz-fehler',
			grund: 'ungueltig',
		})
		const voll = { type: 'quiz-fehler', quiz, id: 3, grund: 'andere-frage' }
		expect(leseNachrichtAnClient(JSON.stringify(voll))).toEqual(voll)
		expect(leseNachrichtAnClient('{"type":"quiz-fehler","grund":"quatsch"}')).toBeNull()
	})

	it('erkennt quiz-meine', () => {
		const meine = { type: 'quiz-meine', quiz, lauf, antworten: [2, null, null, 0, 3, null] }
		expect(leseNachrichtAnClient(JSON.stringify(meine))).toEqual(meine)
		expect(leseNachrichtAnClient(JSON.stringify({ ...meine, antworten: [] }))).toBeNull()
		expect(leseNachrichtAnClient(JSON.stringify({ ...meine, antworten: [4] }))).toBeNull()
		expect(
			leseNachrichtAnClient(JSON.stringify({ ...meine, antworten: Array(21).fill(null) })),
		).toBeNull()
	})

	it('erkennt quiz-staff', () => {
		const staff = {
			type: 'quiz-staff',
			quiz,
			lauf,
			hash: '0a1b2c3d4e5f',
			anzahl: 2,
			personen: [{ userId: '3f2a', anzeige: 'Anna Teil', verbunden: true, antworten: [2, null] }],
		}
		expect(leseNachrichtAnClient(JSON.stringify(staff))).toEqual(staff)
		expect(
			leseNachrichtAnClient(
				JSON.stringify({
					...staff,
					personen: [{ userId: 'x', anzeige: 'A', verbunden: 1, antworten: [] }],
				}),
			),
		).toBeNull()
	})

	it('whoami und Unsinn sind null', () => {
		expect(leseNachrichtAnClient('{"type":"whoami","userId":"x"}')).toBeNull()
		expect(leseNachrichtAnClient('kein json')).toBeNull()
		expect(leseNachrichtAnClient('null')).toBeNull()
	})
})
