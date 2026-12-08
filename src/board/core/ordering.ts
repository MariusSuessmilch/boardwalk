import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing'
import type { BoardStore } from './store'
import type { AnyShape } from './types'

interface Indexed {
	id: string
	index: string
}

/** Fractional indices werden per Codepunkt verglichen (nicht `localeCompare`), Gleichstand per ID. */
export function compareByIndex(a: Indexed, b: Indexed): number {
	if (a.index !== b.index) return a.index < b.index ? -1 : 1
	if (a.id !== b.id) return a.id < b.id ? -1 : 1
	return 0
}

/** Index über allen übergebenen Shapes (typisch: `store.getByPage(pageId)`). */
export function indexForNew(shapes: readonly Indexed[]): string {
	let max: string | null = null
	for (const s of shapes) if (max === null || s.index > max) max = s.index
	return generateKeyBetween(max, null)
}

/** `n` aufsteigende Indizes über allen übergebenen Shapes (z. B. für Duplikate und Einfügen). */
export function indicesForNew(shapes: readonly Indexed[], n: number): string[] {
	let max: string | null = null
	for (const s of shapes) if (max === null || s.index > max) max = s.index
	return generateNKeysBetween(max, null, n)
}

export function bringToFront(store: BoardStore, ids: Iterable<string>) {
	reorder(store, ids, (others, n) => generateNKeysBetween(others.at(-1)?.index ?? null, null, n))
}

export function sendToBack(store: BoardStore, ids: Iterable<string>) {
	reorder(store, ids, (others, n) => generateNKeysBetween(null, others[0]?.index ?? null, n))
}

function reorder(
	store: BoardStore,
	ids: Iterable<string>,
	keys: (others: AnyShape[], n: number) => string[],
) {
	const moving = [...new Set(ids)]
		.map((id) => store.get(id))
		.filter((s): s is AnyShape => s !== undefined)
		.sort(compareByIndex)
	if (moving.length === 0) return
	const movingIds = new Set(moving.map((s) => s.id))
	const others = store.getByPage(moving[0].pageId).filter((s) => !movingIds.has(s.id))
	const newKeys = keys(others, moving.length)
	store.transact(() => moving.forEach((s, i) => store.update(s.id, { index: newKeys[i] })))
}
