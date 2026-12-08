import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readModuleFonts } from '../../scripts/board-content/schriften'
import { fontFaceCss, fontMediaType } from '../../src/board/content/schriften'

const ROOT = resolve(__dirname, '../..')

const dirs: string[] = []
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A repository in miniature: public/fonts/x.woff2 and a module folder with the given stylesheet. */
function repo(css: string): { css: string; publicDir: string } {
	const root = mkdtempSync(join(tmpdir(), 'module-fonts-'))
	dirs.push(root)
	mkdirSync(join(root, 'public', 'fonts'), { recursive: true })
	writeFileSync(join(root, 'public', 'fonts', 'x.woff2'), 'font')
	mkdirSync(join(root, 'content', 'course'), { recursive: true })
	writeFileSync(join(root, 'content', 'course', 'fonts.css'), css)
	return { css: join(root, 'content', 'course', 'fonts.css'), publicDir: join(root, 'public') }
}

describe('readModuleFonts', () => {
	it('turns @font-face rules into manifest entries with addresses under public/', () => {
		const { css, publicDir } = repo(`/* comment */
			@font-face { font-family: 'Sans'; font-weight: 400; src: url('../../public/fonts/x.woff2') format('woff2'); }
			@font-face { font-family: "Sans"; font-style: italic; font-weight: 200 800;
				src: url(../../public/fonts/x.woff2); unicode-range: U+0000-00FF, U+0131; }
			body { font-family: Sans; }`)
		expect(readModuleFonts(css, publicDir)).toEqual([
			{ familie: 'Sans', url: '/fonts/x.woff2', gewicht: '400' },
			{
				familie: 'Sans',
				url: '/fonts/x.woff2',
				gewicht: '200 800',
				stil: 'italic',
				bereich: 'U+0000-00FF, U+0131',
			},
		])
	})

	it('rejects fonts outside public/, missing files, missing fields and files without rules', () => {
		const outside = repo(`@font-face { font-family: A; font-weight: 400; src: url('fonts.css'); }`)
		expect(() => readModuleFonts(outside.css, outside.publicDir)).toThrow(/is not under/)
		const missing = repo(
			`@font-face { font-family: A; font-weight: 400; src: url('../../public/fonts/y.woff2'); }`,
		)
		expect(() => readModuleFonts(missing.css, missing.publicDir)).toThrow(/does not exist/)
		const noWeight = repo(`@font-face { font-family: A; src: url('../../public/fonts/x.woff2'); }`)
		expect(() => readModuleFonts(noWeight.css, noWeight.publicDir)).toThrow(/font-weight/)
		const twoUrls = repo(
			`@font-face { font-family: A; font-weight: 400; src: url('../../public/fonts/x.woff2'), url('../../public/fonts/x.woff2'); }`,
		)
		expect(() => readModuleFonts(twoUrls.css, twoUrls.publicDir)).toThrow(/exactly one url/)
		const none = repo('body { color: red; }')
		expect(() => readModuleFonts(none.css, none.publicDir)).toThrow(/no @font-face/)
	})

	it('reads the fonts of the demo module (files in public/fonts-ofl/)', () => {
		const fonts = readModuleFonts(
			join(ROOT, 'content-quellen', 'demo', 'schriften.css'),
			join(ROOT, 'public'),
		)
		expect(new Set(fonts.map((f) => f.familie))).toEqual(new Set(['Atkinson Hyperlegible Next']))
		expect(fonts.map((f) => f.gewicht).sort()).toEqual(['400', '400', '600', '600', '700', '700'])
		for (const f of fonts)
			expect(f.url).toMatch(/^\/fonts-ofl\/atkinson-hyperlegible-next\/.+\.woff2$/)
	})
})

describe('fontFaceCss', () => {
	it('builds one @font-face rule per font, with format, style and range', () => {
		expect(
			fontFaceCss([
				{ familie: 'Sans "X"', url: '/f/a.woff2', gewicht: '400' },
				{
					familie: 'Sans',
					url: 'data:font/otf;base64,AAAA',
					gewicht: '700',
					stil: 'italic',
					bereich: 'U+0020',
				},
			]),
		).toBe(
			[
				`@font-face { font-family: "Sans \\"X\\""; src: url("/f/a.woff2") format('woff2'); font-weight: 400; font-style: normal; font-display: swap; }`,
				`@font-face { font-family: "Sans"; src: url("data:font/otf;base64,AAAA") format('opentype'); font-weight: 700; font-style: italic; font-display: swap; unicode-range: U+0020; }`,
			].join('\n'),
		)
		expect(fontFaceCss([])).toBe('')
	})

	it('names the media type of a font file for data: URLs', () => {
		expect(fontMediaType('/x.woff2')).toBe('font/woff2')
		expect(fontMediaType('/x.otf')).toBe('font/otf')
		expect(fontMediaType('/x.ttf')).toBe('font/ttf')
		expect(fontMediaType('/x.bin')).toBe('application/octet-stream')
	})
})
