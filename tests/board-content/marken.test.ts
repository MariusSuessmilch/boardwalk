import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import {
	baueKopiertexte,
	baueLinks,
	DATEI_MAX_BYTES,
	einZeile,
	folienMass,
	leseKopf,
	ohneDoppelteLinks,
	pruefeMarken,
	setzeAnker,
	type RoheMarke,
} from '../../scripts/board-content/marken'
import { ladeFolie } from '../../scripts/board-content/fragment'

const FOLIE = resolve(__dirname, 'fixtures/quelle/module/kurs/tag01/05-checkin/folie.html')
/** Folie mit zwei Dateien zum Herunterladen (kursboard-datei) und einem Kopiertext dazwischen. */
const MATERIAL = resolve(__dirname, 'fixtures/quelle/module/kurs/tag01/07-material/folie.html')
const dok = (kopf: string) =>
	new JSDOM(`<!DOCTYPE html><html><head>${kopf}</head><body></body></html>`).window.document

const link = (teil: Partial<RoheMarke> = {}): RoheMarke => ({
	art: 'link',
	text: '  huggingface.co/\n  spaces ',
	href: ' https://huggingface.co/spaces ',
	titel: null,
	lage: null,
	box: [100.4, 200.6, 300, 20],
	...teil,
})

describe('einZeile', () => {
	it('zieht Leerraum zusammen und liefert null für leeren Text', () => {
		expect(einZeile('  a \n\t b\u00a0c ')).toBe('a b c')
		expect(einZeile('   ')).toBeNull()
		expect(einZeile(null)).toBeNull()
	})
})

describe('folienMass', () => {
	it('liest das Maß und fällt ohne Angabe auf 1200x900 zurück', () => {
		expect(folienMass(dok('<meta name="folie-mass" content="7700x1950">'), 'x')).toEqual({
			breite: 7700,
			hoehe: 1950,
		})
		expect(folienMass(dok(''), 'x')).toEqual({ breite: 1200, hoehe: 900 })
	})

	it('lehnt ungültige Maße ab', () => {
		expect(() => folienMass(dok('<meta name="folie-mass" content="0x900">'), 'x')).toThrow(
			/kein Maß/,
		)
		expect(() => folienMass(dok('<meta name="folie-mass" content="breit">'), 'x')).toThrow(
			/kein Maß/,
		)
	})
})

describe('leseKopf', () => {
	it('liest Titel, Quellen und Kopiertexte der Fixture-Folie', () => {
		const { doc } = ladeFolie(FOLIE)
		const kopf = leseKopf(doc, FOLIE)
		expect(kopf.titel).toBe('Check-In zum Modul')
		expect(kopf.quellen).toEqual([
			{ url: 'https://docs.n8n.io/a/', label: 'n8n Docs ·   A', lage: null },
			{ url: 'https://example.com/b', label: null, lage: 'unter' },
		])
		expect(kopf.kopiertexte.map((k) => [k.datei, k.titel, k.lage])).toEqual([
			['beispiel-prompt.txt', 'Prompt: Beispiel', null],
			['ohne-titel.txt', null, null],
		])
		expect(kopf.kopiertexte[0].text).toBe('\ufeffZeile 1\n  Zeile 2\n\n')
	})

	it('lehnt ungültige Lagen, leere Quellen und Dateien außerhalb des Ordners ab', () => {
		expect(() =>
			leseKopf(dok('<meta name="miro-quelle" content="https://a" data-lage="oben">'), FOLIE),
		).toThrow(/data-lage „oben“/)
		expect(() => leseKopf(dok('<meta name="miro-quelle" content=" ">'), FOLIE)).toThrow(
			/ohne Adresse/,
		)
		expect(() => leseKopf(dok('<meta name="miro-kopiertext" content="../x.txt">'), FOLIE)).toThrow(
			/hinaus/,
		)
		expect(() => leseKopf(dok('<meta name="miro-kopiertext" content="fehlt.txt">'), FOLIE)).toThrow(
			/gibt es nicht/,
		)
	})
})

