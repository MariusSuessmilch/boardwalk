import { FRAGMENT_CACHE_SIZE, IMAGE_KEEP_ALIVE } from './constants'
import { LruCache } from './lru'

type FetchText = (url: string) => Promise<string>

/**
 * Merkt sich, ob ein Inhalt unter /board-content/ mit 401 abgewiesen wurde: nginx liefert ihn nur mit gültiger
 * Sitzung aus (auth_request, nginx.conf), die Sitzung ist also abgelaufen oder der Nutzer gelöscht. Das Board zeigt
 * dann einen Hinweis (BoardTools), statt Folien still leer zu lassen; er bleibt bis zum Neuladen der Seite.
 */
export class ContentDenied {
	private denied = false
	private readonly listeners = new Set<() => void>()

	report(status: number): void {
		if (status !== 401 || this.denied) return
		this.denied = true
		for (const listener of this.listeners) listener()
	}

	get = (): boolean => this.denied

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}
}

export const contentDenied = new ContentDenied()

const fetchText: FetchText = async (url) => {
	const res = await fetch(url)
	if (!res.ok) {
		contentDenied.report(res.status)
		throw new Error(`Fragment ${url}: HTTP ${res.status}`)
	}
	return res.text()
}

/** Lädt Folien-Fragmente, hält höchstens `max` Texte (LRU) und bündelt gleichzeitige Anfragen. */
export class FragmentLoader {
	private readonly cache: LruCache<string, string>
	private readonly pending = new Map<string, Promise<string>>()
	private readonly load: FetchText

	constructor(max = FRAGMENT_CACHE_SIZE, load: FetchText = fetchText) {
		this.cache = new LruCache(max)
		this.load = load
	}

	/** Sofort verfügbarer Text oder `undefined`. */
	peek(url: string): string | undefined {
		return this.cache.get(url)
	}

	get(url: string): Promise<string> {
		const cached = this.cache.get(url)
		if (cached !== undefined) return Promise.resolve(cached)
		const running = this.pending.get(url)
		if (running) return running
		const promise = this.load(url)
			.then((text) => {
				this.cache.set(url, text)
				return text
			})
			.finally(() => this.pending.delete(url))
		this.pending.set(url, promise)
		return promise
	}

	get size(): number {
		return this.cache.size
	}
}

export const fragments = new FragmentLoader()

/**
 * Hält Folienbilder als losgelöste `<img>` fest (LRU). Ein neu eingehängtes `<img>` mit derselben Adresse bekommt
 * dann dieselbe geladene Ressource und damit dieselbe Bild-ID im Dekodier-Cache des Browsers. Ohne das legt jede
 * wiederkehrende Folie neue Einträge an und der Cache läuft bis an seine Grenze voll. Kosten: die kodierten Bilder.
 */
export class ImageKeeper {
	private readonly cache: LruCache<string, HTMLImageElement>

	constructor(max = IMAGE_KEEP_ALIVE) {
		this.cache = new LruCache(max)
	}

	keep(src: string) {
		if (!src || this.cache.get(src)) return
		const img = new Image()
		img.decoding = 'async'
		img.src = src
		this.cache.set(src, img)
	}

	get size(): number {
		return this.cache.size
	}
}

export const images = new ImageKeeper()
