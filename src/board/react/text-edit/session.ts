import { t } from '../../../i18n'
import { SLIDE_TEXT_MAX_CHARS } from '../../../../server/board/slide-text'
import { allTextNodes, sameVisibleText, type BlockModel, type TextBlock } from './blocks'
import {
	hasNewOverflow,
	leavesSlide,
	overflowMap,
	slideRootOf,
	TE_BLOCK,
	TE_EDITED,
	TE_EDITING,
	type TextLayer,
} from './overlay'

/**
 * Editing the text of one slide: the text blocks of the shown slide get a hover outline, a click puts one block into
 * editing (`contenteditable` on that block only), Enter or a click outside saves, Escape discards. Plain text only:
 * line breaks, formatting, rich paste and drag and drop of content are blocked.
 *
 * The inline structure of a block (its `b`, `span` and so on) never changes by an edit. If the browser changed it while
 * typing, the original structure is put back from a copy taken when editing started and the texts go back into it. Saving
 * reads the text nodes the block had, in order; a node that no longer exists counts as empty, text in a node the browser
 * created is added to the node before it, so nothing typed is lost.
 *
 * Pointer events are enabled only on the text blocks (`data-te-block`) and end in the shadow root, so the board starts
 * no tool, selection or pan from them. `dispose` restores everything: attributes, listeners, `contenteditable`.
 */

export const MSG_OVERFLOW = t('The text runs over the edge.', 'Der Text läuft über den Rand.')
export const MSG_TOO_LONG = t('The text is too long.', 'Der Text ist zu lang.')
export const MSG_NOT_SAVED = t('Not saved.', 'Nicht gespeichert.')
export const RESTORE_LABEL = t('Restore original', 'Original wiederherstellen')

export interface SessionHost {
	/** Saves the new texts of a block (removes the override if they equal the original). May throw. */
	save(block: TextBlock, texts: string[]): void
	/** Removes the override of a block (restore original). */
	restore(index: number): void
	/** The slide changed (text edited): measure overflow again. */
	measure(): void
}

interface Current {
	block: TextBlock
	/** copy of the block before editing, for restoring the structure */
	snapshot: HTMLElement
	/** position of each tracked text node among all text nodes of the block */
	positions: number[]
	/** number of all text nodes of the block before editing (also blank ones between inline elements) */
	nodeCount: number
	skeleton: string
	/** texts of the tracked nodes before editing */
	before: string[]
	/** what overflowed before the first keystroke: only more overflow than that is the edit's doing */
	baseline: Map<Element, number>
	cleanup: () => void
}

/** Tag structure of an element without its text, to see whether the browser changed it. */
export function skeleton(el: Element): string {
	let out = ''
	for (const child of el.children) out += `<${child.localName}>${skeleton(child)}</>`
	return out
}

/**
 * New texts of the tracked nodes. Nodes that are no longer in the block read as empty; text in nodes the browser added
 * is appended to the tracked node before it (or prefixed to the first one after it).
 */
export function readTexts(el: HTMLElement, tracked: readonly Text[]): string[] {
	const index = new Map(tracked.map((n, i) => [n, i]))
	const out = tracked.map(() => '')
	let last = -1
	let pending = ''
	for (const node of allTextNodes(el)) {
		const i = index.get(node)
		if (i !== undefined) {
			out[i] = pending + node.data
			pending = ''
			last = i
		} else if (last >= 0) out[last] += node.data
		else pending += node.data
	}
	if (pending && out.length > 0) out[0] = pending + out[0]
	return out
}

const supportsPlaintextOnly = (() => {
	let cached: boolean | undefined
	return () => {
		if (cached === undefined) {
			try {
				const el = document.createElement('div')
				el.setAttribute('contenteditable', 'plaintext-only')
				cached =
					(el as HTMLElement & { contentEditable: string }).contentEditable === 'plaintext-only'
			} catch {
				cached = false
			}
		}
		return cached
	}
})()

const BLOCKED_INPUT =
	/^(insertParagraph|insertLineBreak|insertFromDrop|deleteByDrag|insertFromYank|historyUndo|historyRedo|insertOrderedList|insertUnorderedList|insertHorizontalRule|insertLink|insertFromPasteAsQuotation|insertTranspose)$/

export class EditSession {
	private readonly root: ShadowRoot
	private readonly model: BlockModel
	private readonly layer: TextLayer
	private readonly host: SessionHost
	private current: Current | null = null
	private readonly stopEvents: (() => void)[] = []
	private disposed = false

