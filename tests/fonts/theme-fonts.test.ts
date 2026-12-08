import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readThemeFonts } from '../../scripts/board-content/schriften'
import { ATKINSON_FONTS, chooseFonts, parseThemeFonts } from '../../src/board/content/schriften'
import type { ContentSchrift } from '../../src/board/content/types'

const ROOT = resolve(__dirname, '../..')
const GOOD = { family: 'My Font', weight: '400', style: 'italic', url: '/theme/fonts/my-400.woff2' }

describe('parseThemeFonts', () => {
	it('maps family, weight, style and url; style defaults to normal', () => {
		expect(parseThemeFonts([GOOD, { ...GOOD, weight: 700, style: undefined }])).toEqual([
			{ familie: 'My Font', url: '/theme/fonts/my-400.woff2', gewicht: '400', stil: 'italic' },
			{ familie: 'My Font', url: '/theme/fonts/my-400.woff2', gewicht: '700' },
		])
		expect(parseThemeFonts([])).toEqual([])
		expect(parseThemeFonts([{ ...GOOD, weight: '200 800' }])[0].gewicht).toBe('200 800')
	})

	it.each([
		['not an array', {}, /expected an array/],
		['entry not an object', ['x'], /entry 1: expected an object/],
		['family with a quote', [{ ...GOOD, family: "A'; }" }], /family/],
		['empty family', [{ ...GOOD, family: '' }], /family/],
		['missing weight', [{ ...GOOD, weight: undefined }], /weight/],
		['bad weight', [{ ...GOOD, weight: 'bold' }], /weight/],
		['bad style', [{ ...GOOD, style: 'wavy' }], /style/],
		['absolute url', [{ ...GOOD, url: 'https://example.org/a.woff2' }], /url/],
		['protocol-relative url', [{ ...GOOD, url: '//example.org/a.woff2' }], /url/],
		['data url', [{ ...GOOD, url: 'data:font/woff2;base64,AAAA' }], /url/],
		['relative url', [{ ...GOOD, url: 'theme/a.woff2' }], /url/],
		['url with ..', [{ ...GOOD, url: '/theme/../server/data/users.json' }], /url/],
		['url with a query', [{ ...GOOD, url: '/theme/a.woff2?x=1' }], /url/],
		['url with a quote', [{ ...GOOD, url: '/theme/a".woff2' }], /url/],
		['second entry wrong', [GOOD, { ...GOOD, weight: '' }], /entry 2/],
	])('rejects %s', (_name, input, message) => {
		expect(() => parseThemeFonts(input)).toThrow(message)
	})
})

describe('chooseFonts', () => {
	const course: ContentSchrift[] = [{ familie: 'C', url: '/fonts-ofl/c.woff2', gewicht: '400' }]
	const theme: ContentSchrift[] = [{ familie: 'T', url: '/theme/t.woff2', gewicht: '400' }]
	it('takes the fonts of the course first, then those of the theme, then the engine font', () => {
		expect(chooseFonts(course, theme)).toBe(course)
		expect(chooseFonts([], theme)).toBe(theme)
		expect(chooseFonts([], [])).toBe(ATKINSON_FONTS)
	})
})

describe('readThemeFonts (import renderer)', () => {
	const dirs: string[] = []
	afterEach(() => {
		for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
	})
	const publicDir = (fonts?: string) => {
		const dir = mkdtempSync(join(tmpdir(), 'theme-fonts-'))
		dirs.push(dir)
		if (fonts !== undefined) {
			mkdirSync(join(dir, 'theme'))
			writeFileSync(join(dir, 'theme', 'fonts.json'), fonts)
		}
		return dir
	}
	it('is empty without a theme, reads the list with one, throws on an invalid file', () => {
		expect(readThemeFonts(publicDir())).toEqual([])
		expect(readThemeFonts(publicDir(JSON.stringify([GOOD])))).toHaveLength(1)
		expect(() => readThemeFonts(publicDir('[{"family":"x"}]'))).toThrow(/weight/)
	})
})

describe('engine font', () => {
	it('src/board/react/fonts.css declares exactly the faces of ATKINSON_FONTS, and the files exist', () => {
		const css = readFileSync(join(ROOT, 'src/board/react/fonts.css'), 'utf8')
		const fromCss = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(
			([, block]): ContentSchrift => {
				const get = (name: string) =>
					new RegExp(`${name}:\\s*([^;]*);`).exec(block)?.[1].replace(/\s+/g, ' ').trim() ?? ''
				return {
					familie: get('font-family').replace(/'/g, ''),
					url: /url\('([^']+)'\)/.exec(block)![1],
					gewicht: get('font-weight'),
					bereich: get('unicode-range'),
				}
			},
		)
		expect(fromCss).toEqual(ATKINSON_FONTS)
		for (const font of ATKINSON_FONTS) expect(existsSync(join(ROOT, 'public', font.url))).toBe(true)
	})
})
