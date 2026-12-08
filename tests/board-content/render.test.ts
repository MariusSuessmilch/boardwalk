import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
	anteilAbweichend,
	pruefseite,
	vorschau,
	VORSCHAU_KLEIN_BREITE,
} from '../../scripts/board-content/render'

describe('anteilAbweichend', () => {
	it('zählt ein Pixel, sobald ein Kanal um mehr als die Schwelle abweicht', () => {
		const a = Uint8Array.from([0, 0, 0, 100, 100, 100, 10, 10, 10, 50, 50, 50])
		const b = Uint8Array.from([16, 16, 16, 100, 117, 100, 10, 10, 10, 50, 50, 33])
		expect(anteilAbweichend(a, b, 3, 16)).toBe(0.5)
	})

	it('liefert 0 für gleiche Bilder und lehnt verschiedene Größen ab', () => {
		const a = Uint8Array.from([1, 2, 3])
		expect(anteilAbweichend(a, a, 3, 16)).toBe(0)
		expect(() => anteilAbweichend(a, Uint8Array.from([1]), 3, 16)).toThrow(/groß/)
	})
})

describe('pruefseite', () => {
	it('legt die übergebenen Schriften global in die Seite und das Fragment per innerHTML in einen Shadow Root', () => {
		const fonts = '@font-face { font-family: "Sans"; src: url("/fonts-ofl/sans.woff2"); }'
		const html = pruefseite(
			'<style>.a{}</style><div class="folie"></script></div>',
			{ breite: 1600, hoehe: 1174 },
			fonts,
		)
		expect(html).toContain(fonts)
		expect(html).toContain('#folie-host { display: block; width: 1600px; height: 1174px; }')
		expect(html).toContain("attachShadow({ mode: 'open' }).innerHTML = ")
		expect(html.match(/<\/script>/g)).toHaveLength(1)
	})
})

describe('vorschau', () => {
	it('480 px breit, mit Breite die kleine Stufe; WebP im Seitenverhältnis der Folie', async () => {
		const png = await sharp({
			create: { width: 1200, height: 900, channels: 3, background: '#87cdcb' },
		})
			.png()
			.toBuffer()
		const gross = await sharp(await vorschau(png)).metadata()
		const klein = await sharp(await vorschau(png, VORSCHAU_KLEIN_BREITE)).metadata()
		expect(gross).toMatchObject({ format: 'webp', width: 480, height: 360 })
		expect(klein).toMatchObject({ format: 'webp', width: 160, height: 120 })
	})
})
