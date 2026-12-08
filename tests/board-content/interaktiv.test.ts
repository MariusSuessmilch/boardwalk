import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { baueFragment, ladeFolie } from '../../scripts/board-content/fragment'
import {
	kopiereDateien,
	leseSpieldatei,
	pruefeSpieldatei,
	setzeInteraktiv,
} from '../../scripts/board-content/interaktiv'

const tmp: string[] = []
afterEach(() => {
	for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Folienordner mit folie.html (Körper `koerper`) und weiteren Dateien; gibt den Pfad der folie.html zurück. */
function folie(koerper: string, dateien: Record<string, string> = {}): string {
	const dir = mkdtempSync(join(tmpdir(), 'interaktiv-'))
	tmp.push(dir)
	mkdirSync(join(dir, 'tag03', '20-zugabe'), { recursive: true })
	const pfad = join(dir, 'tag03', '20-zugabe', 'folie.html')
	writeFileSync(
		pfad,
		`<!DOCTYPE html><html lang="de"><head><title>Zugabe</title></head><body>${koerper}</body></html>`,
	)
	for (const [name, inhalt] of Object.entries(dateien))
		writeFileSync(join(dir, 'tag03', '20-zugabe', name), inhalt)
	writeFileSync(join(dir, 'tag03', 'aussen.html'), '<p>außen</p>')
	return pfad
}

const SPIEL =
	'<!DOCTYPE html><html><body><svg><path fill="url(#a)"/></svg><script>1</script></body></html>'
const bereich = (datei: string, extra = '') =>
	`<div class="feld" data-interaktiv="${datei}" ${extra}><svg></svg><button data-interaktiv-start>Spielen</button></div>`

describe('setzeInteraktiv', () => {
	it('nummeriert die Bereiche in Dokumentreihenfolge und findet ihre Dateien im Ordner der Folie', () => {
		const pfad = folie(
			`${bereich('spiel.html', 'data-interaktiv-titel="Bergab  im Nebel"')}${bereich('zwei.html')}`,
			{
				'spiel.html': SPIEL,
				'zwei.html': SPIEL,
			},
		)
		const { doc } = ladeFolie(pfad)
		const liste = setzeInteraktiv(doc, pfad, 'Zugabe')
		expect(liste.map((b) => [b.nr, b.titel, b.datei.split('/').pop()])).toEqual([
			[1, 'Bergab im Nebel', 'spiel.html'],
			[2, 'Zugabe', 'zwei.html'],
		])
		expect(
			[...doc.querySelectorAll('[data-interaktiv]')].map((e) => e.getAttribute('data-interaktiv')),
		).toEqual(['1', '2'])
	})

	it('das Fragment trägt die Nummer und den Knopf, das Standbild bleibt Folieninhalt', () => {
		const pfad = folie(bereich('spiel.html'), { 'spiel.html': SPIEL })
		const geladen = ladeFolie(pfad)
		setzeInteraktiv(geladen.doc, pfad, 'Zugabe')
		const fragment = baueFragment(geladen, { url: (u: string) => u })
		expect(fragment).toContain('data-interaktiv="1"')
		expect(fragment).toContain('data-interaktiv-start')
		expect(fragment).not.toContain('spiel.html')
	})

	it('Folie ohne Bereich: leere Liste', () => {
		const pfad = folie('<p>Nichts</p>')
		expect(setzeInteraktiv(ladeFolie(pfad).doc, pfad, 'x')).toEqual([])
	})

	it.each([
		['fehlende Datei', bereich('fehlt.html'), {}, /gibt es nicht/],
		[
			'Datei außerhalb des Ordners',
			bereich('../aussen.html'),
			{},
			/aus dem Ordner der Folie hinaus/,
		],
		['keine HTML-Datei', bereich('spiel.js'), { 'spiel.js': '1' }, /keine \.html-Datei/],
		['ohne Datei', bereich(''), {}, /ohne Datei/],
		[
			'ohne Startknopf',
			'<div data-interaktiv="spiel.html"><button>Spielen</button></div>',
			{ 'spiel.html': SPIEL },
			/fehlt der Knopf/,
		],
	])('Fehler: %s', (_, koerper, dateien, meldung) => {
		const pfad = folie(koerper, dateien as Record<string, string>)
		expect(() => setzeInteraktiv(ladeFolie(pfad).doc, pfad, 'x')).toThrow(meldung)
	})
})

describe('setzeInteraktiv: weitere Dateien und Esc', () => {
	/** Quelle mit Folie (wie folie()) und build/doom/ mit den genannten Dateien. */
	function quelle(koerper: string, build: Record<string, string>) {
		const pfad = folie(koerper, { 'spiel.html': SPIEL })
		const wurzel = join(pfad, '..', '..', '..')
		mkdirSync(join(wurzel, 'build', 'doom'), { recursive: true })
		for (const [name, inhalt] of Object.entries(build))
			writeFileSync(join(wurzel, 'build', 'doom', name), inhalt)
		return { pfad, wurzel }
	}
	const DATEIEN = 'data-interaktiv-dateien="build/doom/doom.js build/doom/doom.wasm"'

	it('liest Dateien unter build/ der Quelle und Esc fürs Spiel; beides steht danach nicht im Fragment', () => {
		const { pfad, wurzel } = quelle(
			bereich('spiel.html', `${DATEIEN} data-interaktiv-esc="spiel"`),
			{
				'doom.js': 'js',
			},
		)
		const geladen = ladeFolie(pfad)
		const [b] = setzeInteraktiv(geladen.doc, pfad, 'Zugabe', wurzel)
		expect(b.escImSpiel).toBe(true)
		expect(b.dateien.map((d) => [d.name, d.pfad])).toEqual([
			['doom.js', join(wurzel, 'build', 'doom', 'doom.js')],
			['doom.wasm', join(wurzel, 'build', 'doom', 'doom.wasm')],
		])
		const fragment = baueFragment(geladen, { url: (u: string) => u })
		expect(fragment).not.toMatch(/data-interaktiv-dateien|data-interaktiv-esc|build\/doom/)
	})

	it('ohne Angaben: keine Dateien, Esc beendet wie bisher', () => {
		const { pfad, wurzel } = quelle(bereich('spiel.html'), {})
		const [b] = setzeInteraktiv(ladeFolie(pfad).doc, pfad, 'Zugabe', wurzel)
		expect([b.dateien, b.escImSpiel]).toEqual([[], false])
	})

	it.each([
		['außerhalb von build/', 'data-interaktiv-dateien="module/x.js"', /nicht unter build\//],
		['aus der Quelle hinaus', 'data-interaktiv-dateien="build/../../x.js"', /nicht unter build\//],
		['doppelter Name', 'data-interaktiv-dateien="build/a/x.js build/b/x.js"', /doppelt/],
		['Esc mit anderem Wert', 'data-interaktiv-esc="board"', /kennt nur "spiel"/],
	])('Fehler: %s', (_, extra, meldung) => {
		const { pfad, wurzel } = quelle(bereich('spiel.html', extra), {})
		expect(() => setzeInteraktiv(ladeFolie(pfad).doc, pfad, 'x', wurzel)).toThrow(meldung)
	})

	it('Fehler: weitere Dateien ohne Quelle (lokale Zusatzfolie)', () => {
		const { pfad } = quelle(bereich('spiel.html', DATEIEN), {})
		expect(() => setzeInteraktiv(ladeFolie(pfad).doc, pfad, 'x')).toThrow(
			/nur bei Folien der Quelle/,
		)
	})

	it('kopiereDateien legt vorhandene Dateien ab und trägt die Größe ein; eine fehlende meldet es nur', () => {
		const { pfad, wurzel } = quelle(bereich('spiel.html', DATEIEN), { 'doom.js': 'abcde' })
		const [b] = setzeInteraktiv(ladeFolie(pfad).doc, pfad, 'x', wurzel)
		const ziel = join(wurzel, 'aus')
		const meldungen = kopiereDateien(b, ziel)
		expect(readFileSync(join(ziel, 'doom.js'), 'utf8')).toBe('abcde')
		expect(existsSync(join(ziel, 'doom.wasm'))).toBe(false)
		expect(b.dateien.map((d) => d.bytes)).toEqual([5, undefined])
		expect(meldungen).toHaveLength(1)
		expect(meldungen[0]).toMatch(/doom\.wasm fehlt, die Folie zeigt statt des Spiels ihren Hinweis/)
	})
})

describe('pruefeSpieldatei', () => {
	it('erlaubt eine eigenständige Seite: Skript und Stil im Dokument, #-Verweise, data:-Adressen', () => {
		expect(() =>
			pruefeSpieldatei(
				'<!DOCTYPE html><html><head><style>body{background:url(data:image/png;base64,AAAA)}</style></head>' +
					'<body><svg><use href="#a"/><path mask="url(#m)"/></svg><img src="data:image/gif;base64,R0lG">' +
					'<a href="#oben">oben</a><script>fetch("/x")</script></body></html>',
				'spiel.html',
			),
		).not.toThrow()
	})

	it.each([
		['Skript von außen', '<script src="spiel.js"></script>'],
		['Stylesheet', '<link rel="stylesheet" href="a.css">'],
		['Bild aus dem Netz', '<img src="https://example.org/a.png">'],
		['Bild neben der Datei', '<img src="bild.png">'],
		['Hintergrund aus dem Netz', '<div style="background: url(https://example.org/a.png)"></div>'],
		['Schrift aus dem Netz', "<style>@font-face{src:url('https://example.org/a.woff2')}</style>"],
		['@import', '<style>@import "https://example.org/a.css";</style>'],
		['Link ins Netz', '<a href="https://example.org/">weg</a>'],
		['Rahmen', '<iframe srcdoc="x"></iframe>'],
		['Basis-Adresse', '<base href="https://example.org/">'],
		['Weiterleitung', '<meta http-equiv="refresh" content="0; url=https://example.org/">'],
	])('lehnt ab: %s', (_, html) => {
		expect(() =>
			pruefeSpieldatei(`<!DOCTYPE html><html><body>${html}</body></html>`, 'spiel.html'),
		).toThrow(/spiel\.html: bindet etwas ein/)
	})

	it('leseSpieldatei gibt den geprüften Inhalt zurück', () => {
		const pfad = folie('', { 'spiel.html': SPIEL })
		expect(leseSpieldatei(pfad.replace('folie.html', 'spiel.html'))).toBe(SPIEL)
	})
})