	constructor(root: ShadowRoot, model: BlockModel, layer: TextLayer, host: SessionHost) {
		this.root = root
		this.model = model
		this.layer = layer
		this.host = host
		for (const block of model.blocks) block.el.setAttribute(TE_BLOCK, '')

		// Ends in the shadow root: no board tool, selection rectangle, pan or text creation from a block or control.
		const stop = (e: Event) => {
			const target = e.target instanceof Element ? e.target : null
			if (!target) return
			if (e.type !== 'dblclick' && (e as MouseEvent).button > 0) return
			if (target.closest(`[${TE_BLOCK}], [data-te-ui]`)) e.stopPropagation()
		}
		for (const type of ['pointerdown', 'mousedown', 'dblclick'] as const) {
			root.addEventListener(type, stop)
			this.stopEvents.push(() => root.removeEventListener(type, stop))
		}
		const onClick = (e: Event) => {
			const target = e.target instanceof Element ? e.target : null
			const el = target?.closest<HTMLElement>(`[${TE_BLOCK}]`)
			if (!el || target?.closest('[data-te-ui]')) return
			const block = this.model.blocks.find((b) => b.el === el)
			if (!block || this.current?.block === block) return
			e.stopPropagation()
			this.start(block, e as MouseEvent)
		}
		root.addEventListener('click', onClick)
		this.stopEvents.push(() => root.removeEventListener('click', onClick))
		// A press anywhere outside the block being edited saves it (the board stops some events before they bubble).
		const onOutside = (e: Event) => {
			const cur = this.current
			if (!cur) return
			const path = e.composedPath()
			if (path.includes(cur.block.el)) return
			if (path.some((n) => n instanceof Element && n.hasAttribute('data-te-ui'))) return
			this.finish(true)
		}
		document.addEventListener('pointerdown', onOutside, true)
		this.stopEvents.push(() => document.removeEventListener('pointerdown', onOutside, true))
	}

	/** Marks the blocks that show an override and offers the restore control on them. */
	refresh(applied: readonly number[]): void {
		const shown = new Set(applied)
		const edited: TextBlock[] = []
		for (const block of this.model.blocks) {
			if (shown.has(block.index)) {
				block.el.setAttribute(TE_EDITED, '')
				edited.push(block)
			} else block.el.removeAttribute(TE_EDITED)
		}
		this.layer.setRestoreButtons(edited, RESTORE_LABEL, (index) => this.host.restore(index))
	}

	get editing(): boolean {
		return this.current !== null
	}

