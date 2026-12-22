/* eslint-disable no-control-regex -- control characters are exactly what these rules look for */
/**
 * Check of one slide fragment against the allowlist (design C.5). The fragment is parsed with parse5, a real HTML parser,
 * in the same context as the app: the app sets `innerHTML` on a shadow root whose host is a `<div>`, and the fragment
 * parsing algorithm then uses the host as context element. The tree that this parse builds is what the browser will
 * have, so the tree is what is judged: every element (HTML, SVG, foreign content, template contents), every attribute,
 * every URL and the content of every `style` element and `style` attribute.
 *
 * Nothing is repaired or removed. The result carries the serialisation of the checked tree. Storing exactly that string
 * means the browser parses exactly what was checked, and the check proves it: the serialisation is parsed again and
 * must give the same tree (`serialization-unstable` otherwise, which is how mutation-XSS vectors show up).
 *
 * The fragment is judged twice, with scripting enabled (as in the browser) and disabled, because the parser reads the
 * content of `<noscript>` differently in the two modes. Findings of both parses are reported.
 */
import { defaultTreeAdapter, html as parse5Html, parseFragment, serialize } from 'parse5'
import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import {
	BUTTON_TYPES,
	DEFAULT_CHECK_MS,
	FORBIDDEN_ATTRIBUTES,
	FORBIDDEN_ELEMENTS,
	GLOBAL_ATTRIBUTES,
	GLOBAL_ATTRIBUTE_PREFIXES,
	HTML_ELEMENTS,
	HTML_ELEMENT_ATTRIBUTES,
	HTML_NAMESPACE,
	IMG_DECODING,
	IMG_LOADING,
	LINK_REL_TOKENS,
	LINK_TARGETS,
	MARKER_ATTRIBUTES,
	MAX_ATTRIBUTES_PER_ELEMENT,
	MAX_FINDINGS_PER_FILE,
	MAX_FRAGMENT_BYTES,
	MAX_FRAGMENT_DEPTH,
	MAX_FRAGMENT_ELEMENTS,
	MAX_FRAGMENT_TAG_OPENERS,
	SVG_ATTRIBUTES,
	SVG_ELEMENTS,
	SVG_NAMESPACE,
	SVG_PAINT_ATTRIBUTES,
	SVG_TEXT_ONLY_ELEMENTS,
	URL_ATTRIBUTES,
	XLINK_NAMESPACE,
} from './allowlist.js'
import { scanCss } from './css-check.js'
import { makeLineAt } from './lines.js'
import { analyseUrl } from './url-check.js'
import { finding, type Finding } from './types.js'

const NS = parse5Html.NS

export interface FragmentOptions {
	/** Name for the findings, for example `slides/tag01-05-checkin.html`. */
	file: string
	/** Course id; pack-internal URLs must start with `/board-content/<course>/`. `null`: no pack URL is accepted. */
	course: string | null
	/**
	 * `svg-file`: the text is a standalone SVG file (an asset), not a slide. It must consist of exactly one `svg` element
	 * and may not contain HTML elements (no `foreignObject`).
	 */
	mode?: 'fragment' | 'svg-file'
	/**
	 * Time budget in milliseconds (default `DEFAULT_CHECK_MS`). The check looks at the clock between elements and between
	 * CSS tokens and then ends with a `time-budget` finding. The parser itself cannot be interrupted: its input is bounded
	 * by `MAX_FRAGMENT_BYTES`, `MAX_FRAGMENT_TAG_OPENERS` and `MAX_ATTRIBUTES_PER_ELEMENT`, checked before parsing.
	 */
	maxMs?: number
}

export interface FragmentMarkers {
	kopiertext: number[]
	interaktiv: number[]
	quiz: number[]
	video: number[]
}

export interface FragmentResult {
	findings: Finding[]
	/** Serialisation of the checked tree (what the later upload path stores). Empty if the fragment was not parsed. */
	serialized: string
	/** Files of the pack that the fragment refers to (decoded paths relative to the pack, without duplicates). */
	refs: string[]
	/** Numbers of the `data-kopiertext`, `data-interaktiv`, `data-quiz` and `data-video` markers, in document order. */
	markers: FragmentMarkers
}

