/**
 * folie.html → Shadow-DOM-Fragment `<style>…</style><div class="folie">…</div>`.
 *
 * Die Stylesheets des Kopfes (verlinkt und eingebettet) werden in Dokumentreihenfolge zusammengeführt und
 * umgebaut (css.ts). Im Körper werden src, href und xlink:href sowie url() in style-Attributen und
 * <style>-Elementen auf die Assets umgeschrieben. <title> und <meta> fallen mit dem Kopf weg.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { baueStylesheet, transformiereCss, transformiereDeklarationen } from './css'
import { folienMass, type Mass } from './marken'
import { istExtern, type AssetSammler } from './urls'

const URL_ATTRIBUTE = new Set(['src', 'href', 'xlink:href'])

/** Was das Fragment von den Assets braucht: das Umschreiben der Adressen. */
type Adressen = Pick<AssetSammler, 'url'>

export interface Folie {
	pfad: string
	doc: Document
	mass: Mass
}

export function ladeFolie(pfad: string): Folie {
	const doc = new JSDOM(readFileSync(pfad, 'utf8')).window.document
	return { pfad, doc, mass: folienMass(doc, pfad) }
}

function stylesDesKopfes(folie: Folie, assets: Adressen): string[] {
	const ordner = dirname(folie.pfad)
	const teile: string[] = []
	for (const el of Array.from(folie.doc.head.querySelectorAll('link, style'))) {
		if (el.localName === 'style') {
			teile.push(transformiereCss(el.textContent ?? '', (u) => assets.url(u, ordner)))
			continue
		}
		if (!/(^|\s)stylesheet(\s|$)/i.test(el.getAttribute('rel') ?? '')) continue
		const href = el.getAttribute('href') ?? ''
		if (istExtern(href)) throw new Error(`Externes Stylesheet „${href}“ in ${folie.pfad}`)
		const datei = resolve(ordner, decodeURIComponent(href.split(/[?#]/)[0]))
		const basis = dirname(datei)
		teile.push(transformiereCss(readFileSync(datei, 'utf8'), (u) => assets.url(u, basis)))
	}
	return teile
}

function schreibeKoerperUm(folie: Folie, assets: Adressen): void {
	const ordner = dirname(folie.pfad)
	const url = (u: string) => assets.url(u, ordner)
	for (const el of Array.from(folie.doc.body.querySelectorAll('*'))) {
		if (el.localName === 'link') {
			throw new Error(`<link> im Körper wird nicht unterstützt (${folie.pfad})`)
		}
		if (el.localName === 'style') el.textContent = transformiereCss(el.textContent ?? '', url)
		for (const attr of Array.from(el.attributes)) {
			if (URL_ATTRIBUTE.has(attr.name)) attr.value = url(attr.value)
			else if (attr.name === 'style') attr.value = transformiereDeklarationen(attr.value, url)
		}
	}
}

/**
 * Das Fragment einer Folie. Referenzierte Dateien landen im AssetSammler. Zwischen </style> und <div> und nach
 * </div> steht kein Leerraum: Ein Textknoten direkt im Shadow Root erbt white-space vom Host und könnte die
 * Folie verschieben.
 */
export function baueFragment(folie: Folie, assets: Adressen): string {
	const { doc } = folie
	const teile = stylesDesKopfes(folie, assets)
	schreibeKoerperUm(folie, assets)
	const body = doc.body
	const div = doc.createElement('div')
	div.setAttribute('class', ['folie', body.getAttribute('class')].filter(Boolean).join(' '))
	for (const attr of Array.from(body.attributes)) {
		if (attr.name !== 'class') div.setAttribute(attr.name, attr.value)
	}
	const lang = doc.documentElement.getAttribute('lang')
	if (lang && !div.hasAttribute('lang')) div.setAttribute('lang', lang)
	while (body.firstChild) div.appendChild(body.firstChild)
	return `<style>\n${baueStylesheet(teile, folie.mass)}\n</style>${div.outerHTML}`
}
