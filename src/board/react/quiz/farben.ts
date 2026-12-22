/**
 * Farben der Quiz-Karte aus dem Akzent der Folie (`ContentQuiz.akzent`, `akzentDunkel`). Kontrast nach WCAG 2.x.
 * Grün (richtig) und Rot (falsch) bleiben in jedem Modul fest (quiz.css).
 */

export interface QuizFarben {
	/** Fortschritt, Kreise der Buchstaben, Balken. */
	akzent: string
	/** Akzent als Schriftfarbe auf Weiß. */
	text: string
	/** Schriftfarbe auf einer Fläche in `akzent` (große, fette Schrift). */
	aufAkzent: string
	/** Grund der Startkarte: ein heller Akzent (Gelb) selbst, sonst die Farbe `text`. */
	start: string
	/** Schriftfarbe der Startkarte. */
	aufStart: string
}

export const NEUTRAL = '#4a4742'
const DUNKEL = '#1d1c1a'
const WEISS = '#ffffff'
/**
 * Mindestkontrast zu Weiß: 3 (WCAG für große und für fette Schrift). Die Kopfzeile und die Buchstaben sind fett, die
 * Schrift der Startkarte ist groß.
 */
export const TEXT_KONTRAST = 3
/** Ab dieser Leuchtdichte ist ein Akzent hell (Gelb, Hellgrün): Seine dunkle Variante wäre ein Braun, das niemand meint. */
const HELL = 0.4

const rgb = (hex: string): [number, number, number] => [
	parseInt(hex.slice(1, 3), 16),
	parseInt(hex.slice(3, 5), 16),
	parseInt(hex.slice(5, 7), 16),
]

const luminanz = (hex: string) => {
	const [r, g, b] = rgb(hex).map((v) => {
		const c = v / 255
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
	}) as [number, number, number]
	return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Kontrastverhältnis zweier `#rrggbb`-Farben (1 bis 21). */
export function kontrast(a: string, b: string): number {
	const [hell, dunkel] = [luminanz(a), luminanz(b)].sort((x, y) => y - x) as [number, number]
	return (hell + 0.05) / (dunkel + 0.05)
}

const istHex = (x: string | undefined): x is string => !!x && /^#[0-9a-f]{6}$/.test(x)

export function quizFarben(akzent?: string, akzentDunkel?: string): QuizFarben {
	const a = istHex(akzent) ? akzent : istHex(akzentDunkel) ? akzentDunkel : NEUTRAL
	const dunkel = istHex(akzentDunkel) ? akzentDunkel : a
	const text = kontrast(dunkel, WEISS) >= TEXT_KONTRAST ? dunkel : DUNKEL
	const hell = luminanz(a) > HELL
	return {
		akzent: a,
		text,
		aufAkzent: kontrast(a, WEISS) >= TEXT_KONTRAST ? WEISS : DUNKEL,
		start: hell ? a : text,
		aufStart: hell ? DUNKEL : WEISS,
	}
}