const HTML_SET = new Set(HTML_ELEMENTS)
const SVG_SET = new Set(SVG_ELEMENTS)
const SVG_TEXT_ONLY = new Set(SVG_TEXT_ONLY_ELEMENTS)
const VIDEO_INSTEAD =
	'. For a video write <div data-video="film.mp4"></div> or data-video="<YouTube or Google Drive link>"'
/** What to use instead of an element that agents reach for first. */
const INSTEAD: Readonly<Record<string, string>> = {
	iframe: VIDEO_INSTEAD,
	video: VIDEO_INSTEAD,
	embed: VIDEO_INSTEAD,
	script: '. A slide with something to click or play is an own page: data-interaktiv="page.html"',
	input: '. A form belongs into an own page: data-interaktiv="page.html"',
}
const FORBIDDEN_ELEMENT_MAP = new Map(Object.entries(FORBIDDEN_ELEMENTS))
const FORBIDDEN_ATTRIBUTE_SET = new Set(FORBIDDEN_ATTRIBUTES)
const GLOBAL_ATTRIBUTE_SET = new Set(GLOBAL_ATTRIBUTES)
const SVG_ATTRIBUTE_SET = new Set(SVG_ATTRIBUTES)
const SVG_PAINT_SET = new Set(SVG_PAINT_ATTRIBUTES)
const HTML_ELEMENT_ATTRIBUTE_MAP = new Map(
	Object.entries(HTML_ELEMENT_ATTRIBUTES).map(([tag, names]) => [tag, new Set(names)]),
)
const ATTRIBUTE_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/

type Element = Tree.Element
type ParentNode = Tree.ParentNode

interface Walk {
	options: FragmentOptions
	prefix: string | null
	findings: Finding[]
	refs: Set<string>
	markers: FragmentMarkers
	/** Whether this walk reports refs and markers (the scripting-enabled parse, which is the browser's). */
	primary: boolean
	/** End of the time budget, a `performance.now()` value. */
	deadline: number
	elements: number
	aborted: boolean
	/** A finding beyond `MAX_FINDINGS_PER_FILE` was refused. */
	overflow: boolean
}

function lineOf(node: Tree.Node | undefined): number | undefined {
	return (node as { sourceCodeLocation?: { startLine?: number } } | undefined)?.sourceCodeLocation
		?.startLine
}

function add(walk: Walk, rule: string, detail: string, line?: number) {
	if (walk.findings.length >= MAX_FINDINGS_PER_FILE) {
		walk.aborted = true
		walk.overflow = true
		return
	}
	walk.findings.push(finding(rule, walk.options.file, detail, line))
}

function qualifiedName(attr: { name: string; prefix?: string }): string {
	return attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name
}

function attributeLine(element: Element, qname: string): number | undefined {
	const attrs = (
		element as { sourceCodeLocation?: { attrs?: Record<string, { startLine: number }> } }
	).sourceCodeLocation?.attrs
	return attrs?.[qname]?.startLine ?? attrs?.[qname.toLowerCase()]?.startLine ?? lineOf(element)
}

function elementNamespace(element: Element): 'html' | 'svg' | 'other' {
	if (element.namespaceURI === NS.HTML) return 'html'
	if (element.namespaceURI === NS.SVG) return 'svg'
	return 'other'
}

function checkElementName(
	walk: Walk,
	element: Element,
	ns: 'html' | 'svg' | 'other',
	tag: string,
): boolean {
	const line = lineOf(element)
	if (ns === 'other') {
		add(walk, 'element-namespace', `<${tag}> in namespace ${element.namespaceURI}`, line)
		return false
	}
	if (walk.options.mode === 'svg-file' && ns === 'html') {
		add(walk, 'element-namespace', `HTML element <${tag}> in an SVG file`, line)
		return false
	}
	if (walk.options.mode === 'svg-file' && tag === 'foreignObject') {
		add(walk, 'element-not-allowed', '<foreignObject> in an SVG file', line)
		return false
	}
	if ((ns === 'html' ? HTML_SET : SVG_SET).has(tag)) return true
	add(
		walk,
		FORBIDDEN_ELEMENT_MAP.get(tag) ?? 'element-not-allowed',
		`<${tag}> is not allowed${ns === 'svg' ? ' in SVG' : ''}${INSTEAD[tag] ?? ''}`,
		line,
	)
	return false
}

