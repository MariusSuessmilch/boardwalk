import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { KursReadOnlyError, KursState } from './kurs'

const entry = (texte: string[], original = 'abc') => ({
	original,
	texte,
	von: 'Anna',
	am: '2026-11-22T10:00:00.000Z',
})

function syncDocs(a: Y.Doc, b: Y.Doc) {
	Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
	Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
}

describe('SlideTexts', () => {
	it('groups overrides by frame and sorts them by block index', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const texts = kurs.slideTexts
		texts.set('frame:a', 3, entry(['c']))
		texts.set('frame:a', 1, entry(['b']))
		texts.set('frame:b', 0, entry(['x']))
		expect(texts.forFrame('frame:a').map((o) => o.index)).toEqual([1, 3])
		expect(texts.forFrame('frame:a')[0].entry.texte).toEqual(['b'])
		expect(texts.forFrame('frame:b')).toHaveLength(1)
		expect(texts.forFrame('frame:none')).toHaveLength(0)
		expect(texts.frameIds().sort()).toEqual(['frame:a', 'frame:b'])
	})

	it('hands out the same array while nothing changed, and for frames that did not change', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const texts = kurs.slideTexts
		texts.set('frame:a', 0, entry(['a']))
		texts.set('frame:b', 0, entry(['b']))
		const a1 = texts.forFrame('frame:a')
		const b1 = texts.forFrame('frame:b')
		expect(texts.forFrame('frame:a')).toBe(a1)
		texts.set('frame:b', 0, entry(['b2']))
		expect(texts.forFrame('frame:a')).toBe(a1)
		expect(texts.forFrame('frame:b')).not.toBe(b1)
	})

	it('an empty map returns one shared empty array', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		expect(kurs.slideTexts.forFrame('frame:a')).toBe(kurs.slideTexts.forFrame('frame:b'))
		expect(kurs.slideTexts.size).toBe(0)
	})

	it('notifies only the listeners of the changed frame, and the global listeners', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const a = vi.fn()
		const b = vi.fn()
		const all = vi.fn()
		const offA = kurs.slideTexts.subscribeFrame('frame:a', a)
		kurs.slideTexts.subscribeFrame('frame:b', b)
		kurs.slideTexts.subscribe(all)
		kurs.slideTexts.set('frame:a', 0, entry(['a']))
		expect(a).toHaveBeenCalledTimes(1)
		expect(b).not.toHaveBeenCalled()
		expect(all).toHaveBeenCalledTimes(1)
		offA()
		kurs.slideTexts.remove('frame:a#0')
		expect(a).toHaveBeenCalledTimes(1)
		expect(kurs.slideTexts.forFrame('frame:a')).toHaveLength(0)
	})

	it('ignores entries of an invalid shape when reading', () => {
		const doc = new Y.Doc()
		const kurs = new KursState(doc, { readOnly: false })
		doc.getMap('slideTexts').set('frame:a#0', { original: 'abc', texte: 'x' })
		doc.getMap('slideTexts').set('nonsense', entry(['x']))
		expect(kurs.slideTexts.forFrame('frame:a')).toHaveLength(0)
	})

	it('writes throw for a read-only connection, reads still work', () => {
		const writer = new Y.Doc()
		const reader = new Y.Doc()
		const staff = new KursState(writer, { readOnly: false })
		const participant = new KursState(reader, { readOnly: true })
		staff.slideTexts.set('frame:a', 0, entry(['Neu']))
		syncDocs(writer, reader)
		expect(participant.slideTexts.forFrame('frame:a')[0].entry.texte).toEqual(['Neu'])
		expect(() => participant.slideTexts.set('frame:a', 1, entry(['x']))).toThrow(KursReadOnlyError)
		expect(() => participant.slideTexts.remove('frame:a#0')).toThrow(KursReadOnlyError)
	})
})
