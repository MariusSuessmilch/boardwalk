import { describe, expect, it } from 'vitest'
import {
	baueStylesheet,
	tokenisiere,
	transformiereCss,
	transformiereDeklarationen,
} from '../../scripts/board-content/css'

const ohneUrl = (url: string) => url
const kompakt = (css: string) => css.replace(/\s+/g, ' ').trim()

describe('tokenisiere', () => {
	it('ist verlustfrei: die Token ergeben den Quelltext', () => {
		const css = `/* Kommentar { body } */ @media (max-width: 10px) { .a::after { content: '}'; background: url( x.png ) } }`
		expect(
			tokenisiere(css)
				.map((t) => t.roh)
				.join(''),
		).toBe(css)
	})

	it('erkennt url() ohne Anführungszeichen als ein Token, mit Anführungszeichen als Funktion', () => {
		const arten = tokenisiere(`url(a b.png) url("c.png")`).map((t) => t.art)
		expect(arten).toEqual(['url', 'ws', 'function', 'string', ')'])
	})
})

describe('transformiereCss', () => {
	it('entfernt @font-face', () => {
		const css = `@font-face { font-family: 'DIN'; src: url('../../design/fonts/a.otf'); }\n.a { color: red; }`
		const urls: string[] = []
		const aus = transformiereCss(css, (u) => {
			urls.push(u)
			return u
		})
		expect(aus).not.toContain('font-face')
		expect(aus).toContain('.a { color: red; }')
		expect(urls).toEqual([])
	})

	it('macht aus :root :host', () => {
		expect(kompakt(transformiereCss(':root { --a: 1px; }', ohneUrl))).toBe(':host { --a: 1px; }')
	})

	it('macht aus body und html .folie', () => {
		expect(transformiereCss('body { margin: 0 }', ohneUrl)).toBe('.folie { margin: 0 }')
		expect(transformiereCss('html { color: red }', ohneUrl)).toBe('.folie { color: red }')
		expect(transformiereCss('BODY > .x, html .y {}', ohneUrl)).toBe('.folie > .x, .folie .y {}')
		expect(transformiereCss('body::before {}', ohneUrl)).toBe('.folie::before {}')
	})

	it('zieht html body und html > body zu einem .folie zusammen', () => {
		expect(transformiereCss('html body .x {}', ohneUrl)).toBe('.folie .x {}')
		expect(transformiereCss('html > body {}', ohneUrl)).toBe('.folie {}')
	})

	it('lässt Klassen, IDs, Attribute und Namensteile mit body in Ruhe', () => {
		const css =
			'.body {} .p-body {} .card .body p {} #body {} [data-x=body] {} .card-body {} body-x {} :root-x {}'
		expect(transformiereCss(css, ohneUrl)).toBe(css)
	})

	it('schreibt body auch in Selektor-Funktionen um', () => {
		expect(transformiereCss(':not(body) {}', ohneUrl)).toBe(':not(.folie) {}')
		expect(transformiereCss(':is(html, .a) b {}', ohneUrl)).toBe(':is(.folie, .a) b {}')
	})

	it('rührt Kommentare und Zeichenketten nicht an', () => {
		const css = `/* body { } */ .a::after { content: 'body :root' }`
		expect(transformiereCss(css, ohneUrl)).toBe(css)
	})

	it('arbeitet in @media und verschachtelten Regeln', () => {
		const css = '@media print { body { color: red } .a { & body { x: y } } }'
		expect(transformiereCss(css, ohneUrl)).toBe(
			'@media print { .folie { color: red } .a { & .folie { x: y } } }',
		)
	})

	it('lässt Keyframe-Selektoren stehen', () => {
		const css = '@keyframes body { from { opacity: 0 } to { opacity: 1 } }'
		expect(transformiereCss(css, ohneUrl)).toBe(css)
	})

	it('schreibt url() um, mit und ohne Anführungszeichen, #id und data: bleiben', () => {
		const neu = (u: string) => (u.startsWith('#') || u.startsWith('data:') ? u : `/neu/${u}`)
		const css = `.a { background: url(a.png), url( "b c.png" ), url('#grad'); } .b { mask: url(data:image/png;base64,AAA) }`
		expect(transformiereCss(css, neu)).toBe(
			`.a { background: url("/neu/a.png"), url( "/neu/b c.png" ), url('#grad'); } .b { mask: url(data:image/png;base64,AAA) }`,
		)
	})

	it('lehnt @import ab', () => {
		expect(() => transformiereCss('@import url(x.css);', ohneUrl)).toThrow(/@import/)
	})
})

describe('transformiereDeklarationen', () => {
	it('schreibt url() in einem style-Attribut um', () => {
		expect(transformiereDeklarationen('background: url(x.png); color: red', (u) => `/a/${u}`)).toBe(
			'background: url("/a/x.png"); color: red',
		)
	})
})

describe('baueStylesheet', () => {
	it('stellt die Basis voran und hängt das Folienmaß an', () => {
		const css = baueStylesheet(['.a {}'], { breite: 7700, hoehe: 1950 })
		const vorspann = css.indexOf(':where(.folie)')
		const teil = css.indexOf('.a {}')
		const mass = css.lastIndexOf('.folie { width: 7700px; height: 1950px; }')
		expect(vorspann).toBeGreaterThanOrEqual(0)
		expect(teil).toBeGreaterThan(vorspann)
		expect(mass).toBeGreaterThan(teil)
		expect(css).toContain('position: relative')
	})
})