function checkTextOnly(walk: Walk, element: Element, tag: string) {
	for (const child of element.childNodes) {
		if (defaultTreeAdapter.isTextNode(child)) continue
		const what = defaultTreeAdapter.isCommentNode(child)
			? 'a comment'
			: defaultTreeAdapter.isElementNode(child)
				? `<${child.tagName}>`
				: 'a node'
		add(
			walk,
			'svg-text-only',
			`${what} inside SVG <${tag}>, which may only contain text`,
			lineOf(child) ?? lineOf(element),
		)
	}
}

function textOf(element: Element): string {
	let text = ''
	for (const child of element.childNodes)
		if (defaultTreeAdapter.isTextNode(child)) text += child.value
	return text
}

function runCss(
	walk: Walk,
	css: string,
	kind: 'stylesheet' | 'declarations',
	line: number | undefined,
) {
	const scan = scanCss(css, {
		file: walk.options.file,
		line,
		kind,
		packPrefix: walk.prefix,
		deadline: walk.deadline,
		findingsSoFar: walk.findings.length,
	})
	for (const found of scan.findings) walk.findings.push(found)
	if (walk.findings.length > MAX_FINDINGS_PER_FILE) walk.overflow = walk.aborted = true
	if (walk.primary) for (const ref of scan.refs) walk.refs.add(ref)
}

function checkStyleElement(walk: Walk, element: Element, ns: 'html' | 'svg') {
	if (ns === 'svg') checkTextOnly(walk, element, 'style')
	const first = element.childNodes.find((child) => defaultTreeAdapter.isTextNode(child))
	runCss(walk, textOf(element), 'stylesheet', lineOf(first) ?? lineOf(element))
}

function markerNumber(
	walk: Walk,
	kind: keyof FragmentMarkers,
	attribute: string,
	value: string,
	line?: number,
) {
	if (!/^\d{1,4}$/.test(value)) {
		add(walk, 'marker-invalid', `${attribute}="${value}" is not a number`, line)
		return
	}
	if (walk.primary) walk.markers[kind].push(Number(value))
}

