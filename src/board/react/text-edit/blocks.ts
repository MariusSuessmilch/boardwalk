import {
	SLIDE_TEXT_MAX_CHARS,
	SLIDE_TEXT_MAX_STRINGS,
	slideTextKey,
} from '../../../../server/board/slide-text'
import type { SlideTextOverride } from '../../sync/slide-texts'

/**
 * Text blocks of an imported slide and how stored overrides are applied to them.
 *
 * A TEXT BLOCK is an element of the slide fragment that
 *  - has no ancestor that is a text block (the outermost element wins),
 *  - contains only text and inline formatting: its descendants are all in INLINE_TAGS (b i em strong span code br s mark
 *    q wbr), so no image, link, list, table or other block element,
 *  - has visible text (at least one text node with something other than white space) in at most MAX_STRINGS text nodes of
 *    at most MAX_CHARS characters each (the limits of an override on the server),
 *  - is not inside or part of an excluded area: a quiz area (`data-quiz`), an interactive area (`data-interaktiv`), a
 *    copy text field (`data-kopiertext`, its text is what the copy button copies and must stay equal to the file), an
 *    `svg`, `style`, `script`, `template` or an element with the `hidden` attribute.
 *
 * Text directly inside an element that mixes text with block elements (`<div>Text <div>…</div></div>`) belongs to no
 * block and cannot be edited.
 *
 * The BLOCK INDEX is the position of the block among the blocks of the slide in document order. The override key is
 * `<frame id>#<index>`. An override stores a hash of the block's original text; it applies only while the block still
 * has that hash, so a slide that was imported again with other text never shows a wrong override.
 *
 * Overrides reach the page only as the `data` of existing text nodes. Nothing here parses stored text as markup.
 */

export const INLINE_TAGS: ReadonlySet<string> = new Set([
	'b',
	'i',
	'em',
	'strong',
	'span',
	'code',
	'br',
	's',
	'mark',
	'q',
	'wbr',
	'small',
	'sub',
	'sup',
])

const SKIPPED_TAGS: ReadonlySet<string> = new Set([
	'svg',
	'style',
	'script',
	'template',
	'noscript',
	'link',
	'meta',
	'title',
])

/** Areas whose text is not editable. */
export const EXCLUDED_SELECTOR = '[data-quiz], [data-interaktiv], [data-kopiertext]'

const HTML_NS = 'http://www.w3.org/1999/xhtml'

export interface TextBlock {
	/** position among the text blocks of the slide */
	index: number
	el: HTMLElement
	/** the text nodes with visible text, in document order (the nodes an override replaces) */
	nodes: Text[]
	/** their data when the model was built */
	original: string[]
	/** hash of `original` */
	hash: string
	/** a person is editing this block: remote overrides are not applied to it */
	editing: boolean
}

export interface BlockModel {
	blocks: TextBlock[]
	/** at least one block shows an override */
	dirty: boolean
}

/** 53-bit string hash (cyrb53), lower-case hex. Not cryptographic: it only tells whether the original text changed. */
export function hashTexts(texts: readonly string[]): string {
	const input = `${texts.length}\u0001${texts.join('\u0000')}`
	let h1 = 0xdeadbeef
	let h2 = 0x41c6ce57
	for (let i = 0; i < input.length; i++) {
		const ch = input.charCodeAt(i)
		h1 = Math.imul(h1 ^ ch, 2654435761)
		h2 = Math.imul(h2 ^ ch, 1597334677)
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

const isHtmlElement = (node: Node): node is HTMLElement =>
	node.nodeType === Node.ELEMENT_NODE && (node as Element).namespaceURI === HTML_NS

const hasText = (node: Text) => node.data.trim() !== ''

/** All text nodes below `el` in document order, also those with only white space. */
export function allTextNodes(el: Node): Text[] {
	const out: Text[] = []
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
	for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text)
	return out
}

/** `el` contains only text and inline formatting (recursively), nothing excluded. */
function onlyInline(el: Element): boolean {
	for (const child of el.childNodes) {
		if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.COMMENT_NODE) continue
		if (!isHtmlElement(child)) return false
		if (!INLINE_TAGS.has(child.localName) || child.hidden || child.matches(EXCLUDED_SELECTOR)) {
			return false
		}
		if (!onlyInline(child)) return false
	}
	return true
}

