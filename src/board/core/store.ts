import * as Y from 'yjs'
import { compareByIndex } from './ordering'
import { lostText, type LostText } from './lost-text'
import type { AnyProps, AnyShape, BoardShape, ShapeMeta } from './types'
import { readPosition, readShape, type ShapePosition } from './validate'

/**
 * Herkunft lokaler Änderungen. Der UndoManager verfolgt alle Instanzen dieser Klasse,
 * fremde Updates (Sync) und andere Origins bleiben beim Undo unberührt.
 */
export class LocalOrigin {}

export type ShapePatch<P = AnyProps> = Partial<
	Pick<BoardShape, 'pageId' | 'parentId' | 'x' | 'y' | 'index'>
> & {
	props?: Partial<P>
	meta?: Partial<ShapeMeta>
}

export type StoreListener = (changedIds: ReadonlySet<string>, origin: unknown) => void
export type LostTextListener = (lost: LostText) => void

const BASE_KEYS = ['type', 'pageId', 'index'] as const
const PATCH_KEYS = ['pageId', 'index'] as const
const ID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-'

export function createShapeId(): string {
	let id = 'shape:'
	for (const byte of crypto.getRandomValues(new Uint8Array(21))) id += ID_ALPHABET[byte & 63]
	return id
}

/**
 * Arbeitsinhalt über ein Y.Doc: Map `shapes`, je Shape eine Y.Map mit `type`, `pageId`, `index`, `pos` und
 * verschachtelten `props` und `meta`. `pos` = { parentId, x, y } ist EIN Wert: Gleichzeitiges Verschieben und Undo
 * ersetzen die Position immer ganz (kein Mischzustand aus Frame und Koordinaten). `props.points` (Stift) ist ein
 * Y.Array, an das Weiterzeichnen nur anhängt. Nach außen bleibt alles ein flaches Plain-Objekt (`BoardShape`).
 */
export class BoardStore {
	readonly doc: Y.Doc
	readonly shapes: Y.Map<Y.Map<unknown>>
	readonly localOrigin = new LocalOrigin()
	/** `null`: Eintrag vorhanden, aber ungültig (fremd kaputt geschrieben) und deshalb ausgeblendet. */
	private readonly cache = new Map<string, AnyShape | null>()
	private sorted: AnyShape[] | null = null
	private readonly listeners = new Set<StoreListener>()
	private readonly lostTextListeners = new Set<LostTextListener>()

	constructor(doc: Y.Doc) {
		this.doc = doc
		this.shapes = doc.getMap('shapes')
		this.shapes.observeDeep(this.handleEvents)
	}

	transact<T>(fn: () => T, origin: unknown = this.localOrigin): T {
		return this.doc.transact(fn, origin)
	}

	create(shape: AnyShape | BoardShape) {
		if (this.shapes.has(shape.id)) throw new Error(`Shape ${shape.id} existiert bereits`)
		this.transact(() => {
			const map = this.shapes.set(shape.id, new Y.Map<unknown>())
			for (const key of BASE_KEYS) map.set(key, shape[key])
			map.set('pos', { parentId: shape.parentId ?? null, x: shape.x, y: shape.y })
			setFields(map.set('props', new Y.Map<unknown>()) as Y.Map<unknown>, shape.props)
			setFields(map.set('meta', new Y.Map<unknown>()) as Y.Map<unknown>, shape.meta)
		})
		this.invalidate(shape.id)
	}

	/** Teil-Patch; `props` und `meta` werden feldweise gesetzt. Unbekannte IDs werden ignoriert. */
	update<P = AnyProps>(id: string, patch: ShapePatch<P>) {
		const map = this.shapes.get(id)
		if (!(map instanceof Y.Map)) return
		this.transact(() => {
			for (const key of PATCH_KEYS) {
				const value = patch[key]
				if (value !== undefined && map.get(key) !== value) map.set(key, value)
			}
			if (patch.parentId !== undefined || patch.x !== undefined || patch.y !== undefined) {
				const current = readPosition(map.get('pos'))
				const next: ShapePosition = {
					parentId: patch.parentId !== undefined ? patch.parentId : (current?.parentId ?? null),
					x: patch.x ?? current?.x ?? 0,
					y: patch.y ?? current?.y ?? 0,
				}
				if (current?.parentId !== next.parentId || current.x !== next.x || current.y !== next.y) {
					map.set('pos', next)
				}
			}
			if (patch.props) setFields(childMap(map, 'props'), patch.props)
			if (patch.meta) setFields(childMap(map, 'meta'), patch.meta)
		})
		this.invalidate(id)
	}

