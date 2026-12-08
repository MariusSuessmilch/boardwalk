/**
 * Fonts of a module (`"schriften": "<file>.css"` in board.json) for the manifest (`BoardContentManifest.schriften`).
 *
 * The file is a stylesheet in the module folder with @font-face rules, the same file the slides link for their
 * original rendering (file://). Each rule needs `font-family`, `font-weight` and exactly one `url()` in `src`; the
 * address is relative to the stylesheet and must point to a file under `public/` of this repository, because the board
 * serves the font from there (`public/fonts-ofl/x.woff2` → `/fonts-ofl/x.woff2`). `font-style` and `unicode-range` are
 * taken over. Anything else in the file is ignored. Errors name the file and the rule.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { parseThemeFonts } from '../../src/board/content/schriften'
import type { ContentSchrift } from '../../src/board/content/types'

/** Declarations of a block as name → value (last one wins), comments removed. */
function declarations(block: string): Map<string, string> {
	const result = new Map<string, string>()
	for (const part of block.split(';')) {
		const colon = part.indexOf(':')
		if (colon < 0) continue
		const name = part.slice(0, colon).trim().toLowerCase()
		const value = part
			.slice(colon + 1)
			.trim()
			.replace(/\s+/g, ' ')
		if (name && value) result.set(name, value)
	}
	return result
}

const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, '$2')

/** Reads the @font-face rules of `cssFile`; `publicDir` is `public/` of this repository. */
export function readModuleFonts(cssFile: string, publicDir: string): ContentSchrift[] {
	if (!existsSync(cssFile)) throw new Error(`Font stylesheet ${cssFile} does not exist`)
	const css = readFileSync(cssFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
	const fonts: ContentSchrift[] = []
	const rules = [...css.matchAll(/@font-face\s*\{([^}]*)\}/gi)]
	if (!rules.length) throw new Error(`${cssFile}: no @font-face rule`)
	rules.forEach((rule, i) => {
		const where = `${cssFile}, @font-face ${i + 1}`
		const d = declarations(rule[1])
		const family = unquote(d.get('font-family') ?? '')
		if (!family) throw new Error(`${where}: font-family is missing`)
		const weight = d.get('font-weight')
		if (!weight) throw new Error(`${where}: font-weight is missing`)
		const urls = [...(d.get('src') ?? '').matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)]
		if (urls.length !== 1) throw new Error(`${where}: src needs exactly one url()`)
		const file = resolve(dirname(cssFile), decodeURIComponent(urls[0][2].trim()))
		const inPublic = relative(publicDir, file)
		if (!inPublic || inPublic.startsWith('..') || isAbsolute(inPublic)) {
			throw new Error(`${where}: ${file} is not under ${publicDir}`)
		}
		if (!existsSync(file) || !statSync(file).isFile()) {
			throw new Error(`${where}: font file ${file} does not exist`)
		}
		const style = d.get('font-style')
		const range = d.get('unicode-range')
		fonts.push({
			familie: family,
			url: '/' + inPublic.split(sep).map(encodeURIComponent).join('/'),
			gewicht: weight,
			...(style && style !== 'normal' ? { stil: style } : {}),
			...(range ? { bereich: range } : {}),
		})
	})
	return fonts
}

/** Fonts of the installation theme (`<public>/theme/fonts.json`); empty without a theme. Throws on an invalid file. */
export function readThemeFonts(publicDir: string): ContentSchrift[] {
	const file = resolve(publicDir, 'theme', 'fonts.json')
	if (!existsSync(file)) return []
	return parseThemeFonts(JSON.parse(readFileSync(file, 'utf8')))
}