/** Text nodes of an inline-only element if it is an editable block, else `null`. */
function blockNodes(el: HTMLElement): Text[] | null {
	if (el.localName === 'br' || el.localName === 'wbr') return null
	const nodes = allTextNodes(el).filter(hasText)
	if (nodes.length === 0 || nodes.length > SLIDE_TEXT_MAX_STRINGS) return null
	if (nodes.some((n) => n.data.length > SLIDE_TEXT_MAX_CHARS)) return null
	return nodes
}

/** Finds the text blocks below `container` (a shadow root or an element), in document order. */
export function findTextBlocks(container: ParentNode): { el: HTMLElement; nodes: Text[] }[] {
	const found: { el: HTMLElement; nodes: Text[] }[] = []
	const visit = (parent: ParentNode) => {
		for (const child of parent.children) {
			if (!isHtmlElement(child)) continue
			if (SKIPPED_TAGS.has(child.localName) || child.hidden || child.matches(EXCLUDED_SELECTOR)) {
				continue
			}
			if (!onlyInline(child)) {
				visit(child)
				continue
			}
			// Only text and inline formatting: the whole element is one block or nothing (never split into its parts).
			const nodes = blockNodes(child)
			if (nodes) found.push({ el: child, nodes })
		}
	}
	visit(container)
	return found
}

// --- model per shadow root ----------------------------------------------------------------------------------------

const models = new WeakMap<ParentNode, BlockModel>()

/** The model of a slide, or `undefined` if none was built yet (nothing is scanned). */
export const peekModel = (root: ParentNode): BlockModel | undefined => models.get(root)

/** The model of a slide; built on first use from the pristine fragment. Call `dropModel` when the HTML is replaced. */
export function getModel(root: ParentNode): BlockModel {
	let model = models.get(root)
	if (!model) {
		model = {
			blocks: findTextBlocks(root).map(({ el, nodes }, index) => {
				const original = nodes.map((n) => n.data)
				return { index, el, nodes, original, hash: hashTexts(original), editing: false }
			}),
			dirty: false,
		}
		models.set(root, model)
	}
	return model
}

export function dropModel(root: ParentNode): void {
	models.delete(root)
}

// --- applying -----------------------------------------------------------------------------------------------------

export interface ApplyResult {
	/** block indexes that show an override */
	applied: number[]
	/** overrides that no longer belong to a block (hash differs or no such block) */
	outdated: SlideTextOverride[]
}

/** Text of an override for a block: the stored strings, a missing one stays original. */
const wanted = (block: TextBlock, texte: readonly string[]): string[] =>
	block.original.map((text, i) => texte[i] ?? text)

/**
 * Shows the overrides of one slide: a block whose hash equals the stored one gets the stored strings as the `data` of
 * its text nodes (in order; a missing string keeps the original, an extra one is ignored); every other block shows its
 * original text. An override that does not match counts as outdated. Blocks that are being edited are left alone.
 * Without a model and without overrides nothing is scanned.
 */
export function applySlideTexts(
	root: ParentNode,
	overrides: readonly SlideTextOverride[],
): ApplyResult {
	const model = overrides.length === 0 ? peekModel(root) : getModel(root)
	if (!model) return { applied: [], outdated: [] }
	const byIndex = new Map(overrides.map((o) => [o.index, o]))
	const applied: number[] = []
	const outdated: SlideTextOverride[] = []
	for (const override of overrides) {
		const block = model.blocks[override.index]
		if (!block || block.hash !== override.entry.original) outdated.push(override)
	}
	for (const block of model.blocks) {
		if (block.editing) continue
		const override = byIndex.get(block.index)
		const match = override && override.entry.original === block.hash ? override : undefined
		const texts = match ? wanted(block, match.entry.texte) : block.original
		block.nodes.forEach((node, i) => {
			if (node.data !== texts[i]) node.data = texts[i]
		})
		if (match) applied.push(block.index)
	}
	model.dirty = applied.length > 0
	return { applied, outdated }
}

/** Override key of a block of a frame. */
export const blockKey = (frameId: string, block: Pick<TextBlock, 'index'>) =>
	slideTextKey(frameId, block.index)

/** Visible text of a block, for the list of changed texts. */
export const blockText = (texts: readonly string[]) => texts.join('').replace(/\s+/g, ' ').trim()

/** Both sides without differences in white space (what the eye sees). */
export const sameVisibleText = (a: readonly string[], b: readonly string[]) =>
	a.length === b.length &&
	a.every((t, i) => t.replace(/\s+/g, ' ').trim() === b[i].replace(/\s+/g, ' ').trim())
