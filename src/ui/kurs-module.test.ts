import { describe, expect, it } from 'vitest'
import { fehlerAusAntwort, kursName, kursOptionen, resetAdresse } from './kurs-module'

import { setzeKursIndex } from '../board/content/modul'

const OPTIONEN = [
	{ id: 'alpha', name: 'Alpha' },
	{ id: 'beta', name: 'Beta kurs' },
]

describe('Kurse im Admin-Panel', () => {
	it('Namen aus der Liste des Servers; ohne Angabe der Standardkurs, Unbekanntes mit seiner ID', () => {
		setzeKursIndex({ defaultModul: 'alpha' })
		expect(kursName('beta', OPTIONEN)).toBe('Beta kurs')
		expect(kursName(undefined, OPTIONEN)).toBe('Alpha')
		expect(kursName('neu', OPTIONEN)).toBe('neu')
	})

	it('ohne Anmeldung gibt es keine Auswahl', () => {
		expect(kursOptionen()).toEqual([])
	})

	it('zeigt die deutsche Meldung des Servers, sonst den Rückfall', async () => {
		const meldung = 'Raum "020" hat keine Board-Daten für second'
		const res = new Response(JSON.stringify({ error: meldung }), { status: 404 })
		await expect(fehlerAusAntwort(res, 'Fehler')).resolves.toBe(meldung)
		await expect(fehlerAusAntwort(new Response('<html>', { status: 502 }), 'Fehler')).resolves.toBe(
			'Fehler',
		)
	})

	it('Reset-Adresse: das offene Board (Raum und Modul)', () => {
		expect(resetAdresse('001', 'second')).toBe('/board/rooms/001/reset?modul=second')
		expect(resetAdresse('001', 'primary')).toBe('/board/rooms/001/reset?modul=primary')
	})
})
