/**
 * Check of the page of an interactive area (moved here from scripts/board-content/interaktiv.ts, `pruefeSpieldatei`,
 * which calls it). The page is a standalone document that the board runs in a sandboxed iframe without network, so it
 * must not include anything: no `<link>`, `<base>`, frames, no meta refresh, and every URL is `#…` or `data:`. Scripts
 * are not checked: what they try on the network is blocked by the content security policy of the iframe, and they run
 * without the origin of the app (`sandbox="allow-scripts"` without `allow-same-origin`).
 *
 * Parsed with parse5 (the original used jsdom, a development dependency that the sync image does not have), in both
 * scripting modes, with the same normalisation of CSS as the slide check.
 */
import { defaultTreeAdapter, parse } from 'parse5'
import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import { CSS_FORBIDDEN_FUNCTIONS } from './allowlist.js'
import { normaliseCss } from './css-check.js'
import { tokenisiere } from './css-tokenizer.js'
import { finding, type Finding } from './types.js'

const FORBIDDEN_ELEMENTS = new Set(['link', 'base', 'iframe', 'frame', 'object', 'embed', 'portal'])
const URL_ATTRIBUTES = [
	'src',
	'href',
	'xlink:href',
	'srcset',
	'poster',
	'data',
	'action',
	'formaction',
]

const allowedAddress = (address: string) => address === '' || /^(#|data:)/i.test(address)

export interface InteractiveViolation {
	rule: string
	/** Short description in the form the import has always printed: `<link>`, `url(x)`, `<a href="x">`. */
	label: string
	line?: number
}

function cssViolations(css: string, line: number | undefined, into: InteractiveViolation[]) {
	const tokens = tokenisiere(normaliseCss(css).text)
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]
		if (token.art === 'url' && !allowedAddress(token.wert.trim())) {
			into.push({ rule: 'interactive-url', label: `url(${token.wert})`, line })
		} else if (token.art === 'string') {
			let j = i - 1
			while (j >= 0 && tokens[j].art === 'ws') j--
			const before = tokens[j]
			if (
				before?.art === 'function' &&
				before.wert.toLowerCase() === 'url' &&
				!allowedAddress(token.wert.trim())
			) {
				into.push({ rule: 'interactive-url', label: `url(${token.wert})`, line })
			}
		} else if (token.art === 'at' && token.wert.toLowerCase() === 'import') {
			into.push({ rule: 'interactive-import', label: '@import', line })
		} else if (
			token.art === 'function' &&
			CSS_FORBIDDEN_FUNCTIONS.includes(token.wert.toLowerCase())
		) {
			into.push({ rule: 'interactive-url', label: `${token.wert}()`, line })
		}
	}
}

function violationsOf(root: Tree.ParentNode): InteractiveViolation[] {
	const found: InteractiveViolation[] = []
	const stack: Tree.Node[] = [root]
	while (stack.length > 0) {
		const node = stack.pop()!
		if (defaultTreeAdapter.isElementNode(node)) {
			const line = node.sourceCodeLocation?.startLine
			const tag = node.tagName
			if (FORBIDDEN_ELEMENTS.has(tag))
				found.push({ rule: 'interactive-element', label: `<${tag}>`, line })
			const attribute = (name: string) => {
				const attr = node.attrs.find((a) => (a.prefix ? `${a.prefix}:${a.name}` : a.name) === name)
				return attr?.value ?? null
			}
			if (tag === 'meta' && /refresh/i.test(attribute('http-equiv') ?? '')) {
				found.push({ rule: 'interactive-refresh', label: '<meta http-equiv="refresh">', line })
			}
			for (const name of URL_ATTRIBUTES) {
				const value = attribute(name)
				if (value !== null && !allowedAddress(value.trim())) {
					found.push({ rule: 'interactive-url', label: `<${tag} ${name}="${value}">`, line })
				}
			}
			const style = attribute('style')
			if (style) cssViolations(style, line, found)
			if (tag === 'style') {
				const text = node.childNodes
					.map((c) => (defaultTreeAdapter.isTextNode(c) ? c.value : ''))
					.join('')
				cssViolations(text, line, found)
			}
		}
		const parent = node as Tree.ParentNode
		if (defaultTreeAdapter.isElementNode(node) && node.tagName === 'template') {
			stack.push(defaultTreeAdapter.getTemplateContent(node as Tree.Template))
		}
		if (parent.childNodes) stack.push(...parent.childNodes)
	}
	return found
}

export function interactiveViolations(html: string): InteractiveViolation[] {
	const found: InteractiveViolation[] = []
	for (const scriptingEnabled of [false, true]) {
		found.push(...violationsOf(parse(html, { sourceCodeLocationInfo: true, scriptingEnabled })))
	}
	const seen = new Set<string>()
	return found.filter((v) => {
		const key = `${v.rule}|${v.label}|${v.line ?? ''}`
		if (seen.has(key)) return false
		seen.add(key)
		return true
	})
}

export function checkInteractivePage(html: string, file: string): Finding[] {
	return interactiveViolations(html).map((v) => finding(v.rule, file, v.label, v.line))
}
