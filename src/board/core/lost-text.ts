import * as Y from 'yjs'

/**
 * Two people changed the text of the same shape without seeing each other's version (one of them had no connection).
 * Yjs keeps one of the two everywhere and drops the other without a word. This finds the dropped one, on the device of
 * the person who had been away, in the moment the versions meet.
 */
export interface LostText {
	id: string
	richText: unknown
	/** `theirs`: my version stayed. `mine`: the version of the other person stayed. */
	whose: 'mine' | 'theirs'
}

const valueOf = (item: Y.Item): unknown =>
	item.content instanceof Y.ContentAny ? item.content.arr[0] : undefined

/** The dropped version of `richText` in the props of a shape, or null. Call it inside the observer (before the GC). */
export function lostText(id: string, props: Y.Map<unknown>, tr: Y.Transaction): LostText | null {
	const current = props._map.get('richText')
	if (!current || tr.local) return null
	const me = props.doc?.clientID
	const isNew = (item: Y.Item) => item.id.clock >= (tr.beforeState.get(item.id.client) ?? 0)
	const lost = (item: Y.Item, whose: LostText['whose']): LostText | null => {
		const richText = valueOf(item)
		const same = JSON.stringify(richText) === JSON.stringify(valueOf(current))
		return richText === undefined || same ? null : { id, richText, whose }
	}
	if (!isNew(current)) {
		// My version stands; whatever arrived now lies to the left of it.
		if (current.id.client !== me) return null
		for (let item = current.left; item; item = item.left)
			if (isNew(item)) return lost(item, 'theirs')
		return null
	}
	// Their version stands. Mine is lost if theirs was not made on top of it.
	let first = current
	while (first.left && isNew(first.left)) first = first.left
	const mine = first.left
	if (!mine || mine.id.client !== me || Y.compareIDs(first.origin, mine.lastId)) return null
	return lost(mine, 'mine')
}
