/* eslint-disable no-control-regex -- control characters are exactly what these rules look for */
/**
 * CSS check (design C.5). Works on the tokens of the lossless tokenizer, after the text has been normalised the way a
 * hostile author could not exploit:
 *
 * 1. comments are removed and the pieces around them are joined, so `u` + comment + `rl(` is read as `url(` (a browser
 *    would not, old engines did, and joining only ever causes more findings, never fewer);
 * 2. CSS escapes are decoded when they produce a character of a name (`\75 rl(` is `url(`). An escape that produces any
 *    other character becomes U+FFFD, so an escape can never create a quote, a parenthesis or a comment opener.
 *
 * Every `url()`, every function that can load something, `expression(`, `behavior`, `-moz-binding` and every at-rule
 * outside the list is a finding, wherever it sits (also inside rejected at-rules, so `@font-face { src: url(…) }`
 * reports both). The check never changes the CSS.
 */
import {
	CSS_AT_RULES,
	CSS_AT_RULE_RULES,
	CSS_FORBIDDEN_FUNCTIONS,
	DEFAULT_CHECK_MS,
	MAX_FINDINGS_PER_FILE,
} from './allowlist.js'
import { tokenisiere, type Token } from './css-tokenizer.js'
import { analyseUrl, type UrlContext } from './url-check.js'
import { makeLineAt } from './lines.js'
import { finding, type Finding } from './types.js'

export interface CssOptions extends UrlContext {
	/** File the CSS belongs to, for the findings. */
	file: string
	/** Line of the first character of `css` in that file (default 1). */
	line?: number
	/** `stylesheet`: rules, `declarations`: the content of a `style` attribute (default `stylesheet`). */
	kind?: 'stylesheet' | 'declarations'
	/** Time budget in milliseconds (default `DEFAULT_CHECK_MS`); ignored when `deadline` is given. */
	maxMs?: number
	/** Absolute end of the budget as `performance.now()` value; a fragment check passes one for all its CSS. */
	deadline?: number
	/** Findings already reported for the file, so that the cap per file counts them (default 0). */
	findingsSoFar?: number
}

export interface CssScan {
	findings: Finding[]
	/** Pack paths that `url()` refers to, decoded. */
	refs: string[]
}

const PLACEHOLDER = '�'
const HEX = /[0-9a-fA-F]/
const NAME_CHARACTER = /[A-Za-z0-9_-]/

export interface Normalised {
	text: string
	/** For every character of `text`, its offset in the original CSS. */
	origin: number[]
}

function isNameCharacter(character: string): boolean {
	return NAME_CHARACTER.test(character) || character.charCodeAt(0) >= 0x80
}

/** Steps 1 and 2 above. */
export function normaliseCss(css: string): Normalised {
	const stripped: string[] = []
	const strippedOrigin: number[] = []
	let position = 0
	for (const token of tokenisiere(css)) {
		if (token.art !== 'comment') {
			for (let i = 0; i < token.roh.length; i++) {
				stripped.push(token.roh[i])
				strippedOrigin.push(position + i)
			}
		}
		position += token.roh.length
	}
	const text: string[] = []
	const origin: number[] = []
	const emit = (character: string, from: number) => {
		text.push(character)
		origin.push(from)
	}
	for (let i = 0; i < stripped.length; i++) {
		const character = stripped[i]
		if (character !== '\\') {
			emit(character, strippedOrigin[i])
			continue
		}
		const next = stripped[i + 1]
		const from = strippedOrigin[i]
		if (next === undefined) {
			emit(PLACEHOLDER, from)
		} else if (HEX.test(next)) {
			let digits = ''
			let j = i + 1
			while (j < stripped.length && digits.length < 6 && HEX.test(stripped[j]))
				digits += stripped[j++]
			if (stripped[j] === '\r' && stripped[j + 1] === '\n') j++
			if (j < stripped.length && /[ \t\n\r\f]/.test(stripped[j])) j++
			let code = parseInt(digits, 16)
			if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) code = 0xfffd
			const decoded = String.fromCodePoint(code)
			emit(isNameCharacter(decoded) ? decoded : PLACEHOLDER, from)
			i = j - 1
		} else if (next === '\n' || next === '\r' || next === '\f') {
			i += next === '\r' && stripped[i + 2] === '\n' ? 2 : 1
		} else {
			emit(isNameCharacter(next) ? next : PLACEHOLDER, from)
			i++
		}
	}
	return { text: text.join(''), origin }
}

