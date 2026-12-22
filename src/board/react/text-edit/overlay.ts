import type { ZoomSource } from '../copy-buttons'
import type { TextBlock } from './blocks'

/**
 * The part of text editing that is drawn into the shadow root of a slide: a style sheet (hover outline, marker of an
 * edited block), a layer above the slide for the small controls (restore, warning, marker) and the overflow
 * measurement. Everything here is removed again by `dispose`.
 *
 * Sizes of the controls are in screen pixels: `--te-s` (slide px per screen px) is set on the host from the zoom of the
 * camera, like the copy buttons do (`--kt-s`). The layer takes no pointer events itself, only its controls do, and their
 * pointer events end in the shadow root so the board starts no tool, selection or pan from them.
 */

export const TE_STYLE = 'data-te-style'
export const TE_LAYER = 'data-te-layer'
export const TE_BLOCK = 'data-te-block'
export const TE_EDITED = 'data-te-edited'
export const TE_EDITING = 'data-te-editing'

/** Highest slide px per screen px (the controls shrink on screen when the slide is zoomed out far, like copy buttons). */
export const TE_MAX_SCALE = 1.6

const ACCENT = 'var(--module-accent, #3d7beb)'

const CSS = `
[${TE_BLOCK}] {
	pointer-events: auto !important;
	cursor: text;
}
[${TE_BLOCK}]:hover {
	outline: calc(2px * var(--te-s, 1)) solid ${ACCENT};
	outline-offset: calc(2px * var(--te-s, 1));
}
[${TE_EDITED}] {
	box-shadow: calc(-5px * var(--te-s, 1)) 0 0 0 ${ACCENT};
}
[${TE_EDITING}] {
	/* blue with a light halo: visible on dark and on light slide areas alike */
	outline: calc(3px * var(--te-s, 1)) solid var(--board-teal, #3d7beb) !important;
	outline-offset: calc(2px * var(--te-s, 1));
	box-shadow: 0 0 0 calc(7px * var(--te-s, 1)) rgb(255 255 255 / 0.6) !important;
	cursor: text;
	-webkit-user-select: text;
	user-select: text;
}
[${TE_LAYER}] {
	position: absolute;
	left: 0;
	top: 0;
	width: 100%;
	height: 100%;
	pointer-events: none;
	z-index: 50;
	font-family: var(--board-font);
	font-style: normal;
	font-weight: 500;
	letter-spacing: normal;
	line-height: 1.2;
	text-align: left;
	text-transform: none;
	white-space: nowrap;
}
[${TE_LAYER}] [data-te-ui] {
	position: absolute;
	box-sizing: border-box;
	display: inline-flex;
	align-items: center;
	gap: calc(6px * var(--te-s, 1));
	min-height: calc(32px * var(--te-s, 1));
	padding: 0 calc(10px * var(--te-s, 1));
	border: calc(1px * var(--te-s, 1)) solid rgb(29 28 26 / 0.2);
	border-radius: calc(10px * var(--te-s, 1));
	background: #fff;
	box-shadow: 0 calc(1px * var(--te-s, 1)) calc(4px * var(--te-s, 1)) rgb(29 28 26 / 0.2);
	color: #1d1c1a;
	font-size: calc(14px * var(--te-s, 1));
	pointer-events: auto;
}
[${TE_LAYER}] button[data-te-ui] {
	cursor: pointer;
	margin: 0;
	touch-action: manipulation;
}
[${TE_LAYER}] button[data-te-ui]:hover {
	border-color: var(--board-teal, #3d7beb);
	box-shadow: 0 0 0 calc(2px * var(--te-s, 1)) var(--board-teal, #3d7beb);
}
[${TE_LAYER}] button[data-te-ui]:focus-visible {
	outline: calc(2px * var(--te-s, 1)) solid var(--ui-focus, #1d56c9);
	outline-offset: calc(2px * var(--te-s, 1));
}
[${TE_LAYER}] [data-te-ui] svg {
	width: calc(18px * var(--te-s, 1));
	height: calc(18px * var(--te-s, 1));
	flex: none;
}
[${TE_LAYER}] [data-te-warning] {
	border-color: var(--ui-danger, #bf2f2a);
	background: #f9eaea;
	color: var(--ui-danger, #bf2f2a);
	pointer-events: none;
}
[${TE_LAYER}] [data-te-marker] {
	left: calc(8px * var(--te-s, 1));
	top: calc(8px * var(--te-s, 1));
	border-color: var(--ui-danger, #bf2f2a);
	background: #f9eaea;
	color: var(--ui-danger, #bf2f2a);
	pointer-events: none;
}
@media (pointer: coarse) {
	[${TE_LAYER}] [data-te-ui] {
		min-height: calc(44px * var(--te-s, 1));
		font-size: calc(16px * var(--te-s, 1));
	}
	[${TE_LAYER}] button[data-te-ui] {
		min-width: calc(44px * var(--te-s, 1));
	}
}
`

