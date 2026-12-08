/** Kleiner LRU-Cache: Lesen frischt auf, beim Überlauf fällt der am längsten ungenutzte Eintrag. */
export class LruCache<K, V> {
	private readonly map = new Map<K, V>()
	private readonly max: number

	constructor(max: number) {
		this.max = max
	}

	get size(): number {
		return this.map.size
	}

	get(key: K): V | undefined {
		if (!this.map.has(key)) return undefined
		const value = this.map.get(key) as V
		this.map.delete(key)
		this.map.set(key, value)
		return value
	}

	has(key: K): boolean {
		return this.map.has(key)
	}

	set(key: K, value: V): void {
		this.map.delete(key)
		this.map.set(key, value)
		while (this.map.size > this.max) {
			this.map.delete(this.map.keys().next().value as K)
		}
	}

	keys(): K[] {
		return [...this.map.keys()]
	}
}
