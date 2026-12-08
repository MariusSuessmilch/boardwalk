import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AssetSammler, assetZiel, istExtern } from '../../scripts/board-content/urls'

const QUELLE = resolve(__dirname, 'fixtures/quelle')
const MODUL = join(QUELLE, 'module/kurs')
const FOLIE = join(MODUL, 'tag01/05-checkin')
const orte = {
	modul: MODUL,
	praefix: '/board-content/primary/assets/',
	weitere: [{ ordner: join(QUELLE, 'design/logos'), ziel: 'logos' }],
}

describe('istExtern', () => {
	it('erkennt Fragmente, Schemata und Host-Adressen', () => {
		for (const url of [
			'#arrow',
			'https://x.de',
			'http://x',
			'data:image/png;base64,AA',
			'mailto:a@b',
			'//cdn.x/y',
			'',
		])
			expect(istExtern(url)).toBe(true)
		for (const url of ['../../bilder/a.png', 'a.png', './a.png', '/abs.png'])
			expect(istExtern(url)).toBe(false)
	})
})

describe('assetZiel', () => {
	it('legt Bilder des Moduls unter ihrem Modulpfad ab, Dateien weiterer Ordner unter deren Ziel', () => {
		expect(assetZiel(join(MODUL, 'bilder/n8n/node.png'), orte)).toBe('bilder/n8n/node.png')
		expect(assetZiel(join(QUELLE, 'design/logos/n8n_logo.svg'), orte)).toBe('logos/n8n_logo.svg')
		expect(assetZiel(join(FOLIE, 'beispiel-prompt.txt'), orte)).toBe(
			'tag01/05-checkin/beispiel-prompt.txt',
		)
	})

	it('lehnt Dateien außerhalb von Modul und weiteren Ordnern ab, ohne weitere Ordner auch deren Dateien', () => {
		expect(() => assetZiel(join(QUELLE, 'design/fonts/a.otf'), orte)).toThrow(
			/liegt nicht im Modul und nicht unter/,
		)
		const ohne = { modul: MODUL, praefix: orte.praefix }
		expect(() => assetZiel(join(QUELLE, 'design/logos/n8n_logo.svg'), ohne)).toThrow(
			/liegt nicht im Modul$/,
		)
	})
})

describe('AssetSammler', () => {
	it('schreibt relative Adressen um und merkt sich die Dateien', () => {
		const assets = new AssetSammler(orte)
		expect(assets.url('../../bilder/n8n/node.png', FOLIE)).toBe(
			'/board-content/primary/assets/bilder/n8n/node.png',
		)
		expect(assets.url('../../../../design/logos/n8n_logo.svg', FOLIE)).toBe(
			'/board-content/primary/assets/logos/n8n_logo.svg',
		)
		expect([...assets.dateien.values()]).toEqual(['bilder/n8n/node.png', 'logos/n8n_logo.svg'])
	})

	it('dekodiert Prozent-Kodierung beim Lesen und kodiert für das Board', () => {
		const assets = new AssetSammler(orte)
		expect(assets.url('../../bilder/mit%20leer/bild%201.png', FOLIE)).toBe(
			'/board-content/primary/assets/bilder/mit%20leer/bild%201.png',
		)
		expect(assets.dateien.get(join(MODUL, 'bilder/mit leer/bild 1.png'))).toBe(
			'bilder/mit leer/bild 1.png',
		)
	})

	it('behält Abfrage und Fragment', () => {
		const assets = new AssetSammler(orte)
		expect(assets.url('../../bilder/n8n/node.png?v=2#x', FOLIE)).toBe(
			'/board-content/primary/assets/bilder/n8n/node.png?v=2#x',
		)
	})

	it('lässt externe Adressen und #id unverändert und sammelt nichts', () => {
		const assets = new AssetSammler(orte)
		expect(assets.url('https://n8n.io/pricing/', FOLIE)).toBe('https://n8n.io/pricing/')
		expect(assets.url('#arrow', FOLIE)).toBe('#arrow')
		expect(assets.dateien.size).toBe(0)
	})

	it('meldet fehlende Dateien und Wurzel-Adressen', () => {
		const assets = new AssetSammler(orte)
		expect(() => assets.url('../../bilder/gibt-es-nicht.png', FOLIE)).toThrow(/Datei fehlt/)
		expect(() => assets.url('/etc/passwd', FOLIE)).toThrow(/Wurzel/)
	})
})