	/** Löscht die Shapes und alle Nachfahren (Shapes, deren parentId darauf zeigt). */
	delete(ids: string | Iterable<string>) {
		const doomed = new Set(typeof ids === 'string' ? [ids] : ids)
		let grew = true
		while (grew) {
			grew = false
			for (const shape of this.getAll()) {
				if (shape.parentId && doomed.has(shape.parentId) && !doomed.has(shape.id)) {
					doomed.add(shape.id)
					grew = true
				}
			}
		}
		this.transact(() => {
			for (const id of doomed) this.shapes.delete(id)
		})
		for (const id of doomed) this.invalidate(id)
	}

	/** Eingefrorenes Plain-Objekt; nicht verändern, sondern `update` nutzen. Ungültige Einträge: `undefined`. */
	get(id: string): AnyShape | undefined {
		const cached = this.cache.get(id)
		if (cached !== undefined) return cached ?? undefined
		const map = this.shapes.get(id)
		if (map === undefined) return undefined
		const shape = readShape(id, map)
		this.cache.set(id, shape ?? null)
		return shape
	}

	/** Alle gültigen Shapes, aufsteigend nach `index` (Zeichenreihenfolge). */
	getAll(): readonly AnyShape[] {
		if (!this.sorted) {
			this.sorted = []
			for (const id of this.shapes.keys()) {
				const shape = this.get(id)
				if (shape) this.sorted.push(shape)
			}
			this.sorted.sort(compareByIndex)
		}
		return this.sorted
	}

	getByPage(pageId: string): AnyShape[] {
		return this.getAll().filter((s) => s.pageId === pageId)
	}

	getChildren(parentId: string): AnyShape[] {
		return this.getAll().filter((s) => s.parentId === parentId)
	}

	/** Listener bekommt je Transaktion die geänderten Shape-IDs und den Origin. */
	subscribe(listener: StoreListener): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/**
	 * Ein Text ging verloren, weil zwei Personen ihn ohne Verbindung zueinander geändert haben (lost-text.ts). Kommt vor
	 * den Listenern von `subscribe`; schreiben darf der Listener erst nach der Transaktion.
	 */
	subscribeLostText(listener: LostTextListener): () => void {
		this.lostTextListeners.add(listener)
		return () => this.lostTextListeners.delete(listener)
	}

	destroy() {
		this.shapes.unobserveDeep(this.handleEvents)
		this.listeners.clear()
		this.lostTextListeners.clear()
	}

	private invalidate(id: string) {
		this.cache.delete(id)
		this.sorted = null
	}

	private handleEvents = (events: Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction) => {
		const ids = new Set<string>()
		for (const event of events) {
			if (event.target === this.shapes) for (const key of event.changes.keys.keys()) ids.add(key)
			else ids.add(String(event.path[0]))
		}
		for (const id of ids) this.invalidate(id)
		for (const event of events) {
			if (!(event instanceof Y.YMapEvent) || !event.keysChanged.has('richText')) continue
			const lost = lostText(String(event.path[0]), event.target as Y.Map<unknown>, tr)
			if (lost) for (const listener of this.lostTextListeners) listener(lost)
		}
		for (const listener of this.listeners) listener(ids, tr.origin)
	}
}

function childMap(map: Y.Map<unknown>, key: 'props' | 'meta'): Y.Map<unknown> {
	const child = map.get(key)
	return child instanceof Y.Map ? child : map.set(key, new Y.Map<unknown>())
}

function setFields(map: Y.Map<unknown>, fields: object) {
	for (const [key, value] of Object.entries(fields)) {
		if (value === undefined) continue
		if (key === 'points' && Array.isArray(value)) setPoints(map, value)
		else if (typeof value === 'object' && value !== null) map.set(key, structuredClone(value))
		else if (map.get(key) !== value) map.set(key, value)
	}
}

/**
 * Stift-Punkte als Y.Array: Setzt das neue Array das gespeicherte fort (Weiterzeichnen), wird nur der neue Teil
 * angehängt, statt bei jedem gedrosselten Schreiben den ganzen Strich neu zu senden. Sonst ganz ersetzen.
 */
function setPoints(map: Y.Map<unknown>, points: readonly unknown[]) {
	const current = map.get('points')
	if (current instanceof Y.Array && current.length <= points.length) {
		const stored = current.toArray()
		if (stored.every((v, i) => v === points[i])) {
			if (points.length > stored.length) current.push(points.slice(stored.length))
			return
		}
	}
	const array = new Y.Array<unknown>()
	array.push([...points])
	map.set('points', array)
}