function checkAttributeValue(
	walk: Walk,
	element: Element,
	ns: 'html' | 'svg',
	tag: string,
	qname: string,
	value: string,
	line: number | undefined,
) {
	if (qname === 'style') return runCss(walk, value, 'declarations', line)
	if (ns === 'svg' && SVG_PAINT_SET.has(qname))
		return runCss(walk, `${qname}:${value}`, 'declarations', line)

	const slot = URL_ATTRIBUTES[`${ns}:${tag} ${qname}`]
	if (slot) {
		const result = analyseUrl(value, slot, { packPrefix: walk.prefix })
		if (result.problem)
			add(walk, result.problem.rule, `<${tag} ${qname}>: ${result.problem.detail}`, line)
		else if (result.packPath !== undefined && walk.primary) walk.refs.add(result.packPath)
		return
	}

	const invalid = (expected: string) =>
		add(
			walk,
			'attribute-value-invalid',
			`<${tag} ${qname}="${value.slice(0, 60)}">: ${expected}`,
			line,
		)
	if (qname === 'xmlns') {
		const expected = ns === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE
		if (value !== expected) invalid(`must be ${expected}`)
		else if (ns === 'svg' && tag !== 'svg') invalid('only the svg element may declare a namespace')
	} else if (qname === 'xmlns:xlink') {
		if (value !== XLINK_NAMESPACE) invalid(`must be ${XLINK_NAMESPACE}`)
		else if (tag !== 'svg') invalid('only the svg element may declare a namespace')
	} else if (ns === 'html' && tag === 'a' && qname === 'target') {
		if (!LINK_TARGETS.includes(value)) invalid(`must be one of ${LINK_TARGETS.join(', ')}`)
	} else if (ns === 'html' && tag === 'a' && qname === 'rel') {
		const tokens = value.split(/\s+/).filter(Boolean)
		if (
			tokens.length === 0 ||
			tokens.some((token) => !LINK_REL_TOKENS.includes(token.toLowerCase()))
		) {
			invalid(`only ${LINK_REL_TOKENS.join(', ')}`)
		}
	} else if (ns === 'html' && tag === 'a' && qname === 'download') {
		if (/[/\\\u0000-\u001f]/.test(value)) invalid('a plain file name')
	} else if (ns === 'html' && tag === 'button' && qname === 'type') {
		if (!BUTTON_TYPES.includes(value)) invalid(`must be ${BUTTON_TYPES.join(', ')}`)
	} else if (ns === 'html' && tag === 'img' && qname === 'loading') {
		if (!IMG_LOADING.includes(value)) invalid(`one of ${IMG_LOADING.join(', ')}`)
	} else if (ns === 'html' && tag === 'img' && qname === 'decoding') {
		if (!IMG_DECODING.includes(value)) invalid(`one of ${IMG_DECODING.join(', ')}`)
	} else if (ns === 'html' && (qname === 'width' || qname === 'height') && tag === 'img') {
		if (!/^\d{1,5}(?:\.\d+)?%?$/.test(value)) invalid('a number')
	} else if (ns === 'html' && tag === 'ol' && qname === 'start') {
		if (!/^-?\d{1,9}$/.test(value)) invalid('an integer')
	} else if (qname === 'colspan' || qname === 'rowspan') {
		if (!/^\d{1,4}$/.test(value)) invalid('an integer')
	} else if (qname === MARKER_ATTRIBUTES.kopiertext) {
		markerNumber(walk, 'kopiertext', qname, value, line)
	} else if (qname === MARKER_ATTRIBUTES.interaktiv) {
		markerNumber(walk, 'interaktiv', qname, value, line)
	} else if (qname === MARKER_ATTRIBUTES.quiz) {
		markerNumber(walk, 'quiz', qname, value, line)
	} else if (qname === MARKER_ATTRIBUTES.video) {
		markerNumber(walk, 'video', qname, value, line)
	}
}

function isAttributeAllowed(ns: 'html' | 'svg', tag: string, qname: string): boolean {
	if (GLOBAL_ATTRIBUTE_SET.has(qname)) return true
	if (
		GLOBAL_ATTRIBUTE_PREFIXES.some(
			(prefix) => qname.startsWith(prefix) && qname.length > prefix.length,
		)
	)
		return true
	if (qname === 'xmlns') return true
	if (ns === 'html') return HTML_ELEMENT_ATTRIBUTE_MAP.get(tag)?.has(qname) ?? false
	if (qname === 'xmlns:xlink') return true
	if (SVG_ATTRIBUTE_SET.has(qname)) return true
	return (tag === 'use' || tag === 'image') && (qname === 'href' || qname === 'xlink:href')
}

function checkAttributes(walk: Walk, element: Element, ns: 'html' | 'svg', tag: string) {
	if (element.attrs.length > MAX_ATTRIBUTES_PER_ELEMENT) {
		add(
			walk,
			'attributes-too-many',
			`<${tag}> has ${element.attrs.length} attributes, at most ${MAX_ATTRIBUTES_PER_ELEMENT} are allowed`,
			lineOf(element),
		)
		return
	}
	for (const attr of element.attrs) {
		const qname = qualifiedName(attr)
		const lower = qname.toLowerCase()
		const line = attributeLine(element, qname)
		if (
			/^on/.test(lower.slice(lower.lastIndexOf(':') + 1)) ||
			/^on/.test(attr.name.toLowerCase())
		) {
			add(
				walk,
				'attribute-event-handler',
				`<${tag} ${JSON.stringify(qname)}> is an event handler`,
				line,
			)
			continue
		}
		if (!ATTRIBUTE_NAME.test(qname)) {
			add(
				walk,
				'attribute-name-invalid',
				`attribute name ${JSON.stringify(qname)} on <${tag}>`,
				line,
			)
			continue
		}
		if (FORBIDDEN_ATTRIBUTE_SET.has(lower)) {
			add(walk, 'attribute-forbidden', `<${tag} ${qname}> loads, submits or embeds`, line)
			continue
		}
		if (!isAttributeAllowed(ns, tag, qname)) {
			add(walk, 'attribute-not-allowed', `<${tag} ${qname}> is not on the allowlist`, line)
			continue
		}
		checkAttributeValue(walk, element, ns, tag, qname, attr.value, line)
	}
}

