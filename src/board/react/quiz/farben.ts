/**
 * Farben der Quiz-Karte aus dem Akzent der Folie (`ContentQuiz.akzent`, `akzentDunkel`). Kontrast nach WCAG 2.x.
 * Teal (richtig) und Pink (falsch) bleiben in jedem Modul fest (quiz.css).
 */

export interface QuizFarben {
	/** Streifen, Punkte, Rand. */
	akzent: string
	/** Akzent als Schriftfarbe auf Weiß. */
	text: string
	/** Schriftfarbe auf einer Fläche in `akzent`. */
	aufAkzent: string
	/** 12 % Akzent auf Weiß. */
	tint: string
	/** Füllung der Balken (70 % Akzent auf Weiß). */
	balken: string
}

export const NEUTRAL = '#4a4a4a'
const DUNKEL = '#212121'
const WEISS = '#ffffff'
/**
 * Mindestkontrast des Akzent-Texts zu Weiß: 3 (WCAG für große und fette Schrift). Die Kopfzeile ist fett und gesperrt,
 * und die Folien der Module setzen ihre dunkle Akzentfarbe genauso ein; so stimmt die Karte mit dem Standbild überein.
 */
export const TEXT_KONTRAST = 3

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

/** Anteil `p` der Farbe auf Weiß. */
function aufWeiss(hex: string, p: number): string {
	return (
		'#' +
		rgb(hex)
			.map((v) =>
				Math.round(255 - (255 - v) * p)
					.toString(16)
					.padStart(2, '0'),
			)
			.join('')
	)
}

const istHex = (x: string | undefined): x is string => !!x && /^#[0-9a-f]{6}$/.test(x)

export function quizFarben(akzent?: string, akzentDunkel?: string): QuizFarben {
	const a = istHex(akzent) ? akzent : istHex(akzentDunkel) ? akzentDunkel : NEUTRAL
	const dunkel = istHex(akzentDunkel) ? akzentDunkel : a
	return {
		akzent: a,
		text: kontrast(dunkel, WEISS) >= TEXT_KONTRAST ? dunkel : DUNKEL,
		aufAkzent: kontrast(a, DUNKEL) >= kontrast(a, WEISS) ? DUNKEL : WEISS,
		tint: aufWeiss(a, 0.12),
		balken: aufWeiss(a, 0.7),
	}
}