const UNDO_ICON =
	'<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 10 A5.5 5.5 0 1 0 6.2 6"/><path d="M4 3.5 V7 H7.5"/></svg>'
const WARN_ICON =
	'<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.2 L18 16.8 H2 Z"/><path d="M10 8.2 V12"/><path d="M10 14.4 V14.5"/></svg>'

/** The slide's own root element: the first element of the fragment that is not a style or script. */
export function slideRootOf(root: ParentNode): HTMLElement | null {
	for (const child of root.children) {
		if (child instanceof HTMLElement && !['style', 'script', 'link'].includes(child.localName)) {
			return child
		}
	}
	return null
}

/**
 * How much the content of each element of the slide exceeds its box (px, the larger of the two directions), for the
 * elements where it does. Layout is needed: a slide that is not laid out (hidden, `display: none`, no layout in jsdom)
 * has no overflow. Reading the sizes flushes layout once.
 */
export function overflowMap(slide: HTMLElement | null): Map<Element, number> {
	const out = new Map<Element, number>()
	if (!slide || slide.clientWidth === 0 || slide.clientHeight === 0) return out
	for (const el of [slide, ...slide.querySelectorAll('*')]) {
		if (!(el instanceof HTMLElement)) continue
		const over = Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)
		if (over > 1) out.set(el, over)
	}
	return out
}

/** Some element overflows that did not before, or overflows more than before. */
export function hasNewOverflow(
	before: ReadonlyMap<Element, number>,
	after: ReadonlyMap<Element, number>,
) {
	for (const [el, over] of after) {
		if (over > (before.get(el) ?? 0) + 1) return true
	}
	return false
}

/** The element's box leaves the slide. */
export function leavesSlide(el: HTMLElement, slide: HTMLElement | null): boolean {
	if (!slide || slide.clientWidth === 0 || slide.clientHeight === 0) return false
	const r = el.getBoundingClientRect()
	const s = slide.getBoundingClientRect()
	const tolerance = 1
	return (
		r.right > s.right + tolerance ||
		r.bottom > s.bottom + tolerance ||
		r.left < s.left - tolerance ||
		r.top < s.top - tolerance
	)
}

export interface TextLayerOptions {
	root: ShadowRoot
	/** frame width in board units / slide width */
	scale: number
	zoom?: ZoomSource
}

export class TextLayer {
	readonly root: ShadowRoot
	private readonly host: HTMLElement
	private readonly style: HTMLStyleElement
	private readonly layer: HTMLDivElement
	private readonly scale: number
	private unsubscribe = () => {}
	private warning: HTMLElement | null = null
	private marker: HTMLElement | null = null
	private readonly restoreButtons = new Map<number, HTMLButtonElement>()

	constructor(options: TextLayerOptions) {
		this.root = options.root
		this.host = options.root.host as HTMLElement
		this.scale = options.scale
		this.style = document.createElement('style')
		this.style.setAttribute(TE_STYLE, '')
		this.style.textContent = CSS
		this.layer = document.createElement('div')
		this.layer.setAttribute(TE_LAYER, '')
		this.root.append(this.style, this.layer)
		const { zoom } = options
		if (zoom) {
			let lastZ = NaN
			const apply = (z: number) => {
				if (z === lastZ || !(z > 0)) return
				lastZ = z
				this.host.style.setProperty('--te-s', String(Math.min(TE_MAX_SCALE, 1 / (this.scale * z))))
			}
			apply(zoom.camera.z)
			this.unsubscribe = zoom.subscribe((camera) => apply(camera.z))
		}
	}