	private start(block: TextBlock, click: MouseEvent): void {
		if (this.current) this.finish(true)
		const { el } = block
		const all = allTextNodes(el)
		const current: Current = {
			block,
			snapshot: el.cloneNode(true) as HTMLElement,
			positions: block.nodes.map((n) => all.indexOf(n)),
			nodeCount: all.length,
			skeleton: skeleton(el),
			before: block.nodes.map((n) => n.data),
			baseline: overflowMap(slideRootOf(this.root)),
			cleanup: () => {},
		}
		this.current = current
		block.editing = true
		el.setAttribute(TE_EDITING, '')
		el.setAttribute('contenteditable', supportsPlaintextOnly() ? 'plaintext-only' : 'true')
		el.setAttribute('spellcheck', 'false')
		el.focus({ preventScroll: true })
		this.placeCaret(el, click)

		const on = <E extends Event>(type: string, handler: (e: E) => void) => {
			el.addEventListener(type, handler as EventListener)
			return () => el.removeEventListener(type, handler as EventListener)
		}
		const cleanups = [
			// Keys belong to the text: the board must not see them (space pans, letters pick tools).
			on<KeyboardEvent>('keydown', (e) => {
				e.stopPropagation()
				if (e.isComposing || e.keyCode === 229) return
				if (e.key === 'Enter') {
					e.preventDefault()
					this.finish(true)
				} else if (e.key === 'Escape') {
					e.preventDefault()
					this.finish(false)
				} else if (e.key === 'Tab') {
					e.preventDefault()
					this.finish(true)
				}
			}),
			on<KeyboardEvent>('keyup', (e) => e.stopPropagation()),
			on<InputEvent>('beforeinput', (e) => {
				if (BLOCKED_INPUT.test(e.inputType) || e.inputType.startsWith('format')) e.preventDefault()
				if (e.inputType === 'insertFromPaste') e.preventDefault()
			}),
			on<ClipboardEvent>('paste', (e) => {
				e.preventDefault()
				e.stopPropagation()
				const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\s*[\r\n]+\s*/g, ' ')
				if (text) this.insertText(text)
			}),
			on<ClipboardEvent>('copy', (e) => e.stopPropagation()),
			on<ClipboardEvent>('cut', (e) => e.stopPropagation()),
			on<DragEvent>('dragstart', (e) => e.preventDefault()),
			on<DragEvent>('dragover', (e) => {
				e.preventDefault()
				e.stopPropagation()
			}),
			on<DragEvent>('drop', (e) => {
				e.preventDefault()
				e.stopPropagation()
			}),
			on<Event>('input', () => this.onInput()),
			on<FocusEvent>('focusout', () => {
				// Focus left the block (another window, the tab): save what is there.
				queueMicrotask(() => {
					if (this.current === current && !this.disposed) this.finish(true)
				})
			}),
		]
		current.cleanup = () => cleanups.forEach((fn) => fn())
		this.onInput()
	}

	private placeCaret(el: HTMLElement, click: MouseEvent): void {
		try {
			const selection = window.getSelection()
			if (!selection) return
			let range: Range | null = null
			const doc = document as Document & {
				caretPositionFromPoint?: (
					x: number,
					y: number,
					options?: { shadowRoots: ShadowRoot[] },
				) => { offsetNode: Node; offset: number } | null
				caretRangeFromPoint?: (x: number, y: number) => Range | null
			}
			if (click.clientX || click.clientY) {
				const pos = doc.caretPositionFromPoint?.(click.clientX, click.clientY, {
					shadowRoots: [this.root],
				})
				if (pos && el.contains(pos.offsetNode)) {
					range = document.createRange()
					range.setStart(pos.offsetNode, pos.offset)
				} else {
					const r = doc.caretRangeFromPoint?.(click.clientX, click.clientY)
					if (r && el.contains(r.startContainer)) range = r
				}
			}
			if (!range) {
				range = document.createRange()
				range.selectNodeContents(el)
				range.collapse(false)
			}
			range.collapse(true)
			selection.removeAllRanges()
			selection.addRange(range)
		} catch {
			// no caret control (old browser, no layout): the browser's own caret stays
		}
	}

	private insertText(text: string): void {
		if (document.execCommand?.('insertText', false, text)) return
		const selection = window.getSelection()
		if (!selection || selection.rangeCount === 0) return
		const range = selection.getRangeAt(0)
		range.deleteContents()
		const node = document.createTextNode(text)
		range.insertNode(node)
		range.setStartAfter(node)
		range.collapse(true)
		selection.removeAllRanges()
		selection.addRange(range)
		this.onInput()
	}

	private onInput(): void {
		const cur = this.current
		if (!cur) return
		const slide = slideRootOf(this.root)
		const over =
			leavesSlide(cur.block.el, slide) || hasNewOverflow(cur.baseline, overflowMap(slide))
		this.layer.setWarning(over ? cur.block.el : null, MSG_OVERFLOW)
	}

	/** Ends editing; saves the text if `save`, else puts the text from before editing back. */
	finish(save: boolean): void {
		const cur = this.current
		if (!cur) return
		this.current = null
		cur.cleanup()
		const { block } = cur
		const { el } = block
		el.removeAttribute('contenteditable')
		el.removeAttribute('spellcheck')
		el.removeAttribute(TE_EDITING)
		this.layer.setWarning(null)
		block.editing = false
		if (!el.isConnected) return
		const typed = readTexts(el, block.nodes)
		const changedStructure =
			skeleton(el) !== cur.skeleton ||
			block.nodes.some((n) => !el.contains(n)) ||
			allTextNodes(el).length !== cur.nodeCount
		if (changedStructure) this.restoreStructure(cur)
		const texts = save ? typed.map((t) => t.slice(0, SLIDE_TEXT_MAX_CHARS)) : cur.before
		block.nodes.forEach((node, i) => {
			if (node.data !== texts[i]) node.data = texts[i]
		})
		if (save && !sameVisibleText(texts, cur.before)) {
			try {
				this.host.save(block, texts)
			} catch {
				block.nodes.forEach((node, i) => (node.data = cur.before[i]))
				this.layer.setWarning(el, MSG_NOT_SAVED)
				window.setTimeout(() => this.layer.setWarning(null), 3000)
			}
		}
		this.host.measure()
	}

	/** Puts the tag structure from before editing back; the tracked text nodes are then the ones of the copy. */
	private restoreStructure(cur: Current): void {
		const { block } = cur
		const copy = cur.snapshot.cloneNode(true) as HTMLElement
		block.el.replaceChildren(...copy.childNodes)
		const all = allTextNodes(block.el)
		block.nodes = cur.positions.map((p) => all[p])
	}

	dispose(): void {
		if (this.disposed) return
		this.finish(true)
		this.disposed = true
		this.layer.setRestoreButtons([], RESTORE_LABEL, () => {})
		this.layer.setWarning(null)
		for (const stop of this.stopEvents) stop()
		this.stopEvents.length = 0
		for (const block of this.model.blocks) {
			block.el.removeAttribute(TE_BLOCK)
			block.el.removeAttribute(TE_EDITED)
			block.el.removeAttribute(TE_EDITING)
		}
	}
}
