import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { docEintraege } from '../../scripts/board-content/docs'
import { ladeFolie } from '../../scripts/board-content/fragment'
import { baueKopiertexte, leseKopf } from '../../scripts/board-content/marken'

const BASIS = '/board-content/kurs/'

describe('docEintraege (Manifest-Einträge der Kopiertexte und Dateien)', () => {
	const MATERIAL = resolve(__dirname, 'fixtures/quelle/module/kurs/tag01/07-material/folie.html')
	const ORDNER = dirname(MATERIAL)

	it('Dateien unverändert unter docs/<slug>-<n><endung>, Kopiertexte als Text, n nach der Reihenfolge des Kopfs', () => {
		const kopf = leseKopf(ladeFolie(MATERIAL).doc, MATERIAL)
		const { docs, texte, kopien } = docEintraege(
			baueKopiertexte(kopf, [], MATERIAL),
			'tag01-07-material',
			BASIS,
		)
		expect(docs).toEqual([
			{
				titel: 'Kundenliste (Übung)',
				url: `${BASIS}docs/tag01-07-material-1.csv`,
				herkunft: 'quelle',
				art: 'datei',
				dateiname: 'kunden.csv',
				bytes: 28,
			},
			{
				titel: 'Prompt',
				url: `${BASIS}docs/tag01-07-material-2.txt`,
				herkunft: 'quelle',
				format: 'text',
			},
			{
				titel: 'Bericht 2026.PDF',
				url: `${BASIS}docs/tag01-07-material-3.pdf`,
				herkunft: 'quelle',
				art: 'datei',
				dateiname: 'Bericht 2026.PDF',
				bytes: 20,
			},
		])
		expect(texte).toEqual([
			{ datei: 'docs/tag01-07-material-2.txt', text: 'Fasse die Liste zusammen.' },
		])
		expect(kopien).toEqual([
			{ datei: 'docs/tag01-07-material-1.csv', quelle: join(ORDNER, 'kunden.csv') },
			{ datei: 'docs/tag01-07-material-3.pdf', quelle: join(ORDNER, 'daten', 'Bericht 2026.PDF') },
		])
		// Größe im Manifest = Größe der Datei, die Byte für Byte kopiert wird
		expect(readFileSync(kopien[0].quelle)).toEqual(
			Buffer.from('\ufeffName;Ort\r\nMüller;Köln\r\n', 'utf8'),
		)
	})

	it('Kopiertexte ohne Dateien bleiben wie bisher (kein art, Anker nur bei Code-Elementen)', () => {
		const { docs, kopien } = docEintraege(
			[
				{ titel: 'A', text: 'a' },
				{ titel: 'B', text: 'b', anker: 2 },
			],
			'tag01-05-checkin',
			BASIS,
		)
		expect(kopien).toEqual([])
		expect(docs).toEqual([
			{
				titel: 'A',
				url: `${BASIS}docs/tag01-05-checkin-1.txt`,
				herkunft: 'quelle',
				format: 'text',
			},
			{
				titel: 'B',
				url: `${BASIS}docs/tag01-05-checkin-2.txt`,
				herkunft: 'quelle',
				format: 'text',
				anker: 2,
			},
		])
	})
})
