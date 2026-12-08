import { describe, expect, it } from 'vitest'
import {
	Takt,
	anzeigeNamen,
	neuerDurchlauf,
	passt,
	pruefeAntwort,
	staffPersonen,
	summe,
	type QuizDurchlauf,
} from '../quiz-regeln.js'
import {
	QUIZ_MAX_PERSONEN,
	leseNachrichtAnClient,
	type QuizAntwortNachricht,
	type QuizSteuerung,
} from '../quiz-protokoll.js'

const steuerung: QuizSteuerung = {
	lauf: 'Xy3kP0aQ9bR_',
	hash: '0a1b2c3d4e5f',
	anzahl: 4,
	phase: 'frage',
	frage: 1,
}

const nachricht: QuizAntwortNachricht = {
	type: 'quiz-antwort',
	quiz: 'frame:q#1',
	lauf: steuerung.lauf,
	hash: steuerung.hash,
	frage: 1,
	antwort: 2,
	id: 1,
}

describe('pruefeAntwort', () => {
	it('nimmt eine passende Antwort an', () => {
		expect(pruefeAntwort(steuerung, nachricht)).toBeNull()
	})

	it('prüft nicht-offen vor anderer-lauf vor andere-frage', () => {
		const falsch = { ...nachricht, lauf: 'AndererLauf99', hash: 'ffffffffffff', frage: 3 }
		expect(pruefeAntwort(null, falsch)).toBe('nicht-offen')
		expect(pruefeAntwort({ ...steuerung, phase: 'aufgeloest' }, falsch)).toBe('nicht-offen')
		expect(pruefeAntwort({ ...steuerung, phase: 'bereit', frage: 0 }, nachricht)).toBe(
			'nicht-offen',
		)
		expect(pruefeAntwort({ ...steuerung, phase: 'beendet' }, nachricht)).toBe('nicht-offen')
		expect(pruefeAntwort(steuerung, falsch)).toBe('anderer-lauf')
		expect(pruefeAntwort(steuerung, { ...nachricht, frage: 3 })).toBe('andere-frage')
		expect(pruefeAntwort(steuerung, { ...nachricht, hash: 'ffffffffffff' })).toBe('anderer-lauf')
	})
})

describe('Takt', () => {
	const takt = () => new Takt({ anzahl: 20, fensterMs: 10_000 })

	it('erlaubt 20, lehnt die 21. ab und meldet die erste Ablehnung je Fenster einmal', () => {
		const t = takt()
		for (let i = 0; i < 20; i++) expect(t.erlaubt('a', 1000 + i).ok).toBe(true)
		expect(t.erlaubt('a', 1100)).toEqual({ ok: false, melden: true })
		expect(t.erlaubt('a', 1200)).toEqual({ ok: false, melden: false })
	})

	it('erlaubt nach dem Fenster wieder', () => {
		const t = takt()
		for (let i = 0; i < 21; i++) t.erlaubt('a', 1000)
		expect(t.erlaubt('a', 11_001).ok).toBe(true)
	})

	it('zählt je Person getrennt', () => {
		const t = takt()
		for (let i = 0; i < 21; i++) t.erlaubt('a', 1000)
		expect(t.erlaubt('b', 1000).ok).toBe(true)
	})
})

describe('Durchlauf', () => {
	const leer = (): QuizDurchlauf => neuerDurchlauf(steuerung, Date.UTC(2026, 10, 23, 9, 12))

	it('neuerDurchlauf übernimmt Lauf, Hash und Anzahl', () => {
		expect(leer()).toEqual({
			lauf: steuerung.lauf,
			hash: steuerung.hash,
			anzahl: 4,
			begonnen: '2026-11-23T09:12:00.000Z',
			personen: {},
		})
	})

	it('passt erkennt neuen Lauf, neuen Hash und neue Anzahl', () => {
		const d = leer()
		expect(passt(d, steuerung)).toBe(true)
		expect(passt(d, { ...steuerung, phase: 'aufgeloest' })).toBe(true)
		expect(passt(d, { ...steuerung, lauf: 'NeuerLauf0001' })).toBe(false)
		expect(passt(d, { ...steuerung, hash: 'ffffffffffff' })).toBe(false)
		expect(passt(d, { ...steuerung, anzahl: 5 })).toBe(false)
	})

	it('summe: in frage keine Verteilung, ab aufgeloest die der laufenden Frage', () => {
		const d = leer()
		d.personen.a = { name: 'A', seit: 1, antworten: [0, 1, null, null] }
		d.personen.b = { name: 'B', seit: 2, antworten: [null, 1, null, null] }
		d.personen.c = { name: 'C', seit: 3, antworten: [null, 3, null, null] }
		d.personen.d = { name: 'D', seit: 4, antworten: [2, null, null, null] }
		expect(summe(d, steuerung)).toEqual({
			lauf: steuerung.lauf,
			hash: steuerung.hash,
			frage: 1,
			antworten: 3,
			verteilung: null,
		})
		expect(summe(d, { ...steuerung, phase: 'aufgeloest' }).verteilung).toEqual([0, 2, 0, 1])
		expect(summe(d, { ...steuerung, phase: 'beendet', frage: 3 })).toMatchObject({
			frage: 3,
			antworten: 0,
			verteilung: [0, 0, 0, 0],
		})
	})

	it('summe: Umwählen zählt die Person einmal', () => {
		const d = leer()
		d.personen.a = { name: 'A', seit: 1, antworten: [null, 1, null, null] }
		d.personen.a.antworten[1] = 2
		const s = summe(d, { ...steuerung, phase: 'aufgeloest' })
		expect(s.antworten).toBe(1)
		expect(s.verteilung).toEqual([0, 0, 1, 0])
	})

	it('summe: bereit ist leer', () => {
		const d = leer()
		d.personen.a = { name: 'A', seit: 1, antworten: [1, null, null, null] }
		expect(summe(d, { ...steuerung, phase: 'bereit', frage: 0 })).toMatchObject({
			frage: 0,
			antworten: 0,
			verteilung: null,
		})
	})
})