describe('pruefeMarken', () => {
	it('rundet die Box und kürzt den Text eines Links', () => {
		const [marke] = pruefeMarken([link()], FOLIE)
		expect(marke.box).toEqual([100, 201, 300, 20])
		expect(marke.text).toBe('huggingface.co/\n  spaces')
	})

	it('lehnt Links ohne href, Code ohne Text und unbekannte Arten ab', () => {
		expect(() => pruefeMarken([link({ href: ' ' })], FOLIE)).toThrow(/ohne href/)
		expect(() => pruefeMarken([link({ art: 'code', text: ' \n' })], FOLIE)).toThrow(/ohne Text/)
		expect(() => pruefeMarken([link({ art: 'bild' })], FOLIE)).toThrow(/data-miro „bild“/)
		expect(() => pruefeMarken([link({ lage: 'oben' })], FOLIE)).toThrow(/data-miro-lage/)
	})
})

describe('baueLinks', () => {
	const kopf = leseKopf(ladeFolie(FOLIE).doc, FOLIE)

	it('nimmt erst die Quellen, dann die Anker; Label einzeilig, sonst die Adresse', () => {
		const marken = pruefeMarken([link()], FOLIE)
		expect(baueLinks(kopf, marken, 8 / 3, FOLIE)).toEqual([
			{ url: 'https://docs.n8n.io/a/', label: 'n8n Docs · A', lage: 'fuss', herkunft: 'quelle' },
			{
				url: 'https://example.com/b',
				label: 'https://example.com/b',
				lage: 'unter',
				herkunft: 'quelle',
			},
			{
				url: 'https://huggingface.co/spaces',
				label: 'huggingface.co/ spaces',
				lage: 'fuss',
				herkunft: 'quelle',
			},
		])
	})

	it('gibt nur einem Link mit Lage „auf“ eine Box, frame-lokal in Board-Einheiten', () => {
		const marken = pruefeMarken([link({ lage: 'auf', box: [30, 60, 300, 15] })], FOLIE)
		const [, , anker] = baueLinks(kopf, marken, 8 / 3, FOLIE)
		expect(anker).toEqual({
			url: 'https://huggingface.co/spaces',
			label: 'huggingface.co/ spaces',
			lage: 'auf',
			box: { x: 80, y: 160, w: 800, h: 40 },
			herkunft: 'quelle',
		})
	})

	it('zählt eine URL nur einmal: die Quelle aus dem Kopf gewinnt vor dem gleichen Anker', () => {
		const huggingface = {
			url: 'https://huggingface.co/spaces',
			label: 'Hugging Face · Spaces',
			lage: null,
		}
		const mitQuelle = { ...kopf, quellen: [huggingface] }
		const marken = pruefeMarken([link(), link({ text: 'nochmal' })], FOLIE)
		expect(baueLinks(mitQuelle, marken, 1, FOLIE)).toEqual([
			{
				url: 'https://huggingface.co/spaces',
				label: 'Hugging Face · Spaces',
				lage: 'fuss',
				herkunft: 'quelle',
			},
		])
	})

	it('ohneDoppelteLinks behält die Reihenfolge und den ersten je URL', () => {
		expect(
			ohneDoppelteLinks([
				{ url: 'a', n: 1 },
				{ url: 'b', n: 2 },
				{ url: 'a', n: 3 },
			]),
		).toEqual([
			{ url: 'a', n: 1 },
			{ url: 'b', n: 2 },
		])
	})

	it('lehnt eine Quelle mit Lage „auf“ ab', () => {
		const auf = { ...kopf, quellen: [{ url: 'https://a', label: null, lage: 'auf' as const }] }
		expect(() => baueLinks(auf, [], 1, FOLIE)).toThrow(/„auf“/)
	})
})

