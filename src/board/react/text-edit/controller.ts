import { t } from '../../../i18n'
import type { SlideTexts, SlideTextOverride } from '../../sync/slide-texts'
import type { ZoomSource } from '../copy-buttons'
import {
	applySlideTexts,
	blockText,
	getModel,
	peekModel,
	sameVisibleText,
	type TextBlock,
} from './blocks'
import { hasNewOverflow, leavesSlide, overflowMap, slideRootOf, TextLayer } from './overlay'
import { EditSession } from './session'

/**
 * Text overrides of slides and editing them, for one board. Holds what is not in the course document: whether the edit
 * switch is on, which slide is shown, who may edit and under which name. The slide components bind their shadow root
 * (`bind`); the controller then keeps it showing the overrides of its frame, and for staff it adds the overflow marker
 * and, in edit mode on the shown slide, the edit session.
 *
 * Nothing is scanned for a frame without overrides unless it is the shown slide in edit mode (no per-frame work for a
 * board without overrides: `bind` only registers a callback).
 */

export const MSG_SLIDE_OVERFLOW = t('Text runs over the edge', 'Text läuft über den Rand')

export interface BindOptions {
	/** The slide is shown (not only kept loaded while hidden). */
	visible: boolean
	/** frame width in board units / slide width */
	scale: number
	zoom?: ZoomSource
}

export interface ChangedText {
	key: string
	index: number
	/** original text of the block; `null` if the override is outdated (the original is not known any more) */
	original: string | null
	current: string
}

export interface FrameTextList {
	changed: ChangedText[]
	outdated: ChangedText[]
}

const EMPTY_LIST: FrameTextList = { changed: [], outdated: [] }

interface Binding {
	frameId: string
	root: ShadowRoot
	refresh(): void
	dispose(): void
}

export class TextEditController {
	readonly texts: SlideTexts
	private staff = false
	private canEdit = false
	private author = ''
	private beta = false
	private mode = false
	private active: string | null = null
	private readonly bindings = new Map<string, Set<Binding>>()
	private readonly listeners = new Set<() => void>()
	private version = 0
	private readonly offTexts: () => void

	constructor(texts: SlideTexts) {
		this.texts = texts
		this.offTexts = texts.subscribe(() => this.notify())
	}

	destroy(): void {
		this.offTexts()
		for (const set of this.bindings.values()) for (const b of [...set]) b.dispose()
		this.bindings.clear()
	}

	// --- state ---

	/** Who is using the board: staff see the overflow marker; `canEdit` (may write the course document) may edit. */
	configure(options: { staff: boolean; canEdit: boolean; author: string; beta: boolean }): void {
		if (
			this.beta === options.beta &&
			this.staff === options.staff &&
			this.canEdit === options.canEdit &&
			this.author === options.author
		) {
			return
		}
		this.beta = options.beta
		// leaving the beta leaves the edit mode first (a running edit is saved like on switching the mode off)
		if (!options.beta) this.mode = false
		this.staff = options.staff
		this.canEdit = options.canEdit
		this.author = options.author
		this.changed()
	}

	/** Edit switch on and allowed. */
	get editMode(): boolean {
		return this.mode && this.canEdit && this.beta
	}
	get mayEdit(): boolean {
		return this.canEdit
	}
	/** The beta feature „Folientext bearbeiten“ is switched on in the settings of this browser. */
	get betaOn(): boolean {
		return this.beta
	}
	get activeFrameId(): string | null {
		return this.active
	}

	setMode(on: boolean): void {
		if (this.mode === on) return
		this.mode = on
		this.changed()
	}

	/** The slide that fills the view (edit mode applies to it only). */
	setActive(frameId: string | null): void {
		if (this.active === frameId) return
		this.active = frameId
		if (this.editMode) this.changed()
		else this.notify()
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}
	getVersion = (): number => this.version

	private notify(): void {
		this.version++
		for (const listener of [...this.listeners]) listener()
	}

	/** State changed that every bound slide has to look at again (mode, active slide, rights). */
	private changed(): void {
		for (const set of this.bindings.values()) for (const b of [...set]) b.refresh()
		this.notify()
	}

	// --- slides ---

	/** Overrides of a frame; the shared empty array when there are none. */
	overridesOf(frameId: string): readonly SlideTextOverride[] {
		return this.texts.forFrame(frameId)
	}

	/**
	 * Shows the current overrides in a freshly loaded slide (before it is revealed). Does nothing without overrides.
	 */
	applyTo(frameId: string, root: ShadowRoot): void {
		const overrides = this.texts.forFrame(frameId)
		if (overrides.length > 0) applySlideTexts(root, overrides)
	}

