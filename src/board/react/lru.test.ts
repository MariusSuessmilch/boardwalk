import { describe, expect, it } from 'vitest'
import { LruCache } from './lru'

describe('LruCache', () => {
	it('verdrängt den am längsten ungenutzten Eintrag', () => {
		const cache = new LruCache<string, number>(2)
		cache.set('a', 1)
		cache.set('b', 2)
		cache.set('c', 3)
		expect(cache.keys()).toEqual(['b', 'c'])
		expect(cache.get('a')).toBeUndefined()
	})

	it('Lesen frischt auf, Überschreiben auch', () => {
		const cache = new LruCache<string, number>(2)
		cache.set('a', 1)
		cache.set('b', 2)
		expect(cache.get('a')).toBe(1)
		cache.set('c', 3)
		expect(cache.keys()).toEqual(['a', 'c'])
		cache.set('a', 10)
		cache.set('d', 4)
		expect(cache.keys()).toEqual(['a', 'd'])
		expect(cache.get('a')).toBe(10)
		expect(cache.size).toBe(2)
	})
})