function significantIndex(tokens: Token[], from: number): number {
	for (let i = from; i < tokens.length; i++) if (tokens[i].art !== 'ws') return i
	return -1
}

function significant(tokens: Token[], from: number): Token | undefined {
	return tokens[significantIndex(tokens, from)]
}

function previousSignificant(tokens: Token[], from: number): Token | undefined {
	for (let i = from; i >= 0; i--) if (tokens[i].art !== 'ws') return tokens[i]
	return undefined
}

const HOST_SELECTOR_HINT =
	"a slide cannot style the box it is shown in. Put layout rules on the slide's own elements, for example a wrapper `div` that fills the slide. On the board `:root` becomes `:host`, so `:root` may only set custom properties (--name)"
const POSITION_FIXED_HINT =
	'position:fixed would be placed against the slide, not the page; use position:absolute inside a position:relative wrapper'
const POSITION_STICKY_HINT =
	'position:sticky does nothing useful on a slide that does not scroll; use position:relative or position:absolute'

export function scanCss(css: string, options: CssOptions): CssScan {
	const { file, packPrefix } = options
	const firstLine = options.line ?? 1
	const deadline = options.deadline ?? performance.now() + (options.maxMs ?? DEFAULT_CHECK_MS)
	const budget = MAX_FINDINGS_PER_FILE - (options.findingsSoFar ?? 0)
	const findings: Finding[] = []
	const refs: string[] = []
	const lineAt = makeLineAt(css, firstLine)
	let full = false
	const add = (rule: string, detail: string, offset: number) => {
		if (full) return
		if (findings.length >= budget) {
			full = true
			findings.push(
				finding('too-many-findings', file, `more than ${MAX_FINDINGS_PER_FILE} findings`),
			)
			return
		}
		findings.push(finding(rule, file, detail, lineAt(offset)))
	}

	const control = /[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.exec(css)
	if (control) {
		const code = control[0].charCodeAt(0).toString(16).padStart(4, '0')
		add('css-control-character', `control character U+${code}`, control.index)
	}
	// Only the sequences that end or hide a raw text element or open a script. A plain `<style>` in a comment is inert.
	const markup = /<\/style|<!--|<script|<\?|<!\[/i.exec(css)
	if (markup)
		add(
			'css-markup-in-text',
			`"${markup[0]}" in CSS text could end the style element`,
			markup.index,
		)

	const { text, origin } = normaliseCss(css)
	const tokens = tokenisiere(text)
	const starts: number[] = []
	let position = 0
	for (const token of tokens) {
		starts.push(position)
		position += token.roh.length
	}
	const where = (index: number) => origin[starts[index]] ?? 0

	// `:host` is accepted only for what the import writes for `:root`: the bare selector with a block of custom
	// properties. Any other declaration on the host would style the box of the slide; the frame around the host does
	// not depend on this (see the board's clip), this is the first line.
	let hostBlock: { start: number; brace: number; problem: string | null } | undefined
	const hostProblem = (index: number): string | null => {
		const before = previousSignificant(tokens, index - 2)
		const after = significant(tokens, index + 1)
		if (before !== undefined && !['{', '}', ';', ','].includes(before.art)) {
			return ':host must stand alone as a selector,'
		}
		if (after === undefined || !['{', ','].includes(after.art)) {
			return ':host must stand alone as a selector,'
		}
		if (hostBlock && index > hostBlock.start && index < hostBlock.brace) return hostBlock.problem
		let brace = index + 1
		while (brace < tokens.length && tokens[brace].art !== '{') brace++
		let problem: string | null = null
		let depth = 0
		let expectName = true
		for (let k = brace + 1; k < tokens.length; k++) {
			const art = tokens[k].art
			if (art === 'ws' || art === 'comment') continue
			if (depth === 0 && art === '}') break
			if (expectName) {
				expectName = false
				if (art !== 'ident' || !tokens[k].wert.startsWith('--')) {
					problem = `declaration "${tokens[k].wert || tokens[k].roh}" in a :host rule; only custom properties (--name) may be set on :host,`
					break
				}
			}
			if (art === '(' || art === '[' || art === '{' || art === 'function') depth++
			else if (art === ')' || art === ']' || art === '}') depth--
			else if (art === ';' && depth === 0) expectName = true
		}
		hostBlock = { start: index, brace, problem }
		return problem
	}

	const checkUrlValue = (value: string, index: number) => {
		const result = analyseUrl(value, 'css', { packPrefix })
		if (result.problem) add(result.problem.rule, result.problem.detail, where(index))
		else if (result.packPath !== undefined) refs.push(result.packPath)
	}

	for (let i = 0; i < tokens.length && !full; i++) {
		if ((i & 63) === 0 && performance.now() > deadline) {
			findings.push(finding('time-budget', file, 'the check ran out of time on this CSS'))
			break
		}
		const token = tokens[i]
		const name = token.wert.toLowerCase()
		switch (token.art) {
			case 'url':
				checkUrlValue(token.wert, i)
				break
			case 'string': {
				const before = previousSignificant(tokens, i - 1)
				if (before?.art === 'function' && before.wert.toLowerCase() === 'url')
					checkUrlValue(token.wert, i)
				break
			}
			case 'function':
				if (name === 'host' || name === 'host-context') {
					if (tokens[i - 1]?.art === ':')
						add('css-host-selector', `:${token.wert}() ${HOST_SELECTOR_HINT}`, where(i))
				} else if (name === 'part' && tokens[i - 1]?.art === ':') {
					add(
						'css-part-selector',
						`::part() reaches into the shadow tree; ${HOST_SELECTOR_HINT}`,
						where(i),
					)
				} else if (name === 'slotted' && tokens[i - 1]?.art === ':') {
					add(
						'css-slotted-selector',
						`::slotted() reaches into the shadow tree; ${HOST_SELECTOR_HINT}`,
						where(i),
					)
				}
				if (name === 'expression') add('css-expression', 'expression()', where(i))
				else if (CSS_FORBIDDEN_FUNCTIONS.includes(name)) {
					add('css-function-forbidden', `${token.wert}() can load a resource`, where(i))
				} else if (name === 'attr') {
					// A bounded look: `attr(attr(attr(…` without a closing parenthesis must not cost a rescan per function.
					for (let j = i + 1; j < tokens.length && j < i + 33 && tokens[j].art !== ')'; j++) {
						if (tokens[j].art === 'ident' && tokens[j].wert.toLowerCase() === 'url') {
							add('css-function-forbidden', 'attr() with type url can load a resource', where(i))
						}
					}
				}
				break
			case 'ident': {
				const nextIndex = significantIndex(tokens, i + 1)
				const next = tokens[nextIndex]
				if (name === 'host' && tokens[i - 1]?.art === ':') {
					const problem = hostProblem(i)
					if (problem) add('css-host-selector', `${problem} ${HOST_SELECTOR_HINT}`, where(i))
				} else if (name === 'position' && next?.art === ':') {
					const value = significant(tokens, nextIndex + 1)
					const valueName = value?.wert.toLowerCase()
					if (valueName === 'fixed' || (value?.art === 'function' && valueName === 'var')) {
						add('css-position-fixed', POSITION_FIXED_HINT, where(i))
					} else if (valueName === 'sticky' || valueName === '-webkit-sticky') {
						add('css-position-sticky', POSITION_STICKY_HINT, where(i))
					}
				}
				if (name === 'expression' && next?.art === '(')
					add('css-expression', 'expression ()', where(i))
				else if (/^(?:-[a-z]+-)?behavior$/.test(name) && next?.art === ':') {
					add('css-behavior', `property ${token.wert}`, where(i))
				} else if (name === '-moz-binding' && next?.art === ':') {
					add('css-binding', 'property -moz-binding', where(i))
				}
				break
			}
			case 'at':
				if (!CSS_AT_RULES.includes(name)) {
					add(CSS_AT_RULE_RULES[name] ?? 'css-at-rule-forbidden', `@${token.wert}`, where(i))
				}
				break
			default:
		}
	}
	return { findings, refs }
}

export function checkCss(css: string, options: CssOptions): Finding[] {
	return scanCss(css, options).findings
}