	/** Keeps a slide's shadow root in step with the controller until the returned cleanup runs. */
	bind(frameId: string, root: ShadowRoot, options: BindOptions): () => void {
		const binding = this.createBinding(frameId, root, options)
		let set = this.bindings.get(frameId)
		if (!set) this.bindings.set(frameId, (set = new Set()))
		set.add(binding)
		const off = this.texts.subscribeFrame(frameId, () => binding.refresh())
		binding.refresh()
		return () => {
			off()
			binding.dispose()
			set.delete(binding)
			if (set.size === 0) this.bindings.delete(frameId)
			this.notify()
		}
	}

	private createBinding(frameId: string, root: ShadowRoot, options: BindOptions): Binding {
		let layer: TextLayer | null = null
		let session: EditSession | null = null
		const ensureLayer = () =>
			(layer ??= new TextLayer({ root, scale: options.scale, zoom: options.zoom }))

		/** blocks that show an override, from the last apply */
		let applied: number[] = []

		/**
		 * Overflow of the edited texts: the marker for staff on the slide. The slide is measured with the overrides and
		 * once more with the original texts; only overflow that the edits cause counts (a slide that overflowed already
		 * does not get a marker for it). Both happen in one task, nothing is painted in between. Not while a block is
		 * being edited (the text would jump); the edit session shows its own warning.
		 */
		const measure = () => {
			if (session?.editing) return
			const model = peekModel(root)
			if (!(this.staff && options.visible && applied.length > 0 && model)) {
				layer?.setMarker(false)
				return
			}
			const slide = slideRootOf(root)
			const after = overflowMap(slide)
			const leaves = applied.some((i) => model.blocks[i] && leavesSlide(model.blocks[i].el, slide))
			let over = leaves
			if (!over && after.size > 0) {
				applySlideTexts(root, [])
				const before = overflowMap(slide)
				applySlideTexts(root, this.texts.forFrame(frameId))
				over = hasNewOverflow(before, after)
			}
			if (over) ensureLayer().setMarker(true, MSG_SLIDE_OVERFLOW)
			else layer?.setMarker(false)
		}

		const refresh = () => {
			const overrides = this.texts.forFrame(frameId)
			const result = applySlideTexts(root, overrides)
			applied = result.applied
			const wantsEdit =
				options.visible && this.editMode && this.active === frameId && root.childElementCount > 0
			if (wantsEdit && !session) {
				session = new EditSession(root, getModel(root), ensureLayer(), {
					save: (block, texts) => this.save(frameId, block, texts),
					restore: (index) => this.remove(frameId, index),
					measure,
				})
			} else if (!wantsEdit && session) {
				const old = session
				session = null
				old.dispose()
			}
			session?.refresh(applied)
			measure()
			if (!session && layer?.isEmpty()) {
				layer.dispose()
				layer = null
			}
		}

		return {
			frameId,
			root,
			refresh,
			dispose: () => {
				session?.dispose()
				session = null
				layer?.dispose()
				layer = null
			},
		}
	}

	// --- changes ---

	/** Saves the new texts of a block; if they equal the original the override is removed. Throws if not writable. */
	save(frameId: string, block: TextBlock, texte: string[]): void {
		const existing = this.texts.forFrame(frameId).find((o) => o.index === block.index)
		if (sameVisibleText(texte, block.original)) {
			if (existing) this.texts.remove(existing.key)
			return
		}
		this.texts.set(frameId, block.index, {
			original: block.hash,
			texte,
			von: this.author.slice(0, 200),
			am: new Date().toISOString(),
		})
	}

	/** Removes the override of a block by its index (restore the original). */
	remove(frameId: string, index: number): void {
		const existing = this.texts.forFrame(frameId).find((o) => o.index === index)
		if (existing) this.removeKey(existing.key)
	}

	/** Removes an override by key (also an outdated one). */
	removeKey(key: string): void {
		try {
			this.texts.remove(key)
		} catch {
			// read-only connection: nothing to remove
		}
	}

	/** The changed texts of a frame for the list: matching overrides with original and new text, and outdated ones. */
	listFor(frameId: string | null): FrameTextList {
		if (!frameId) return EMPTY_LIST
		const overrides = this.texts.forFrame(frameId)
		if (overrides.length === 0) return EMPTY_LIST
		const root = [...(this.bindings.get(frameId) ?? [])][0]?.root
		const model = root ? peekModel(root) : undefined
		const changed: ChangedText[] = []
		const outdated: ChangedText[] = []
		for (const o of overrides) {
			const block = model?.blocks[o.index]
			const current = blockText(o.entry.texte)
			if (block && block.hash === o.entry.original) {
				changed.push({ key: o.key, index: o.index, original: blockText(block.original), current })
			} else if (model) outdated.push({ key: o.key, index: o.index, original: null, current })
		}
		return { changed, outdated }
	}
}