describe('anzeigeNamen', () => {
	it('hängt (2), (3) nach seit an, Groß- und Kleinschreibung gleich', () => {
		const m = anzeigeNamen([
			{ userId: 'c', name: 'ANNA ', seit: 30 },
			{ userId: 'a', name: 'Anna', seit: 10 },
			{ userId: 'b', name: 'anna', seit: 20 },
			{ userId: 'd', name: 'Berta', seit: 5 },
		])
		expect(m.get('a')).toBe('Anna')
		expect(m.get('b')).toBe('anna (2)')
		expect(m.get('c')).toBe('ANNA (3)')
		expect(m.get('d')).toBe('Berta')
	})
})

describe('staffPersonen', () => {
	it('vereint Verbundene ohne Antwort und Getrennte mit Antwort, sortiert nach Anzeige', () => {
		const d = neuerDurchlauf(steuerung, 0)
		d.personen.u1 = { name: 'Zora', seit: 1, antworten: [null, 2, null, null] }
		d.personen.u2 = { name: 'Anna', seit: 2, antworten: [null, null, null, null] }
		const liste = staffPersonen(d, [
			{ userId: 'u2', name: 'Anna' },
			{ userId: 'u3', name: 'Mara' },
		])
		expect(liste.map((p) => [p.userId, p.anzeige, p.verbunden])).toEqual([
			['u2', 'Anna', true],
			['u3', 'Mara', true],
			['u1', 'Zora', false],
		])
		expect(liste[1].antworten).toEqual([null, null, null, null])
		expect(liste[2].antworten).toEqual([null, 2, null, null])
	})

	it('gleiche Namen werden unterscheidbar', () => {
		const d = neuerDurchlauf(steuerung, 0)
		d.personen.u1 = { name: 'Anna', seit: 1, antworten: [null, null, null, null] }
		const liste = staffPersonen(d, [
			{ userId: 'u1', name: 'Anna' },
			{ userId: 'u2', name: 'Anna' },
		])
		expect(liste.map((p) => p.anzeige)).toEqual(['Anna', 'Anna (2)'])
	})

	describe('Grenzen des Lesers (quiz-staff bleibt gültig)', () => {
		const nachricht = (d: QuizDurchlauf, verbunden: { userId: string; name: string }[]) =>
			JSON.stringify({
				type: 'quiz-staff',
				quiz: 'frame:q#1',
				lauf: d.lauf,
				hash: d.hash,
				anzahl: d.anzahl,
				personen: staffPersonen(d, verbunden),
			})

		it('300 Personen im Durchlauf und weitere Verbundene: höchstens 300, die mit Antwort bleiben', () => {
			const d = neuerDurchlauf(steuerung, 0)
			for (let i = 0; i < QUIZ_MAX_PERSONEN; i++) {
				d.personen[`p${i}`] = { name: `Person ${i}`, seit: i, antworten: [null, 1, null, null] }
			}
			const verbunden = Array.from({ length: 10 }, (_, i) => ({
				userId: `v${i}`,
				name: `Neu ${i}`,
			}))
			const liste = staffPersonen(d, verbunden)
			expect(liste).toHaveLength(QUIZ_MAX_PERSONEN)
			expect(liste.every((p) => p.userId.startsWith('p'))).toBe(true)
			const gelesen = leseNachrichtAnClient(nachricht(d, verbunden))
			expect(gelesen?.type).toBe('quiz-staff')
		})

		it('Verbundene ohne Antwort füllen nur den freien Platz auf', () => {
			const d = neuerDurchlauf(steuerung, 0)
			for (let i = 0; i < QUIZ_MAX_PERSONEN - 2; i++) {
				d.personen[`p${i}`] = { name: `Person ${i}`, seit: i, antworten: [null, 1, null, null] }
			}
			const verbunden = Array.from({ length: 5 }, (_, i) => ({ userId: `v${i}`, name: `Neu ${i}` }))
			const liste = staffPersonen(d, verbunden)
			expect(liste).toHaveLength(QUIZ_MAX_PERSONEN)
			expect(liste.filter((p) => p.userId.startsWith('v'))).toHaveLength(2)
			expect(leseNachrichtAnClient(nachricht(d, verbunden))).not.toBeNull()
		})

		it('Name mit 300 Zeichen wird gekürzt, der Zusatz (2) bleibt', () => {
			const d = neuerDurchlauf(steuerung, 0)
			const lang = 'Ä'.repeat(300)
			d.personen.u1 = { name: lang, seit: 1, antworten: [null, 1, null, null] }
			d.personen.u2 = { name: lang, seit: 2, antworten: [null, 2, null, null] }
			const liste = staffPersonen(d, [])
			expect(liste.map((p) => p.anzeige.length)).toEqual([200, 200])
			expect(liste.some((p) => p.anzeige.endsWith(' (2)'))).toBe(true)
			expect(leseNachrichtAnClient(nachricht(d, []))?.type).toBe('quiz-staff')
		})
	})
})
