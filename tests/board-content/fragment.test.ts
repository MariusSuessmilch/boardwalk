import { join, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { baueFragment, ladeFolie } from '../../scripts/board-content/fragment'
import { leseKopf, setzeAnker } from '../../scripts/board-content/marken'
import { AssetSammler } from '../../scripts/board-content/urls'

const QUELLE = resolve(__dirname, 'fixtures/quelle')
const MODUL = join(QUELLE, 'module/kurs')
const PRAEFIX = '/board-content/primary/assets/'
const ORTE = {
	modul: MODUL,
	praefix: PRAEFIX,
	weitere: [{ ordner: join(QUELLE, 'design/logos'), ziel: 'logos' }],
}

function fragment(folie: string) {
	const assets = new AssetSammler(ORTE)
	const html = baueFragment(ladeFolie(join(MODUL, folie, 'folie.html')), assets)
	const doc = new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document
	return { html, assets, doc, css: doc.querySelector('style')!.textContent! }
}

describe('baueFragment', () => {
	it('besteht aus <style> und <div class="folie">, ohne Kopf, title und meta', () => {
		const { html, doc } = fragment('tag01/05-checkin')
		expect(html.startsWith('<style>')).toBe(true)
		expect(Array.from(doc.body.children).map((el) => el.localName)).toEqual(['style', 'div'])
		expect(doc.body.lastElementChild!.getAttribute('class')).toBe('folie')
		expect(html).not.toMatch(/<(title|meta|link|head|body)\b/)
		expect(html).toMatch(/<\/style><div class="folie"/)
		expect(html.endsWith('</div>')).toBe(true)
	})

	it('führt Basis-CSS und Folien-CSS in Dokumentreihenfolge zusammen und baut sie um', () => {
		const { css } = fragment('tag01/05-checkin')
		expect(css).not.toContain('@font-face')
		expect(css).toContain(':host { --module-accent: #cc8a7a; }')
		expect(css).toContain(".folie { font-family: 'DIN', sans-serif;")
		expect(css).toContain('.body { color: red; }')
		expect(css.indexOf('.module-stripe')).toBeLessThan(css.indexOf('display: flex'))
		expect(css.trimEnd().endsWith('.folie { width: 1200px; height: 900px; }')).toBe(true)
	})

	it('löst url() im Basis-CSS relativ zum Stylesheet auf, in der Folie relativ zur Folie', () => {
		const { css } = fragment('tag01/05-checkin')
		expect(css).toContain(`url('${PRAEFIX}bilder/n8n/node.png')`)
		expect(css).toContain(`url("${PRAEFIX}bilder/mit%20leer/bild%201.png")`)
	})

	it('schreibt src, href und style-Adressen im Körper um, #id-Verweise und externe Links bleiben', () => {
		const { doc } = fragment('tag01/05-checkin')
		const folie = doc.querySelector('.folie')!
		expect(folie.querySelector('img')!.getAttribute('src')).toBe(`${PRAEFIX}logos/n8n_logo.svg`)
		expect(folie.querySelector('image')!.getAttribute('href')).toBe(`${PRAEFIX}bilder/n8n/node.png`)
		expect(folie.querySelector('line')!.getAttribute('marker-end')).toBe('url(#arrow)')
		expect(folie.querySelector('use')!.getAttribute('href')).toBe('#arrow')
		expect(folie.querySelector('a')!.getAttribute('href')).toBe('https://huggingface.co/spaces')
		expect(folie.querySelector('p')!.getAttribute('style')).toBe(
			`background: url('${PRAEFIX}bilder/n8n/node.png')`,
		)
		expect(folie.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 10 10')
	})

	it('sammelt genau die referenzierten Dateien', () => {
		const { assets } = fragment('tag01/05-checkin')
		expect([...new Set(assets.dateien.values())].sort()).toEqual([
			'bilder/mit leer/bild 1.png',
			'bilder/n8n/node.png',
			'logos/n8n_logo.svg',
		])
	})

	it('übernimmt lang vom html-Element und Klassen vom body, Maß aus folie-mass', () => {
		const { doc, css } = fragment('tag02/01-titel')
		const folie = doc.querySelector('div')!
		expect(folie.getAttribute('class')).toBe('folie breit')
		expect(folie.getAttribute('lang')).toBe('de')
		expect(css).toContain('.folie { width: 7700px; height: 1950px; }')
	})

	it('nimmt ohne folie-mass 1200x900', () => {
		const { css } = fragment('cowork/01-intro')
		expect(css).toContain('.folie { width: 1200px; height: 900px; }')
	})
})

describe('Anker für das Kopier-Symbol im Fragment', () => {
	it('data-kopiertext am Code-Element nach den Dateien des Kopfs; sonst ist das Fragment Zeichen für Zeichen gleich', () => {
		const pfad = join(MODUL, 'tag01/05-checkin', 'folie.html')
		const neu = () => new AssetSammler(ORTE)
		const ohne = baueFragment(ladeFolie(pfad), neu())
		const folie = ladeFolie(pfad)
		const kopf = leseKopf(folie.doc, pfad)
		expect(setzeAnker(folie.doc, kopf.kopiertexte.length, pfad)).toBe(1)
		const mit = baueFragment(folie, neu())
		expect(mit).toContain('<div data-miro="code" data-miro-titel="Ausdruck" data-kopiertext="3">')
		expect(mit.replace(' data-kopiertext="3"', '')).toBe(ohne)
	})
})
