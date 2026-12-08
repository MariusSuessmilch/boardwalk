import { describe, expect, it } from 'vitest'
import {
	assetUrl,
	darstellungsMassstab,
	dekodiert,
	halteSeitenverhaeltnis,
	mindestGroesse,
	schreibeReferenzenUm,
	webpZiel,
	zielAusUrl,
	zielGroesse,
} from '../../scripts/board-content/bilder'

const PR = '/board-content/primary/assets/'

describe('darstellungsMassstab', () => {
	const natur = { w: 2000, h: 1000 }
	it('contain: die knappere Achse, cover und fill: die stärker gestreckte, none: 1', () => {
		const box = { w: 500, h: 500 }
		expect(darstellungsMassstab(natur, { ...box, fit: 'contain' })).toBe(0.25)
		expect(darstellungsMassstab(natur, { ...box, fit: 'cover' })).toBe(0.5)
		expect(darstellungsMassstab(natur, { ...box, fit: 'fill' })).toBe(0.5)
		expect(darstellungsMassstab(natur, { ...box, fit: 'none' })).toBe(1)
		expect(darstellungsMassstab(natur, { w: 4000, h: 2000, fit: 'scale-down' })).toBe(1)
	})
})

describe('mindestGroesse und zielGroesse', () => {
	const natur = { w: 4612, h: 2072 }
	const dargestellt = [
		{ w: 1120, h: 503, fit: 'fill' },
		{ w: 300, h: 135, fit: 'fill' },
	]

	it('Mindestmaß: doppelte größte Darstellung, nie größer als das Original', () => {
		expect(mindestGroesse(natur, dargestellt)).toEqual({ w: 2240, h: 1007 })
		expect(mindestGroesse(natur, [{ w: 3000, h: 1348, fit: 'fill' }])).toEqual(natur)
	})

	it('Ziel: kleinste Halbierung des Originals, die das Mindestmaß erreicht', () => {
		// 2240 nötig → 4612 / 2 = 2306 reicht, 4612 / 4 = 1153 nicht
		expect(zielGroesse(natur, dargestellt)).toEqual({ w: 2306, h: 1036 })
		// 299 × 289 dargestellt → 598 nötig → 2000 / 2 = 1000 reicht, / 4 = 500 nicht
		expect(zielGroesse({ w: 2000, h: 1931 }, [{ w: 299, h: 289, fit: 'contain' }])).toEqual({
			w: 1000,
			h: 966,
		})
		// fast so groß dargestellt wie das Original: bleibt
		expect(zielGroesse({ w: 2400, h: 1800 }, [{ w: 1135, h: 851, fit: 'fill' }])).toEqual({
			w: 2400,
			h: 1800,
		})
	})

	it('ohne sichtbare Darstellung null', () => {
		expect(zielGroesse(natur, [])).toBeNull()
		expect(zielGroesse(natur, [{ w: 0, h: 0, fit: 'fill' }])).toBeNull()
		expect(mindestGroesse(natur, [])).toBeNull()
	})

	it('dekodierte Bytes: B × H × 4', () => {
		expect(dekodiert(natur)).toBe(4612 * 2072 * 4)
	})
})

describe('Adressen', () => {
	it('webpZiel, assetUrl und zielAusUrl', () => {
		expect(webpZiel('bilder/n8n/a b.PNG')).toBe('bilder/n8n/a b.webp')
		expect(webpZiel('logos/x.svg')).toBe('logos/x.svg')
		expect(assetUrl(PR, 'bilder/a b.webp')).toBe(`${PR}bilder/a%20b.webp`)
		expect(zielAusUrl(`http://board.test${PR}bilder/a%20b.png?v=1`, PR)).toBe('bilder/a b.png')
		expect(zielAusUrl('http://board.test/anderswo/a.png', PR)).toBeNull()
	})

	it('schreibeReferenzenUm ersetzt ganze Adressen in Attributen und url(), Anfrage und Sprungmarke bleiben', () => {
		const alt = `${PR}bilder/a.png`
		const neu = `${PR}bilder/a.webp`
		const fragment =
			`<style>.x { background: url("${alt}"); }</style><div class="folie">` +
			`<img src="${alt}"><img src="${alt}?v=2#k"><image href="${alt}" />` +
			`<img src="${PR}bilder/a.png.bak"><img src="${PR}bilder/xa.png">` +
			`<a href="https://example.com${alt}">x</a></div>`
		expect(schreibeReferenzenUm(fragment, new Map([[alt, neu]]))).toBe(
			`<style>.x { background: url("${neu}"); }</style><div class="folie">` +
				`<img src="${neu}"><img src="${neu}?v=2#k"><image href="${neu}" />` +
				`<img src="${PR}bilder/a.png.bak"><img src="${PR}bilder/xa.png">` +
				`<a href="https://example.com${alt}">x</a></div>`,
		)
		expect(schreibeReferenzenUm(fragment, new Map())).toBe(fragment)
	})

	it('halteSeitenverhaeltnis setzt das Verhältnis des Originals für Bilder des Fragments vor </style>', () => {
		const url = `${PR}bilder/a.webp`
		const fragment = `<style>\n.folie { width: 1200px; }\n</style><div class="folie"><img src="${url}"></div>`
		const verhaeltnisse = new Map([
			[url, { w: 4612, h: 2072 }],
			[`${PR}bilder/andere.webp`, { w: 3, h: 2 }],
		])
		expect(halteSeitenverhaeltnis(fragment, verhaeltnisse)).toBe(
			`<style>\n.folie { width: 1200px; }\n:where(img[src="${url}"]) { aspect-ratio: 4612 / 2072; }\n</style>` +
				`<div class="folie"><img src="${url}"></div>`,
		)
		expect(halteSeitenverhaeltnis(fragment, new Map())).toBe(fragment)
	})
})
