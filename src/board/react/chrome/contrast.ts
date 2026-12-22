/** Kontrast nach WCAG 2.x für Hex-Farben (#rgb oder #rrggbb). */

const DARK = '#1d1c1a'
const LIGHT = '#ffffff'

function channels(hex: string): [number, number, number] | null {
	const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
	if (!m) return null
	const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
	return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]
}

/** Relative Leuchtdichte (0 = Schwarz, 1 = Weiß); `null` bei unlesbarer Farbe. */
export function luminance(hex: string): number | null {
	const c = channels(hex)
	if (!c) return null
	const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
	return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Kontrastverhältnis 1…21; unlesbare Farben zählen als 1. */
export function contrastRatio(a: string, b: string): number {
	const la = luminance(a)
	const lb = luminance(b)
	if (la === null || lb === null) return 1
	const [hi, lo] = la > lb ? [la, lb] : [lb, la]
	return (hi + 0.05) / (lo + 0.05)
}

/** Schriftfarbe für Text auf `background`: Dunkel (`--board-dark`) oder Weiß, je nachdem, was den höheren Kontrast hat. */
export function readableOn(background: string): string {
	return contrastRatio(LIGHT, background) > contrastRatio(DARK, background) ? LIGHT : DARK
}