	/** Position and size of an element in slide pixels (relative to the host). */
	rectOf(el: HTMLElement): { left: number; top: number; width: number; height: number } {
		const r = el.getBoundingClientRect()
		const h = this.host.getBoundingClientRect()
		const k = this.host.offsetWidth > 0 && h.width > 0 ? h.width / this.host.offsetWidth : 1
		return {
			left: (r.left - h.left) / k,
			top: (r.top - h.top) / k,
			width: r.width / k,
			height: r.height / k,
		}
	}

	private make(tag: 'div' | 'button', attr: string, html: string): HTMLElement {
		const el = document.createElement(tag)
		el.setAttribute('data-te-ui', '')
		el.setAttribute(attr, '')
		el.innerHTML = html
		this.layer.append(el)
		return el
	}

	/** A short warning near a block (below it, or above if there is no room), or none. */
	setWarning(block: HTMLElement | null, text = ''): void {
		if (!block) {
			this.warning?.remove()
			this.warning = null
			return
		}
		if (!this.warning) {
			this.warning = this.make('div', 'data-te-warning', '')
			this.warning.setAttribute('role', 'alert')
		}
		this.warning.innerHTML = `${WARN_ICON}<span></span>`
		this.warning.lastElementChild!.textContent = text
		const r = this.rectOf(block)
		this.warning.style.left = `${Math.max(0, r.left)}px`
		this.warning.style.top = `${r.top + r.height + 8}px`
	}

	/** Marker on the slide for staff: some edited text overflows. */
	setMarker(show: boolean, text = ''): void {
		if (!show) {
			this.marker?.remove()
			this.marker = null
			return
		}
		if (!this.marker) {
			this.marker = this.make('div', 'data-te-marker', `${WARN_ICON}<span></span>`)
			this.marker.setAttribute('role', 'status')
		}
		this.marker.lastElementChild!.textContent = text
	}

	/**
	 * One restore control at the top right of each edited block (edit mode); controls for blocks that are no longer edited
	 * are removed. `onRestore` gets the block index.
	 */
	setRestoreButtons(
		blocks: readonly TextBlock[],
		label: string,
		onRestore: (index: number) => void,
	): void {
		const wanted = new Set(blocks.map((b) => b.index))
		for (const [index, button] of this.restoreButtons) {
			if (!wanted.has(index)) {
				button.remove()
				this.restoreButtons.delete(index)
			}
		}
		for (const block of blocks) {
			let button = this.restoreButtons.get(block.index)
			if (!button) {
				button = this.make('button', 'data-te-restore', UNDO_ICON) as HTMLButtonElement
				button.type = 'button'
				button.title = label
				button.setAttribute('aria-label', label)
				button.dataset.teIndex = String(block.index)
				const index = block.index
				button.addEventListener('click', (e) => {
					e.stopPropagation()
					e.preventDefault()
					onRestore(index)
				})
				this.restoreButtons.set(block.index, button)
			}
			const r = this.rectOf(block.el)
			// above the top right corner of the block, inside the slide
			button.style.left = `${Math.max(0, r.left + r.width)}px`
			button.style.top = `${Math.max(0, r.top)}px`
			button.style.transform = 'translate(-100%, -100%)'
			if (r.top < 40) button.style.transform = 'translate(-100%, 0)'
		}
	}

	/** No control, warning or marker is shown. */
	isEmpty(): boolean {
		return this.restoreButtons.size === 0 && !this.warning && !this.marker
	}

	dispose(): void {
		this.unsubscribe()
		this.style.remove()
		this.layer.remove()
		this.warning = null
		this.marker = null
		this.restoreButtons.clear()
		this.host.style.removeProperty('--te-s')
	}
}
