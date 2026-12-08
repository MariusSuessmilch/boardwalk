import { describe, expect, it } from 'vitest'
import { erzeugeQuizKanal } from './quiz-kanal'

const KEY = 'frame:lokal-quiz-n8n#1'
const LAUF = 'Xy3kP0aQ9bR_'
const HASH = '0a1b2c3d4e5f'

function aufbau(verbunden = true) {
	const gesendet: string[] = []
	let on = verbunden
	const kanal = erzeugeQuizKanal({
		senden: (text) => {
			if (!on) return false
			gesendet.push(text)
			return true
		},
		verbunden: () => on,
		jetzt: () => 1000,
	})
	return {
		kanal,
		gesendet,
		setVerbunden: (v: boolean) => {
			on = v
			kanal.verbindungGeaendert()
		},
	}
}

const antwort = { quiz: KEY, lauf: LAUF, hash: HASH, frage: 1, antwort: 2 as const }

describe('QuizKanal', () => {
	it('antworten ohne Verbindung gibt null zurück und sendet nichts', () => {
		const { kanal, gesendet } = aufbau(false)
		expect(kanal.antworten(antwort)).toBeNull()
		expect(gesendet).toEqual([])
		expect(kanal.verbunden).toBe(false)
	})

	it('antworten sendet eine quiz-antwort mit hochgezählter id', () => {
		const { kanal, gesendet } = aufbau()
		const a = kanal.antworten(antwort)!
		const b = kanal.antworten({ ...antwort, antwort: 3 })!
		expect(b).toBeGreaterThan(a)
		expect(JSON.parse(gesendet[0]!)).toEqual({ type: 'quiz-antwort', ...antwort, id: a })
		expect(kanal.ausstehend(KEY)).toMatchObject({
			id: b,
			lauf: LAUF,
			frage: 1,
			antwort: 3,
			seit: 1000,
		})
	})

	it('quiz-ok führt meine nach und beendet das Ausstehende', () => {
		const { kanal } = aufbau()
		const id = kanal.antworten(antwort)!
		kanal.empfange(
			JSON.stringify({ type: 'quiz-ok', quiz: KEY, lauf: LAUF, frage: 1, antwort: 2, id }),
		)
		expect(kanal.ausstehend(KEY)).toBeNull()
		expect(kanal.meine(KEY)).toEqual({ lauf: LAUF, antworten: [null, 2] })
	})

	it('quiz-ok in einem neuen Lauf ersetzt die alte Liste', () => {
		const { kanal } = aufbau()
		kanal.empfange(
			JSON.stringify({
				type: 'quiz-meine',
				quiz: KEY,
				lauf: 'AltAltAlt1_',
				antworten: [1, 1, null],
			}),
		)
		kanal.empfange(
			JSON.stringify({ type: 'quiz-ok', quiz: KEY, lauf: LAUF, frage: 0, antwort: 3, id: 5 }),
		)
		expect(kanal.meine(KEY)).toEqual({ lauf: LAUF, antworten: [3] })
	})

	it('quiz-meine ersetzt meine', () => {
		const { kanal } = aufbau()
		kanal.empfange(
			JSON.stringify({ type: 'quiz-meine', quiz: KEY, lauf: LAUF, antworten: [2, null, null] }),
		)
		expect(kanal.meine(KEY)).toEqual({ lauf: LAUF, antworten: [2, null, null] })
		kanal.empfange(
			JSON.stringify({ type: 'quiz-meine', quiz: KEY, lauf: LAUF, antworten: [null, null, null] }),
		)
		expect(kanal.meine(KEY)!.antworten).toEqual([null, null, null])
	})

	it('quiz-staff füllt staff', () => {
		const { kanal } = aufbau()
		const staff = {
			type: 'quiz-staff',
			quiz: KEY,
			lauf: LAUF,
			hash: HASH,
			anzahl: 3,
			personen: [{ userId: 'u1', anzeige: 'Anna', verbunden: true, antworten: [2, null, null] }],
		}
		expect(kanal.staff(KEY)).toBeNull()
		kanal.empfange(JSON.stringify(staff))
		expect(kanal.staff(KEY)).toEqual(staff)
	})

	it('quiz-fehler beendet das Ausstehende und merkt den Grund', () => {
		const { kanal } = aufbau()
		const id = kanal.antworten(antwort)!
		kanal.empfange(JSON.stringify({ type: 'quiz-fehler', quiz: KEY, id, grund: 'nicht-offen' }))
		expect(kanal.ausstehend(KEY)).toBeNull()
		expect(kanal.fehler(KEY)).toEqual({ grund: 'nicht-offen', id, frage: 1, lauf: LAUF })
	})

	it('eine neue Antwort löscht den alten Fehler', () => {
		const { kanal } = aufbau()
		const id = kanal.antworten(antwort)!
		kanal.empfange(JSON.stringify({ type: 'quiz-fehler', quiz: KEY, id, grund: 'zu-schnell' }))
		kanal.antworten(antwort)
		expect(kanal.fehler(KEY)).toBeNull()
	})

	it('Verbindungsverlust: ausstehende Antworten gelten als nicht gesendet', () => {
		const { kanal, setVerbunden } = aufbau()
		kanal.antworten(antwort)
		setVerbunden(false)
		expect(kanal.ausstehend(KEY)).toBeNull()
		expect(kanal.verbunden).toBe(false)
	})

	it('ignoriert whoami und Unsinn, meldet Änderungen an Zuhörer bis zur Abmeldung', () => {
		const { kanal } = aufbau()
		let n = 0
		const off = kanal.subscribe(() => n++)
		kanal.empfange(
			JSON.stringify({ type: 'whoami', userId: 'x', name: 'y', role: 'trainer', readOnly: false }),
		)
		kanal.empfange('kein json')
		expect(n).toBe(0)
		kanal.empfange(JSON.stringify({ type: 'quiz-meine', quiz: KEY, lauf: LAUF, antworten: [null] }))
		expect(n).toBe(1)
		kanal.antworten(antwort)
		expect(n).toBe(2)
		off()
		kanal.verbindungGeaendert()
		expect(n).toBe(2)
	})
})