function visitElement(walk: Walk, element: Element) {
	const ns = elementNamespace(element)
	const tag = element.tagName
	if (!checkElementName(walk, element, ns, tag) || ns === 'other') {
		// Still look at the attributes of a rejected element: the report then lists everything wrong with it.
		if (ns !== 'other') checkAttributes(walk, element, ns, tag)
		return
	}
	if (ns === 'svg' && SVG_TEXT_ONLY.has(tag) && tag !== 'style') checkTextOnly(walk, element, tag)
	if (tag === 'style') checkStyleElement(walk, element, ns)
	checkAttributes(walk, element, ns, tag)
	if (ns === 'html' && tag === 'a') checkDownload(walk, element)
}

/** `download` is for files of the pack. On any other link it would save a foreign file under a name of the author's choice. */
function checkDownload(walk: Walk, element: Element) {
	if (!element.attrs.some((attr) => attr.name === 'download' && !attr.prefix)) return
	const href = element.attrs.find((attr) => attr.name === 'href' && !attr.prefix)?.value
	const target = href === undefined ? null : analyseUrl(href, 'link', { packPrefix: walk.prefix })
	if (target?.problem === null && target.packPath !== undefined) return
	add(
		walk,
		'link-download-external',
		'download only works on a link to a file of the course (docs/…); remove `download` from this link',
		attributeLine(element, 'download'),
	)
}

function visitComment(walk: Walk, comment: Tree.CommentNode) {
	// Only `<` matters: a comment cannot contain its own end, and an abrupt `>` shows up as an unstable serialisation.
	if (comment.data.includes('<')) {
		add(
			walk,
			'comment-markup',
			`comment contains markup: ${JSON.stringify(comment.data.slice(0, 60))}`,
			lineOf(comment),
		)
	}
}

/** Walks the tree in document order, without recursion (depth is attacker controlled). */
function walkTree(walk: Walk, root: ParentNode) {
	const stack: { node: Tree.Node; depth: number }[] = []
	const push = (parent: ParentNode, depth: number) => {
		const children =
			defaultTreeAdapter.isElementNode(parent) &&
			defaultTreeAdapter.getTagName(parent) === 'template'
				? [
						...parent.childNodes,
						...defaultTreeAdapter.getTemplateContent(parent as Tree.Template).childNodes,
					]
				: parent.childNodes
		for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i], depth })
	}
	push(root, 1)
	while (stack.length > 0) {
		const { node, depth } = stack.pop()!
		if (defaultTreeAdapter.isCommentNode(node)) {
			visitComment(walk, node)
			continue
		}
		if (!defaultTreeAdapter.isElementNode(node)) continue
		if (depth > MAX_FRAGMENT_DEPTH) {
			add(
				walk,
				'fragment-too-deep',
				`more than ${MAX_FRAGMENT_DEPTH} nested elements`,
				lineOf(node),
			)
			walk.aborted = true
			return
		}
		if (performance.now() > walk.deadline) {
			add(walk, 'time-budget', 'the check ran out of time on this fragment', lineOf(node))
			walk.aborted = true
			return
		}
		if (++walk.elements > MAX_FRAGMENT_ELEMENTS) {
			add(
				walk,
				'fragment-too-many-elements',
				`more than ${MAX_FRAGMENT_ELEMENTS} elements`,
				lineOf(node),
			)
			walk.aborted = true
			return
		}
		visitElement(walk, node)
		if (walk.aborted) return
		push(node, depth + 1)
	}
}

