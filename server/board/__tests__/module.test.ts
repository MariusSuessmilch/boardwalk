import { describe, expect, it } from 'vitest'
import {
	istKursBoardRaum,
	istReservierterRaum,
	istVorlageRaum,
	modulNamenFehler,
	RAUM_UNTERORDNER,
	VORLAGE_RAUM,
} from '../module.js'
import { courses } from '../courses.js'

describe('Reservierte Räume (Vorlage, Kurs-Boards)', () => {
	it('Vorlage heißt `vorlage`, Kurs-Boards beginnen mit `k-`', () => {
		expect(VORLAGE_RAUM).toBe('vorlage')
		expect(istVorlageRaum('vorlage')).toBe(true)
		expect(istVorlageRaum('vorlagen')).toBe(false)
		expect(istKursBoardRaum('k-2026-11-19-trail-3f9a1c')).toBe(true)
		for (const raum of ['k1', 'k2', '001', '000', 'kurs-1', 'vorlage']) {
			expect(istKursBoardRaum(raum), raum).toBe(false)
		}
	})

	it('reserviert sind `vorlage` und `k-…`, ohne Rücksicht auf Groß- und Kleinschreibung (macOS-Dateisystem)', () => {
		for (const raum of [
			'vorlage',
			'Vorlage',
			'VORLAGE',
			'k-',
			'k-abc',
			'K-2026-11-19-trail-3f9a1c',
		]) {
			expect(istReservierterRaum(raum), raum).toBe(true)
		}
		for (const raum of ['000', '001', 'k1', 'k2', '2026-04-20', 'kurs', 'vorlage2', 'xk-1']) {
			expect(istReservierterRaum(raum), raum).toBe(false)
		}
	})
})

describe('Kursmodule', () => {
	it('Boardliste mit Namen in der Reihenfolge des Kursindex', () => {
		expect(courses().boardList()).toEqual([
			{ modul: 'intro', name: 'Intro', manifestUrl: '/board-content/intro/manifest.json' },
			{ modul: 'primary', name: 'Primary', manifestUrl: '/board-content/primary/manifest.json' },
			{ modul: 'second', name: 'Second', manifestUrl: '/board-content/second/manifest.json' },
			{ modul: 'trail', name: 'Trail', manifestUrl: '/board-content/trail/manifest.json' },
			{ modul: 'lab', name: 'Lab', manifestUrl: '/board-content/lab/manifest.json' },
			{ modul: 'demo', name: 'Boardwalk demo', manifestUrl: '/board-content/demo/manifest.json' },
		])
	})

	it('die echte Liste kollidiert mit keinem Unterordner des Raums', () => {
		expect(modulNamenFehler(courses().courses.map((c) => c.id))).toEqual([])
	})

	it('meldet Namen von Raum-Unterordnern, ungültige Ordnernamen und doppelte', () => {
		for (const ordner of RAUM_UNTERORDNER) {
			expect(modulNamenFehler(['primary', ordner])).toEqual([
				`„${ordner}“ ist schon ein Unterordner jedes Raums`,
			])
		}
		expect(modulNamenFehler(['../x', 'A', 'a b', '-a', 'a-', ''])).toHaveLength(6)
		expect(modulNamenFehler(['primary', 'primary'])).toEqual([
			'„primary“ steht doppelt in der Liste',
		])
	})
})
