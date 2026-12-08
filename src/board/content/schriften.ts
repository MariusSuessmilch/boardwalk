/**
 * Fonts a module brings along (`BoardContentManifest.schriften`). The import reads them from the @font-face rules of a
 * stylesheet in the module folder (`scripts/board-content/schriften.ts`). A slide fragment lives in a shadow root and
 * the import drops its @font-face rules, so the page that shows the fragment declares the fonts instead: the board and
 * the print view (`src/board/react/modul-schriften.ts`) and the render check of the import
 * (`scripts/board-content/render.ts`). Shared by both sides so that they build the same rules.
 */
import type { ContentSchrift } from './types'

/** CSS string literal in double quotes. */
const quoted = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** Format hint of a font file from its address (data: URLs carry their media type). */
function format(url: string): string | null {
	const type = /^data:font\/([a-z0-9]+)/i.exec(url)?.[1]
	const extension = type ?? /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(url)?.[1]
	switch (extension?.toLowerCase()) {
		case 'woff2':
			return 'woff2'
		case 'woff':
			return 'woff'
		case 'otf':
			return 'opentype'
		case 'ttf':
			return 'truetype'
		default:
			return null
	}
}

/** @font-face rules for the fonts of a module (`url` may also be a data: URL, as in interactive areas). */
export function fontFaceCss(fonts: readonly ContentSchrift[]): string {
	return fonts
		.map((font) => {
			const hint = format(font.url)
			const parts = [
				`font-family: ${quoted(font.familie)}`,
				`src: url(${quoted(font.url)})${hint ? ` format('${hint}')` : ''}`,
				`font-weight: ${font.gewicht}`,
				`font-style: ${font.stil ?? 'normal'}`,
				'font-display: swap',
				...(font.bereich ? [`unicode-range: ${font.bereich}`] : []),
			]
			return `@font-face { ${parts.join('; ')}; }`
		})
		.join('\n')
}

/** Media type of a font file for a data: URL. */
export function fontMediaType(url: string): string {
	const hint = format(url)
	if (hint === 'opentype') return 'font/otf'
	if (hint === 'truetype') return 'font/ttf'
	return hint ? `font/${hint}` : 'application/octet-stream'
}

/** Directory of the engine font under `public/`. */
const ATKINSON_DIR = '/fonts-ofl/atkinson-hyperlegible-next/'

/**
 * The engine's own typeface (Atkinson Hyperlegible Next, SIL OFL). The interface declares the same rules in
 * `src/board/react/fonts.css`; this list is the same data for places that cannot read that stylesheet: interactive areas
 * (data: URLs) and the render check of the import. `fonts.test.ts` keeps both equal.
 */
export const ATKINSON_FONTS: readonly ContentSchrift[] = [
	{
		familie: 'Atkinson Hyperlegible Next',
		url: ATKINSON_DIR + 'atkinson-hyperlegible-next-latin-ext-400-normal.woff2',
		gewicht: '400',
		bereich:
			'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
	},
	{
		familie: 'Atkinson Hyperlegible Next',
		url: ATKINSON_DIR + 'atkinson-hyperlegible-next-latin-400-normal.woff2',
		gewicht: '400',
		bereich:
			'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
	},
	{
		familie: 'Atkinson Hyperlegible Next',
		url: ATKINSON_DIR + 'atkinson-hyperlegible-next-latin-ext-600-normal.woff2',
		gewicht: '600',
		bereich:
			'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
	},
	{
		familie: 'Atkinson Hyperlegible Next',
		url: ATKINSON_DIR + 'atkinson-hyperlegible-next-latin-600-normal.woff2',
		gewicht: '600',
		bereich:
			'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
	},
	{
		familie: 'Atkinson Hyperlegible Next',
		url: ATKINSON_DIR + 'atkinson-hyperlegible-next-latin-ext-700-normal.woff2',
		gewicht: '700',
		bereich:
			'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
	},
	{
		familie: 'Atkinson Hyperlegible Next',
		url: ATKINSON_DIR + 'atkinson-hyperlegible-next-latin-700-normal.woff2',
		gewicht: '700',
		bereich:
			'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
	},
]

/**
 * Fonts of an installation theme: `public/theme/fonts.json`, next to `theme.css`. A JSON array; each entry:
 * `{ "family": "My Font", "weight": "400", "style": "normal", "url": "/theme/fonts/my-font-400.woff2" }`.
 * `weight` is a number or a range ("400" or "200 800"), `style` is optional (normal, italic or oblique), `url` is a path
 * on the board's own origin (starts with one "/", no "..", no scheme). The theme declares the same faces in
 * `theme.css`; the board reads this file only where it cannot read the stylesheet (interactive areas, render check).
 * Throws an Error that names the entry when something is wrong.
 */
export function parseThemeFonts(raw: unknown): ContentSchrift[] {
	if (!Array.isArray(raw)) throw new Error('fonts.json: expected an array')
	return raw.map((entry: unknown, i): ContentSchrift => {
		const where = `fonts.json, entry ${i + 1}`
		if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
			throw new Error(`${where}: expected an object`)
		}
		const { family, weight, style, url } = entry as Record<string, unknown>
		if (typeof family !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}$/u.test(family)) {
			throw new Error(`${where}: family must be 1 to 80 letters, digits, spaces, "_", "." or "-"`)
		}
		if (typeof weight !== 'string' && typeof weight !== 'number') {
			throw new Error(`${where}: weight is missing`)
		}
		const w = String(weight)
		if (!/^[1-9]\d{0,3}( [1-9]\d{0,3})?$/.test(w)) {
			throw new Error(`${where}: weight must be a number or a range like "200 800"`)
		}
		if (style !== undefined && style !== 'normal' && style !== 'italic' && style !== 'oblique') {
			throw new Error(`${where}: style must be normal, italic or oblique`)
		}
		if (
			typeof url !== 'string' ||
			!/^\/(?!\/)[A-Za-z0-9_\-./%]+$/.test(url) ||
			url.split('/').some((part) => part === '..' || part === '.')
		) {
			throw new Error(
				`${where}: url must be a path on this origin ("/theme/…"), without ".." or a scheme`,
			)
		}
		return {
			familie: family,
			url,
			gewicht: w,
			...(style && style !== 'normal' ? { stil: style } : {}),
		}
	})
}

/**
 * Which fonts an interactive area or the render check gets: the fonts the course declares, else the fonts of the
 * installation theme, else the engine font.
 */
export function chooseFonts(
	course: readonly ContentSchrift[],
	theme: readonly ContentSchrift[],
): readonly ContentSchrift[] {
	if (course.length) return course
	if (theme.length) return theme
	return ATKINSON_FONTS
}