/** Canonical description of a tree, for comparing the tree before and after serialisation. */
export function signature(root: ParentNode): string {
	const out: string[] = []
	const stack: (Tree.Node | string)[] = [...root.childNodes].reverse()
	while (stack.length > 0) {
		const node = stack.pop()!
		if (typeof node === 'string') {
			out.push(node)
		} else if (defaultTreeAdapter.isTextNode(node)) {
			out.push(`T${JSON.stringify(node.value)}`)
		} else if (defaultTreeAdapter.isCommentNode(node)) {
			out.push(`C${JSON.stringify(node.data)}`)
		} else if (defaultTreeAdapter.isElementNode(node)) {
			const attrs = node.attrs.map(
				(a) => `${a.namespace ?? ''}|${a.prefix ?? ''}|${a.name}=${JSON.stringify(a.value)}`,
			)
			out.push(`<${node.namespaceURI}|${node.tagName} ${attrs.join(' ')}>`)
			stack.push('</>')
			const children =
				node.tagName === 'template'
					? [
							...node.childNodes,
							...defaultTreeAdapter.getTemplateContent(node as Tree.Template).childNodes,
						]
					: node.childNodes
			for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
		}
	}
	return out.join('\n')
}

function parse(html: string, scriptingEnabled: boolean): Tree.DocumentFragment {
	const context = defaultTreeAdapter.createElement('div', NS.HTML, [])
	return parseFragment(context, html, { sourceCodeLocationInfo: true, scriptingEnabled })
}

function newWalk(
	options: FragmentOptions,
	primary: boolean,
	deadline: number,
	shared?: Walk,
): Walk {
	return {
		deadline,
		options,
		prefix: options.course === null ? null : `/board-content/${options.course}/`,
		findings: [],
		refs: shared?.refs ?? new Set(),
		markers: shared?.markers ?? { kopiertext: [], interaktiv: [], quiz: [], video: [] },
		primary,
		elements: 0,
		aborted: false,
		overflow: false,
	}
}

/**
 * Looks at the raw text before the parser sees it, in one linear pass, for the shapes of input on which the parser
 * itself is slow: too many tags (every element and comment costs time and memory) and a start or end tag with a flood
 * of attributes (parse5 compares each new attribute with all earlier ones). It follows the tag syntax of the HTML
 * tokenizer closely enough for that; a mismatch can only let a slow tag through to the parser, never reject a good one
 * (a tag with more than `MAX_ATTRIBUTES_PER_ELEMENT` attributes is rejected by the tree walk anyway).
 */
export function prescan(html: string, options: Pick<FragmentOptions, 'file'>): Finding[] {
	const lineAt = makeLineAt(html)
	const findings: Finding[] = []
	const length = html.length
	let openers = 0
	let i = html.indexOf('<')
	while (i !== -1) {
		if (++openers > MAX_FRAGMENT_TAG_OPENERS) {
			findings.push(
				finding(
					'fragment-too-many-tags',
					options.file,
					`more than ${MAX_FRAGMENT_TAG_OPENERS} tags and comments`,
					lineAt(i),
				),
			)
			return findings
		}
		if (html.startsWith('<!--', i)) {
			const end = html.indexOf('-->', i + 4)
			if (end === -1) break
			i = html.indexOf('<', end + 3)
			continue
		}
		let j = i + 1
		if (html[j] === '/') j++
		if (!/[A-Za-z]/.test(html[j] ?? '')) {
			i = html.indexOf('<', i + 1)
			continue
		}
		while (j < length && !/[\t\n\f\r />]/.test(html[j])) j++
		let attributes = 0
		for (;;) {
			while (j < length && /[\t\n\f\r /]/.test(html[j])) j++
			if (j >= length || html[j] === '>') break
			attributes++
			// Attribute name: a leading `=` belongs to the name.
			j++
			while (j < length && !/[\t\n\f\r />=]/.test(html[j])) j++
			while (j < length && /[\t\n\f\r]/.test(html[j])) j++
			if (html[j] !== '=') continue
			j++
			while (j < length && /[\t\n\f\r]/.test(html[j])) j++
			const quote = html[j]
			if (quote === '"' || quote === "'") {
				const end = html.indexOf(quote, j + 1)
				j = end === -1 ? length : end + 1
			} else {
				while (j < length && !/[\t\n\f\r >]/.test(html[j])) j++
			}
		}
		if (attributes > MAX_ATTRIBUTES_PER_ELEMENT) {
			findings.push(
				finding(
					'attributes-too-many',
					options.file,
					`a tag has ${attributes} attributes, at most ${MAX_ATTRIBUTES_PER_ELEMENT} are allowed`,
					lineAt(i),
				),
			)
			return findings
		}
		i = html.indexOf('<', j)
	}
	return findings
}

