import type * as Y from 'yjs'
import {
	parseSlideTextKey,
	readSlideTextEntry,
	slideTextKey,
	type SlideTextEntry,
} from '../../../server/board/slide-text'

/**
 * Text overrides of slides in the course document (Y.Map `slideTexts`, format and limits: server/board/slide-text.ts,
 * docs/board-protocol.md section "Slide texts"). Reads are grouped by frame; a frame without entries costs nothing:
 * `forFrame` returns one shared empty array without looking at the map. Writes go through `KursState`, which throws
 * for read-only connections.
 */

export interface SlideTextOverride {
	/** Position of the block among the text blocks of the slide */
	index: number
	key: string
	entry: SlideTextEntry
}

const EMPTY: readonly SlideTextOverride[] = Object.freeze([])

const sameEntry = (a: SlideTextEntry, b: SlideTextEntry) =>
	a.original === b.original &&
	a.von === b.von &&
	a.am === b.am &&
	a.texte.length === b.texte.length &&
	a.texte.every((t, i) => t === b.texte[i])

const sameOverrides = (a: readonly SlideTextOverride[], b: readonly SlideTextOverride[]) =>
	a.length === b.length && a.every((o, i) => o.key === b[i].key && sameEntry(o.entry, b[i].entry))

export class SlideTexts {
	private readonly map: Y.Map<unknown>
	private readonly write: (fn: () => void) => void
	/** frame id → overrides sorted by block index; `null` = rebuild on next read */
	private byFrame: Map<string, readonly SlideTextOverride[]> | null = null
	private readonly frameListeners = new Map<string, Set<() => void>>()
	private readonly allListeners = new Set<() => void>()
	/** last built index, to hand out the same arrays for frames that did not change */
	private previous = new Map<string, readonly SlideTextOverride[]>()

	constructor(map: Y.Map<unknown>, write: (fn: () => void) => void) {
		this.map = map
		this.write = write
		map.observe((event) => this.onChange(event.keysChanged))
	}

	/** Number of entries in the map (also invalid ones that the server has not removed yet). */
	get size(): number {
		return this.map.size
	}

	/** Overrides of one frame, sorted by block index. The same array is returned while nothing changed. */
	forFrame(frameId: string): readonly SlideTextOverride[] {
		if (this.map.size === 0) return EMPTY
		return this.index().get(frameId) ?? EMPTY
	}

	/** Frame ids that have at least one override. */
	frameIds(): string[] {
		return this.map.size === 0 ? [] : [...this.index().keys()]
	}

	/** Listener for changes of the overrides of one frame. */
	subscribeFrame(frameId: string, listener: () => void): () => void {
		let set = this.frameListeners.get(frameId)
		if (!set) this.frameListeners.set(frameId, (set = new Set()))
		set.add(listener)
		return () => {
			set.delete(listener)
			if (set.size === 0 && this.frameListeners.get(frameId) === set) {
				this.frameListeners.delete(frameId)
			}
		}
	}

	/** Listener for any change. */
	subscribe(listener: () => void): () => void {
		this.allListeners.add(listener)
		return () => this.allListeners.delete(listener)
	}

	set(frameId: string, index: number, entry: SlideTextEntry): void {
		this.write(() => this.map.set(slideTextKey(frameId, index), entry))
	}

	/** Removes one entry by its key; unknown keys are ignored. */
	remove(key: string): void {
		this.write(() => {
			if (this.map.has(key)) this.map.delete(key)
		})
	}

	private index(): Map<string, readonly SlideTextOverride[]> {
		if (this.byFrame) return this.byFrame
		const previous = this.previous
		const next = new Map<string, SlideTextOverride[]>()
		for (const [key, value] of this.map.entries()) {
			const parsed = parseSlideTextKey(key)
			const entry = parsed ? readSlideTextEntry(value) : null
			if (!parsed || !entry) continue
			const list = next.get(parsed.frameId) ?? []
			list.push({ index: parsed.index, key, entry })
			next.set(parsed.frameId, list)
		}
		const result = new Map<string, readonly SlideTextOverride[]>()
		for (const [frameId, list] of next) {
			list.sort((a, b) => a.index - b.index)
			const old = previous.get(frameId)
			result.set(frameId, old && sameOverrides(old, list) ? old : list)
		}
		this.previous = result
		this.byFrame = result
		return result
	}

	private onChange(keys: ReadonlySet<string>) {
		this.byFrame = null
		const frames = new Set<string>()
		for (const key of keys) {
			const parsed = parseSlideTextKey(key)
			if (parsed) frames.add(parsed.frameId)
		}
		for (const frameId of frames) {
			for (const listener of [...(this.frameListeners.get(frameId) ?? [])]) listener()
		}
		for (const listener of [...this.allListeners]) listener()
	}
}