describe('baueKopiertexte', () => {
	const kopf = leseKopf(ladeFolie(FOLIE).doc, FOLIE)

	it('nimmt erst die Dateien, dann die Code-Elemente, mit Überschrift und bereinigtem Text', () => {
		const marken = pruefeMarken(
			[
				link({ art: 'code', text: '{{ $json.x }}\u00a0\u00a0\n', titel: 'Ausdruck', href: null }),
				link({
					art: 'code',
					text: 'Ein langer Code-Text, der weit über vierzig Zeichen hinausgeht',
					href: null,
				}),
			],
			FOLIE,
		)
		expect(baueKopiertexte(kopf, marken, FOLIE)).toEqual([
			{ titel: 'Prompt: Beispiel', text: 'Zeile 1\n  Zeile 2' },
			{ titel: 'ohne-titel', text: 'Nur Datei' },
			{ titel: 'Ausdruck', text: '{{ $json.x }}', anker: 3 },
			{
				titel: 'Ein langer Code-Text, der weit über vier',
				text: 'Ein langer Code-Text, der weit über vierzig Zeichen hinausgeht',
				anker: 4,
			},
		])
	})

	it('lehnt leere Dateien und Kopiertexte im Fuß ab', () => {
		const leer = {
			...kopf,
			kopiertexte: [{ datei: 'a.txt', titel: null, lage: null, text: '\ufeff \n' }],
		}
		expect(() => baueKopiertexte(leer, [], FOLIE)).toThrow(/leer/)
		const fuss = { ...kopf, kopiertexte: [{ ...kopf.kopiertexte[0], lage: 'fuss' as const }] }
		expect(() => baueKopiertexte(fuss, [], FOLIE)).toThrow(/„fuss“/)
	})
})