/** At most `MAX_FINDINGS_PER_FILE`, then one `too-many-findings`. */
function capFindings(findings: Finding[], file: string, overflow: boolean): Finding[] {
	const rest = findings.filter((f) => f.rule !== 'too-many-findings')
	if (!overflow && rest.length === findings.length && rest.length <= MAX_FINDINGS_PER_FILE)
		return rest
	return [
		...rest.slice(0, MAX_FINDINGS_PER_FILE),
		finding('too-many-findings', file, `more than ${MAX_FINDINGS_PER_FILE} findings`),
	]
}

export function checkFragment(html: string, options: FragmentOptions): FragmentResult {
	const deadline = performance.now() + (options.maxMs ?? DEFAULT_CHECK_MS)
	const empty: FragmentResult = {
		findings: [],
		serialized: '',
		refs: [],
		markers: { kopiertext: [], interaktiv: [], quiz: [], video: [] },
	}
	if (Buffer.byteLength(html) > MAX_FRAGMENT_BYTES) {
		return {
			...empty,
			findings: [
				finding('fragment-too-large', options.file, `more than ${MAX_FRAGMENT_BYTES} bytes`),
			],
		}
	}
	try {
		const early = prescan(html, options)
		if (early.length > 0) return { ...empty, findings: early }

		const primary = newWalk(options, true, deadline)
		const tree = parse(html, true)
		walkTree(primary, tree)
		const findings = [...primary.findings]
		if (primary.aborted) {
			return { ...empty, findings: capFindings(findings, options.file, primary.overflow) }
		}
		if (performance.now() > deadline) {
			return {
				...empty,
				findings: [
					...findings,
					finding('time-budget', options.file, 'the check ran out of time on this fragment'),
				],
			}
		}

		// The same text as the parser reads it with scripting disabled: only the findings are used.
		const secondary = newWalk(options, false, deadline, primary)
		walkTree(secondary, parse(html, false))
		findings.push(...secondary.findings)

		const serialized = serialize(tree)
		if (signature(parse(serialized, true)) !== signature(tree)) {
			findings.push(
				finding(
					'serialization-unstable',
					options.file,
					'the tree changes when its serialisation is parsed again',
				),
			)
		}
		if (options.mode === 'svg-file') checkSvgRoot(tree, options, findings)

		const seen = new Set<string>()
		const unique = findings.filter((f) => {
			const key = `${f.rule}|${f.line ?? ''}|${f.detail}`
			if (seen.has(key)) return false
			seen.add(key)
			return true
		})
		return {
			findings: capFindings(unique, options.file, primary.overflow || secondary.overflow),
			serialized,
			refs: [...primary.refs].sort(),
			markers: primary.markers,
		}
	} catch (error) {
		return {
			...empty,
			findings: [
				finding(
					'fragment-parse-failed',
					options.file,
					`could not be checked: ${(error as Error).message}`,
				),
			],
		}
	}
}

/** An SVG file must be exactly one `svg` element (comments and whitespace aside). */
function checkSvgRoot(tree: Tree.DocumentFragment, options: FragmentOptions, findings: Finding[]) {
	const roots = tree.childNodes.filter((node) => defaultTreeAdapter.isElementNode(node))
	const ok = roots.length === 1 && roots[0].tagName === 'svg' && roots[0].namespaceURI === NS.SVG
	const text = tree.childNodes.some(
		(node) => defaultTreeAdapter.isTextNode(node) && node.value.trim() !== '',
	)
	if (!ok || text) {
		findings.push(
			finding(
				'svg-file-structure',
				options.file,
				'an SVG file must consist of exactly one <svg> element',
			),
		)
	}
}
