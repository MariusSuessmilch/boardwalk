import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { guardSlideTexts } from '../limits.js'
import {
	SLIDE_TEXT_MAP,
	SLIDE_TEXT_MAX_CHARS,
	SLIDE_TEXT_MAX_ENTRIES,
	SLIDE_TEXT_MAX_STRINGS,
	parseSlideTextKey,
	slideTextKey,
	slideTextViolation,
	type SlideTextEntry,
} from '../slide-text.js'

const entry = (patch: Partial<SlideTextEntry> = {}): SlideTextEntry => ({
	original: 'abc123',
	texte: ['Neuer Titel'],
	von: 'Anna',
	am: '2026-11-22T10:00:00.000Z',
	...patch,
})

describe('slide text keys', () => {
	it('builds and parses frame id plus block index', () => {
		const key = slideTextKey('frame:trail-tag01-03-check-in', 4)
		expect(key).toBe('frame:trail-tag01-03-check-in#4')
		expect(parseSlideTextKey(key)).toEqual({
			frameId: 'frame:trail-tag01-03-check-in',
			index: 4,
		})
	})

	it('rejects keys that are not of the stated form', () => {
		for (const key of [
			'',
			'frame:a',
			'frame:a#',
			'frame:a#01',
			'frame:a#-1',
			'frame:a#12345',
			'a#1',
			'frame:a b#1',
			'frame:<script>#1',
			`frame:${'x'.repeat(101)}#1`,
		]) {
			expect(parseSlideTextKey(key), key).toBeNull()
		}
		expect(parseSlideTextKey(`frame:${'x'.repeat(100)}#1`)).not.toBeNull()
	})
})

describe('slideTextViolation', () => {
	const key = 'frame:a#0'

	it('accepts a valid entry', () => {
		expect(slideTextViolation(key, entry())).toBeNull()
		expect(slideTextViolation(key, entry({ texte: [''] }))).toBeNull()
	})

	it('names the failing part', () => {
		expect(slideTextViolation('nope', entry())).toBe('key-invalid')
		expect(slideTextViolation(key, 'text')).toBe('entry-invalid')
		expect(slideTextViolation(key, null)).toBe('entry-invalid')
		expect(slideTextViolation(key, [])).toBe('entry-invalid')
		expect(slideTextViolation(key, { ...entry(), extra: 1 })).toBe('entry-invalid')
		expect(slideTextViolation(key, entry({ original: 'XYZ' }))).toBe('entry-invalid')
		expect(slideTextViolation(key, entry({ texte: [] }))).toBe('entry-invalid')
		expect(slideTextViolation(key, { ...entry(), texte: 'x' })).toBe('entry-invalid')
		expect(slideTextViolation(key, { ...entry(), texte: [1] })).toBe('entry-invalid')
		expect(slideTextViolation(key, entry({ am: 'gestern' }))).toBe('entry-invalid')
		expect(slideTextViolation(key, entry({ von: 'x'.repeat(201) }))).toBe('entry-invalid')
	})

	it('enforces 200 strings of at most 2,000 characters', () => {
		const many = (n: number) => Array.from({ length: n }, () => 'a')
		expect(slideTextViolation(key, entry({ texte: many(SLIDE_TEXT_MAX_STRINGS) }))).toBeNull()
		expect(slideTextViolation(key, entry({ texte: many(SLIDE_TEXT_MAX_STRINGS + 1) }))).toBe(
			'entry-invalid',
		)
		const long = (n: number) => ['x'.repeat(n)]
		expect(slideTextViolation(key, entry({ texte: long(SLIDE_TEXT_MAX_CHARS) }))).toBeNull()
		expect(slideTextViolation(key, entry({ texte: long(SLIDE_TEXT_MAX_CHARS + 1) }))).toBe(
			'entry-invalid',
		)
	})
})

describe('guardSlideTexts', () => {
	const setup = () => {
		const doc = new Y.Doc()
		const log = { warn: vi.fn() }
		guardSlideTexts(doc, log as never)
		return { doc, map: doc.getMap<unknown>(SLIDE_TEXT_MAP), log }
	}
	/** A client write: any origin that is not the guard's own. */
	const clientWrite = (doc: Y.Doc, fn: () => void) => doc.transact(fn, 'client')

	it('keeps valid entries', () => {
		const { doc, map, log } = setup()
		clientWrite(doc, () => map.set('frame:a#0', entry()))
		expect(map.get('frame:a#0')).toEqual(entry())
		expect(log.warn).not.toHaveBeenCalled()
	})

	it('removes entries with an invalid key or value and logs without the text', () => {
		const { doc, map, log } = setup()
		clientWrite(doc, () => {
			map.set('frame:a#0', entry())
			map.set('bad key', entry({ texte: ['SECRET-TEXT'] }))
			map.set('frame:a#1', { original: 'abc', texte: 'SECRET-TEXT', von: 'x', am: 'y' })
			map.set('frame:a#2', entry({ texte: Array.from({ length: 201 }, () => 'SECRET-TEXT') }))
		})
		expect([...map.keys()]).toEqual(['frame:a#0'])
		expect(log.warn).toHaveBeenCalledTimes(1)
		expect(JSON.stringify(log.warn.mock.calls)).not.toContain('SECRET-TEXT')
		expect(log.warn.mock.calls[0][0]).toMatchObject({ removed: 3 })
	})

	it('removes an entry that is overwritten with an invalid value', () => {
		const { doc, map } = setup()
		clientWrite(doc, () => map.set('frame:a#0', entry()))
		clientWrite(doc, () => map.set('frame:a#0', { broken: true }))
		expect(map.has('frame:a#0')).toBe(false)
	})

	it('allows at most 2,000 entries per board; the entries that exceed the limit are removed', () => {
		const { doc, map } = setup()
		clientWrite(doc, () => {
			for (let f = 0; f < 2; f++) {
				for (let i = 0; i < SLIDE_TEXT_MAX_ENTRIES / 2; i++) map.set(`frame:f${f}#${i}`, entry())
			}
		})
		expect(map.size).toBe(SLIDE_TEXT_MAX_ENTRIES)
		clientWrite(doc, () => map.set('frame:extra#0', entry()))
		expect(map.size).toBe(SLIDE_TEXT_MAX_ENTRIES)
		expect(map.has('frame:extra#0')).toBe(false)
	})

	it('sweeps entries that were already stored when the guard is installed', () => {
		const doc = new Y.Doc()
		const map = doc.getMap<unknown>(SLIDE_TEXT_MAP)
		map.set('frame:a#0', entry())
		map.set('junk', 'x')
		guardSlideTexts(doc)
		expect([...map.keys()]).toEqual(['frame:a#0'])
	})

	it('does not react to its own corrections', () => {
		const { doc, map, log } = setup()
		clientWrite(doc, () => map.set('junk', 'x'))
		expect(log.warn).toHaveBeenCalledTimes(1)
		expect(map.size).toBe(0)
	})
})