describe('setzeAnker (Kopier-Symbol auf der Folie)', () => {
	const koerper = (html: string) =>
		new JSDOM(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`).window.document

	it('nummeriert die Code-Elemente in Dokumentreihenfolge nach den Dateien, wie baueKopiertexte', () => {
		const doc = koerper(
			'<pre data-miro="code">a</pre><a href="https://x" data-miro="link">x</a>' +
				'<div><code data-miro="code" data-miro-titel="B">b</code></div>',
		)
		expect(setzeAnker(doc, 2, FOLIE)).toBe(2)
		expect([...doc.querySelectorAll('[data-kopiertext]')].map((e) => e.textContent)).toEqual([
			'a',
			'b',
		])
		expect(
			[...doc.querySelectorAll('[data-kopiertext]')].map((e) => e.getAttribute('data-kopiertext')),
		).toEqual(['3', '4'])
		expect(doc.querySelector('a')!.hasAttribute('data-kopiertext')).toBe(false)

		const kopf = leseKopf(ladeFolie(FOLIE).doc, FOLIE)
		const marken = pruefeMarken(
			[
				link({ art: 'code', text: 'a', href: null }),
				link({ art: 'code', text: 'b', titel: 'B', href: null }),
			],
			FOLIE,
		)
		expect(kopf.kopiertexte).toHaveLength(2)
		expect(baueKopiertexte(kopf, marken, FOLIE).map((k) => [k.text, k.anker])).toEqual([
			['Zeile 1\n  Zeile 2', undefined],
			['Nur Datei', undefined],
			['a', 3],
			['b', 4],
		])
	})

	it('lässt Folien ohne Code-Element unverändert und lehnt ein vorhandenes data-kopiertext ab', () => {
		const ohne = koerper('<p>Text</p>')
		const vorher = ohne.body.innerHTML
		expect(setzeAnker(ohne, 0, FOLIE)).toBe(0)
		expect(ohne.body.innerHTML).toBe(vorher)
		expect(() => setzeAnker(koerper('<p data-kopiertext="1">x</p>'), 0, FOLIE)).toThrow(
			/setzt der Board-Import selbst/,
		)
	})
})

describe('kursboard-datei (Datei zum Herunterladen)', () => {
	const ORDNER = dirname(MATERIAL)

	it('liest die Dateien in der Reihenfolge des Kopfs, zwischen den Kopiertexten, mit Pfad und Größe', () => {
		const kopf = leseKopf(ladeFolie(MATERIAL).doc, MATERIAL)
		expect(kopf.kopiertexte).toEqual([
			{
				art: 'datei',
				datei: 'kunden.csv',
				titel: 'Kundenliste  (Übung)',
				pfad: join(ORDNER, 'kunden.csv'),
				bytes: 28,
			},
			{
				datei: 'prompt.txt',
				titel: 'Prompt',
				lage: null,
				text: 'Fasse die Liste zusammen.\n',
			},
			{
				art: 'datei',
				datei: 'daten/Bericht 2026.PDF',
				titel: null,
				pfad: join(ORDNER, 'daten', 'Bericht 2026.PDF'),
				bytes: 20,
			},
		])
	})

	it('baueKopiertexte: Titel einzeilig, ohne data-titel der Dateiname; Code-Elemente zählen danach weiter', () => {
		const { doc } = ladeFolie(MATERIAL)
		const kopf = leseKopf(doc, MATERIAL)
		expect(setzeAnker(doc, kopf.kopiertexte.length, MATERIAL)).toBe(1)
		expect(doc.querySelector('pre')!.getAttribute('data-kopiertext')).toBe('4')
		const marken = pruefeMarken(
			[
				{
					art: 'code',
					text: '=SUMME(B2:B9)',
					href: null,
					titel: 'Formel',
					lage: null,
					box: [0, 0, 1, 1],
				},
			],
			MATERIAL,
		)
		expect(baueKopiertexte(kopf, marken, MATERIAL)).toEqual([
			{
				art: 'datei',
				titel: 'Kundenliste (Übung)',
				pfad: join(ORDNER, 'kunden.csv'),
				dateiname: 'kunden.csv',
				bytes: 28,
			},
			{ titel: 'Prompt', text: 'Fasse die Liste zusammen.' },
			{
				art: 'datei',
				titel: 'Bericht 2026.PDF',
				pfad: join(ORDNER, 'daten', 'Bericht 2026.PDF'),
				dateiname: 'Bericht 2026.PDF',
				bytes: 20,
			},
			{ titel: 'Formel', text: '=SUMME(B2:B9)', anker: 4 },
		])
	})

	it('lehnt fehlende Dateien, Pfade hinaus, fremde Endungen und leere Angaben ab', () => {
		const meta = (content: string) =>
			leseKopf(dok(`<meta name="kursboard-datei" content="${content}">`), MATERIAL)
		expect(() => meta('fehlt.csv')).toThrow(/kursboard-datei „fehlt\.csv“ .*gibt es nicht/)
		expect(() => meta('../05-checkin/beispiel-prompt.txt')).toThrow(
			/kursboard-datei „\.\.\/05-checkin\/beispiel-prompt\.txt“ .*hinaus/,
		)
		expect(() => meta('werkzeug.exe')).toThrow(
			/Endung „\.exe“ ist nicht erlaubt \(erlaubt: \.csv, \.txt, \.xlsx, \.pdf, \.json, \.md\)/,
		)
		expect(() => meta('daten')).toThrow(/Endung „\(keine\)“ ist nicht erlaubt/)
		expect(() => meta(' ')).toThrow(/kursboard-datei ohne Dateinamen/)
	})

	it('lehnt Dateien über 5 MB ab, genau 5 MB gehen', () => {
		const ordner = mkdtempSync(join(tmpdir(), 'kursboard-datei-'))
		try {
			const folie = join(ordner, 'folie.html')
			writeFileSync(folie, '<!DOCTYPE html><html><head></head><body></body></html>')
			mkdirSync(join(ordner, 'daten'))
			const gross = join(ordner, 'daten', 'gross.xlsx')
			writeFileSync(gross, '')
			truncateSync(gross, DATEI_MAX_BYTES)
			const kopf = (content: string) =>
				leseKopf(dok(`<meta name="kursboard-datei" content="${content}">`), folie)
			expect(kopf('daten/gross.xlsx').kopiertexte[0]).toMatchObject({ bytes: DATEI_MAX_BYTES })
			truncateSync(gross, DATEI_MAX_BYTES + 1)
			expect(() => kopf('daten/gross.xlsx')).toThrow(
				/kursboard-datei „daten\/gross\.xlsx“ .* ist zu groß: 5\.242\.881 Byte, erlaubt sind höchstens 5 MB \(5\.242\.880 Byte\)/,
			)
		} finally {
			rmSync(ordner, { recursive: true, force: true })
		}
	})
})
