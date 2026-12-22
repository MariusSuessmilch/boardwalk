import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { BoardStore, isArrowBinding } from '../../core'
import type { AnyShape, FrameBox, ShapeOf } from '../../core'
import { arrow, note, syncDocs } from '../../core/test-helpers'
import { NOTE_SCALE, NOTE_SIZE } from '../shapes/note'
import { BoardEditor } from './BoardEditor'
import { CLIPBOARD_MARKER } from './clipboard'
import { GESTURE_SYNC_MS, TEXT_COMMIT_MS } from './constants'
import type { KeyInput, PointerInput } from './types'

/** Hält zwei Dokumente laufend synchron (wie über den Server). */
function linkDocs(a: Y.Doc, b: Y.Doc) {
	syncDocs(a, b)
	a.on('update', (u: Uint8Array, origin: unknown) => origin !== b && Y.applyUpdate(b, u, a))
	b.on('update', (u: Uint8Array, origin: unknown) => origin !== a && Y.applyUpdate(a, u, b))
}

const PAGE = 'page:automation'
const FRAME: FrameBox = { id: 'frame:a', x: 5000, y: 0, w: 3200, h: 2400 }
const SIDE = NOTE_SIZE * NOTE_SCALE

type Mods = Partial<Pick<PointerInput, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>>

const ptr = (x: number, y: number, mods: Mods = {}): PointerInput => ({
	point: { x, y },
	button: 0,
	pointerId: 1,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
	...mods,
})

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
	key: k,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
	...mods,
})

function setup(doc = new Y.Doc()) {
	const store = new BoardStore(doc)
	const editor = new BoardEditor({ frames: [FRAME], pageId: PAGE, store })
	// Kamera z = 1 im Ursprung: Bildschirm = Seite.
	editor.camera.camera = { x: 0, y: 0, z: 1 }
	editor.camera.viewport = { w: 10000, h: 6000 }
	editor.setMe({ userId: 'u-ich', name: 'Ich', role: 'teilnehmer' })
	return { doc, store, editor }
}

function click(editor: BoardEditor, x: number, y: number, mods: Mods = {}) {
	editor.pointerDown(ptr(x, y, mods))
	editor.pointerUp(ptr(x, y, mods))
}

function drag(
	editor: BoardEditor,
	from: [number, number],
	to: [number, number],
	mods: Mods = {},
	{ release = true }: { release?: boolean } = {},
) {
	editor.pointerDown(ptr(from[0], from[1], mods))
	for (const t of [0.25, 0.5, 0.75, 1]) {
		editor.pointerMove(ptr(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, mods))
	}
	if (release) editor.pointerUp(ptr(to[0], to[1], mods))
}

/** Note per Werkzeug an (x, y) setzen; Bearbeitung danach beenden. */
function placeNote(editor: BoardEditor, x: number, y: number): string {
	editor.setTool('note')
	click(editor, x, y)
	const id = editor.state.editingId!
	editor.keyDown(key('Escape'))
	return id
}

const notes = (store: BoardStore) =>
	store.getAll().filter((s): s is ShapeOf<'note'> => s.type === 'note')

beforeEach(() => {
	vi.stubGlobal('requestAnimationFrame', () => 1)
	vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('Note-Werkzeug', () => {
	it('Klick erstellt eine Note mit Autor, mittig unter dem Zeiger, und startet die Bearbeitung', () => {
		const { editor, store } = setup()
		store.create(note({ id: 'shape:alt', x: 9000, y: 9000, index: 'a5' }))
		editor.setTool('note')
		click(editor, 500, 400)

		const created = notes(store).find((s) => s.id !== 'shape:alt')!
		expect(created.meta).toEqual({ authorId: 'u-ich', authorName: 'Ich' })
		expect(created.parentId).toBeNull()
		expect(created.x).toBeCloseTo(500 - SIDE / 2)
		expect(created.y).toBeCloseTo(400 - SIDE / 2)
		expect(created.props.scale).toBeCloseTo(NOTE_SCALE)
		expect(created.index > 'a5').toBe(true)
		expect(editor.state.toolId).toBe('select')
		expect(editor.state.editingId).toBe(created.id)
		expect(editor.state.selectedIds).toEqual([created.id])
	})

	it('Klick in einen Frame legt die Note als Kind mit frame-lokalen Koordinaten an', () => {
		const { editor, store } = setup()
		editor.setTool('note')
		click(editor, 6000, 1000)
		const [created] = notes(store)
		expect(created.parentId).toBe('frame:a')
		expect(created.x).toBeCloseTo(1000 - SIDE / 2)
		expect(created.y).toBeCloseTo(1000 - SIDE / 2)
	})

	it('Ziehen mit dem Werkzeug verschiebt die neue Note; Escape bricht das Erstellen ab', () => {
		const { editor, store } = setup()
		editor.setTool('note')
		drag(editor, [500, 500], [800, 600])
		const [moved] = notes(store)
		expect(moved.x).toBeCloseTo(800 - SIDE / 2)
		expect(moved.y).toBeCloseTo(600 - SIDE / 2)

		editor.stopEditing()
		editor.setTool('note')
		drag(editor, [2000, 2000], [2100, 2100], {}, { release: false })
		expect(notes(store)).toHaveLength(2)
		expect(editor.keyDown(key('Escape'))).toBe(true)
		expect(notes(store)).toHaveLength(1)
		expect(editor.state.toolId).toBe('select')
	})
})

describe('Auswahl-Werkzeug', () => {
	it('Klick wählt aus, Shift-Klick ergänzt und entfernt, Klick ins Leere (auch auf eine Folie) hebt auf', () => {
		const { editor } = setup()
		const a = placeNote(editor, 500, 500)
		const b = placeNote(editor, 1500, 500)
		click(editor, 500, 500)
		expect(editor.state.selectedIds).toEqual([a])
		click(editor, 1500, 500, { shiftKey: true })
		expect(editor.state.selectedIds).toEqual([a, b])
		click(editor, 1500, 500, { shiftKey: true })
		expect(editor.state.selectedIds).toEqual([a])
		click(editor, 1500, 500, { shiftKey: true })
		// Klick auf eine Shape der Mehrfachauswahl wählt beim Loslassen nur diese.
		click(editor, 500, 500)
		expect(editor.state.selectedIds).toEqual([a])
		// Frames und Folien sind nicht auswählbar.
		click(editor, 6500, 1200)
		expect(editor.state.selectedIds).toEqual([])
	})

	it('Auswahlrahmen wählt geschnittene Shapes, Escape hebt auf', () => {
		const { editor } = setup()
		const a = placeNote(editor, 500, 500)
		placeNote(editor, 1500, 500)
		drag(editor, [100, 100], [700, 700], {}, { release: false })
		expect(editor.state.brush).toEqual({ x: 100, y: 100, w: 600, h: 600 })
		editor.pointerUp(ptr(700, 700))
		expect(editor.state.brush).toBeNull()
		expect(editor.state.selectedIds).toEqual([a])
		editor.keyDown(key('Escape'))
		expect(editor.state.selectedIds).toEqual([])
	})

	it('Ziehen verschiebt mit Einrasten an Nachbar-Kanten; mit Cmd ohne', () => {
		const { editor, store } = setup()
		placeNote(editor, 500, 500)
		const b = placeNote(editor, 1200, 500)
		// B soll mit der linken Kante 3 px neben der rechten Kante von A landen.
		drag(editor, [1200, 520], [500 + SIDE + 3, 520], {}, { release: false })
		expect(editor.state.snapLines.length).toBeGreaterThan(0)
		editor.pointerUp(ptr(500 + SIDE + 3, 520))
		expect(store.get(b)!.x).toBeCloseTo(500 + SIDE / 2)
		expect(store.get(b)!.y).toBeCloseTo(500 - SIDE / 2)
		expect(editor.state.snapLines).toEqual([])

		const before = store.get(b)!.x
		drag(editor, [500 + SIDE, 500], [490 + SIDE, 503], { metaKey: true })
		expect(store.get(b)!.x).toBeCloseTo(before - 10)
		expect(store.get(b)!.y).toBeCloseTo(500 - SIDE / 2 + 3)
	})

	it('Escape während des Ziehens setzt zurück (auch nach gedrosseltem Zwischenstand)', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		drag(editor, [500, 500], [2000, 1500], { metaKey: true }, { release: false })
		expect(editor.getShape(a)!.x).toBeCloseTo(2000 - SIDE / 2)
		vi.advanceTimersByTime(GESTURE_SYNC_MS)
		expect(store.get(a)!.x).toBeCloseTo(2000 - SIDE / 2)
		editor.keyDown(key('Escape'))
		expect(store.get(a)!.x).toBeCloseTo(500 - SIDE / 2)
		expect(editor.getShape(a)).toBe(store.get(a))
		editor.pointerUp(ptr(2000, 1500))
		expect(store.get(a)!.x).toBeCloseTo(500 - SIDE / 2)
	})

	it('Ziehen: lokal jedes Bild, im Store höchstens alle GESTURE_SYNC_MS, Endstand beim Loslassen, ein Undo-Schritt', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		const writes: number[] = []
		store.subscribe((ids) => ids.has(a) && writes.push(Date.now()))
		editor.pointerDown(ptr(500, 500, { metaKey: true }))
		// 60 Bewegungen mit 60 Hz (1 s)
		for (let i = 1; i <= 60; i++) {
			vi.advanceTimersByTime(1000 / 60)
			editor.pointerMove(ptr(500 + i * 10, 500 + i * 5, { metaKey: true }))
			// Darstellung (Vorschau) folgt jeder Bewegung
			expect(editor.getShape(a)!.x).toBeCloseTo(500 + i * 10 - SIDE / 2)
		}
		expect(writes.length).toBeGreaterThan(0)
		expect(writes.length).toBeLessThanOrEqual(1000 / GESTURE_SYNC_MS)
		for (let i = 1; i < writes.length; i++) {
			expect(writes[i] - writes[i - 1]).toBeGreaterThanOrEqual(GESTURE_SYNC_MS - 1)
		}
		editor.pointerUp(ptr(1100, 800, { metaKey: true }))
		expect(store.get(a)!.x).toBeCloseTo(1100 - SIDE / 2)
		expect(store.get(a)!.y).toBeCloseTo(800 - SIDE / 2)
		expect(editor.getShape(a)).toBe(store.get(a))
		const count = writes.length
		vi.advanceTimersByTime(GESTURE_SYNC_MS * 3)
		expect(writes.length).toBe(count)
		editor.undo()
		expect(store.get(a)!.x).toBeCloseTo(500 - SIDE / 2)
	})

	it('Ziehen mit 120 Hz: höchstens 12 Schreibvorgänge je Sekunde (einschließlich Endstand)', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		let writes = 0
		store.subscribe((ids) => ids.has(a) && writes++)
		editor.pointerDown(ptr(500, 500, { metaKey: true }))
		for (let i = 1; i <= 120; i++) {
			vi.advanceTimersByTime(1000 / 120)
			editor.pointerMove(ptr(500 + i * 5, 500, { metaKey: true }))
		}
		editor.pointerUp(ptr(1100, 500, { metaKey: true }))
		expect(writes).toBeLessThanOrEqual(12)
		expect(store.get(a)!.x).toBeCloseTo(1100 - SIDE / 2)
	})

	it('Ziehen: fremde Clients bekommen nur die gedrosselten Stände', () => {
		vi.useFakeTimers()
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		linkDocs(docA, docB)
		const { editor } = setup(docA)
		const other = new BoardStore(docB)
		const a = placeNote(editor, 500, 500)
		let remote = 0
		other.subscribe((ids) => ids.has(a) && remote++)
		drag(editor, [500, 500], [3000, 500], { metaKey: true }, { release: false })
		expect(remote).toBe(0)
		vi.advanceTimersByTime(GESTURE_SYNC_MS)
		expect(remote).toBe(1)
		expect(other.get(a)!.x).toBeCloseTo(3000 - SIDE / 2)
		editor.pointerMove(ptr(3500, 500, { metaKey: true }))
		editor.pointerUp(ptr(3500, 500, { metaKey: true }))
		expect(remote).toBe(2)
		expect(other.get(a)!.x).toBeCloseTo(3500 - SIDE / 2)
	})

	it('fremd gelöschte Shape verschwindet auch während des Ziehens und wird nicht wieder angelegt', () => {
		vi.useFakeTimers()
		const docA = new Y.Doc()
		const docB = new Y.Doc()
		linkDocs(docA, docB)
		const { editor, store } = setup(docA)
		const other = new BoardStore(docB)
		const a = placeNote(editor, 500, 500)
		drag(editor, [500, 500], [1500, 500], { metaKey: true }, { release: false })
		other.delete(a)
		expect(editor.getShape(a)).toBeUndefined()
		expect(editor.getPageShapes()).toHaveLength(0)
		editor.pointerMove(ptr(1600, 500, { metaKey: true }))
		vi.advanceTimersByTime(GESTURE_SYNC_MS)
		editor.pointerUp(ptr(1600, 500, { metaKey: true }))
		expect(store.get(a)).toBeUndefined()
	})

	it('Rahmen-Zuordnung: in den Frame gezogen wird die Note Kind, heraus wieder frei', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		drag(editor, [500, 500], [6000, 1000], { metaKey: true })
		let shape = store.get(a)!
		expect(shape.parentId).toBe('frame:a')
		expect(shape.x).toBeCloseTo(1000 - SIDE / 2)
		expect(shape.y).toBeCloseTo(1000 - SIDE / 2)

		drag(editor, [6000, 1000], [3000, 1000], { metaKey: true })
		shape = store.get(a)!
		expect(shape.parentId).toBeNull()
		expect(shape.x).toBeCloseTo(3000 - SIDE / 2)
	})

	it('Griffe skalieren Notes proportional (Ecke und Kante)', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		click(editor, 500, 500)
		const left = 500 - SIDE / 2
		const right = 500 + SIDE / 2
		// Ecke unten rechts: doppelte Breite, Höhe folgt (größere Änderung gewinnt).
		drag(editor, [right, right], [right + SIDE, right + 50])
		let shape = store.get(a) as ShapeOf<'note'>
		expect(shape.props.scale).toBeCloseTo(NOTE_SCALE * 2)
		expect(shape.x).toBeCloseTo(left)
		expect(shape.y).toBeCloseTo(left)

		// Rechte Kante: halbe Breite, senkrecht mittig.
		const size = SIDE * 2
		const midY = left + size / 2
		drag(editor, [left + size, midY], [left + size / 2, midY])
		shape = store.get(a) as ShapeOf<'note'>
		expect(shape.props.scale).toBeCloseTo(NOTE_SCALE)
		expect(shape.x).toBeCloseTo(left)
		expect(shape.y).toBeCloseTo(midY - SIDE / 2)
		expect(shape.props.w).toBe(NOTE_SIZE)
	})

	it('Doppelklick auf eine Note startet die Bearbeitung', () => {
		const { editor } = setup()
		const a = placeNote(editor, 500, 500)
		editor.doubleClick(ptr(500, 500))
		expect(editor.state.editingId).toBe(a)
		// Klick daneben beendet sie.
		click(editor, 2000, 2000)
		expect(editor.state.editingId).toBeNull()
	})

	it('Doppelklick auf eine freie Stelle einer Folie meldet die Folie, nicht auf Note oder neben der Folie', () => {
		const { editor } = setup()
		const frames: string[] = []
		const stop = editor.subscribeFrameDoubleClick((id) => frames.push(id))
		// FRAME liegt bei x 5000–8200, y 0–2400
		editor.doubleClick(ptr(6000, 1000))
		expect(frames).toEqual(['frame:a'])
		// Auf einer Note in der Folie: Bearbeitung statt Folienwechsel
		const a = placeNote(editor, 7000, 1500)
		editor.doubleClick(ptr(7000, 1500))
		expect(editor.state.editingId).toBe(a)
		expect(frames).toEqual(['frame:a'])
		click(editor, 2000, 2000)
		// Neben der Folie: nichts
		editor.doubleClick(ptr(2000, 2000))
		expect(frames).toEqual(['frame:a'])
		stop()
		editor.doubleClick(ptr(6000, 1000))
		expect(frames).toEqual(['frame:a'])
	})
})

describe('Tastatur', () => {
	it('Entf löscht die Auswahl und löst Pfeil-Bindungen vorher', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		store.create(
			arrow({
				id: 'shape:pfeil',
				x: 0,
				y: 0,
				index: 'a1',
				start: { x: 0, y: 0 },
				end: { boundShapeId: a, normalizedAnchor: { x: 0.5, y: 0.5 } },
			}),
		)
		click(editor, 500, 500)
		expect(editor.keyDown(key('Delete'))).toBe(true)
		expect(store.get(a)).toBeUndefined()
		const end = (store.get('shape:pfeil') as ShapeOf<'arrow'>).props.end
		expect(isArrowBinding(end)).toBe(false)
		expect(editor.state.selectedIds).toEqual([])
	})

	it('Cmd+D dupliziert mit neuer ID, Versatz und mir als Autor', () => {
		const { editor, store } = setup()
		store.create({
			...note({ id: 'shape:fremd', x: 100, y: 100, index: 'a1' }),
			meta: { authorId: 'u-anders', authorName: 'Anders' },
		})
		click(editor, 150, 150)
		expect(editor.keyDown(key('d', { metaKey: true }))).toBe(true)
		const [copy] = editor.state.selectedIds
		expect(copy).not.toBe('shape:fremd')
		const shape = store.get(copy)!
		expect(shape.meta).toEqual({ authorId: 'u-ich', authorName: 'Ich' })
		expect(shape.x).toBeCloseTo(116)
		expect(shape.y).toBeCloseTo(116)
		expect(shape.index > 'a1').toBe(true)
	})

	it('Pfeiltasten verschieben um 1 px, mit Shift um 10 px (bei Zoom 1)', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		click(editor, 500, 500)
		const { x, y } = store.get(a)!
		editor.keyDown(key('ArrowRight'))
		editor.keyDown(key('ArrowDown', { shiftKey: true }))
		expect(store.get(a)!.x).toBeCloseTo(x + 1)
		expect(store.get(a)!.y).toBeCloseTo(y + 10)
	})

	it('Werkzeug-Kürzel V, H, N und Escape zurück zur Auswahl', () => {
		const { editor } = setup()
		editor.keyDown(key('n'))
		expect(editor.state.toolId).toBe('note')
		editor.keyDown(key('h'))
		expect(editor.state.toolId).toBe('hand')
		editor.keyDown(key('Escape'))
		expect(editor.state.toolId).toBe('select')
		editor.keyDown(key('h'))
		editor.keyDown(key('v'))
		expect(editor.state.toolId).toBe('select')
	})

	it('Hand verschiebt den Bildausschnitt', () => {
		const { editor } = setup()
		editor.setTool('hand')
		drag(editor, [500, 500], [400, 450])
		expect(editor.camera.camera).toEqual({ x: 100, y: 50, z: 1 })
	})
})

describe('Undo', () => {
	it('nimmt nur eigene Änderungen zurück, fremde bleiben', () => {
		const local = setup()
		const remoteDoc = new Y.Doc()
		const remote = new BoardStore(remoteDoc)
		remote.create(note({ id: 'shape:fremd', x: 3000, y: 3000, index: 'a1' }))
		syncDocs(local.doc, remoteDoc)

		const mine = placeNote(local.editor, 500, 500)
		click(local.editor, 500, 500)
		drag(local.editor, [500, 500], [900, 500], { metaKey: true })
		syncDocs(local.doc, remoteDoc)
		remote.update('shape:fremd', { x: 3100 })
		syncDocs(local.doc, remoteDoc)

		// Erst das Verschieben, dann das Erstellen zurück; die fremde Note bleibt samt Änderung.
		expect(local.editor.keyDown(key('z', { metaKey: true }))).toBe(true)
		expect(local.store.get(mine)!.x).toBeCloseTo(500 - SIDE / 2)
		local.editor.keyDown(key('z', { metaKey: true }))
		expect(local.store.get(mine)).toBeUndefined()
		expect(local.store.get('shape:fremd')!.x).toBe(3100)

		syncDocs(local.doc, remoteDoc)
		expect(remote.get(mine)).toBeUndefined()
		expect(remote.get('shape:fremd')).toBeDefined()

		local.editor.keyDown(key('z', { metaKey: true, shiftKey: true }))
		expect(local.store.get(mine)).toBeDefined()
	})

	it('Fremd gelöschte Shapes fallen aus der Auswahl', () => {
		const local = setup()
		const remoteDoc = new Y.Doc()
		const remote = new BoardStore(remoteDoc)
		const a = placeNote(local.editor, 500, 500)
		click(local.editor, 500, 500)
		syncDocs(local.doc, remoteDoc)
		remote.delete(a)
		syncDocs(local.doc, remoteDoc)
		expect(local.editor.state.selectedIds).toEqual([])
	})
})

describe('Zwischenablage', () => {
	it('Kopieren und Einfügen: neue IDs, Mitte am Zeiger, ich als Autor, Frame-Zuordnung', () => {
		const { editor, store } = setup()
		store.create({
			...note({ id: 'shape:x', x: 100, y: 100, index: 'a1' }),
			meta: { authorId: 'u-anders', authorName: 'Anders' },
		})
		click(editor, 150, 150)
		const json = editor.copySelected()!
		expect(json).toContain('kurs-board/shapes')

		const ids = editor.paste(CLIPBOARD_MARKER + json, { x: 6000, y: 1000 })
		expect(ids).toHaveLength(1)
		expect(ids[0]).not.toBe('shape:x')
		const pasted = store.get(ids[0])!
		expect(pasted.meta).toEqual({ authorId: 'u-ich', authorName: 'Ich' })
		expect(pasted.parentId).toBe('frame:a')
		expect(pasted.x).toBeCloseTo(1000 - 100)
		expect(pasted.y).toBeCloseTo(1000 - 100)
		expect(editor.state.selectedIds).toEqual(ids)

		// Zweites Einfügen erzeugt wieder neue IDs.
		const again = editor.paste(json, { x: 300, y: 300 })
		expect(again[0]).not.toBe(ids[0])
		expect(store.getAll()).toHaveLength(3)
	})

	it('Fremder Text wird ignoriert; Ausschneiden löscht', () => {
		const { editor, store } = setup()
		expect(editor.paste('Hallo Welt')).toEqual([])
		expect(editor.paste('{"kind":"anders"}')).toEqual([])
		const a = placeNote(editor, 500, 500)
		click(editor, 500, 500)
		const json = editor.cutSelected()
		expect(json).not.toBeNull()
		expect(store.get(a)).toBeUndefined()
		expect(editor.paste(json)).toHaveLength(1)
	})
})

describe('Textbearbeitung', () => {
	it('schreibt gedrosselt in den Store und beim Beenden sofort', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		editor.startEditing(a)
		const text = (t: string) => ({
			type: 'doc',
			content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
		})
		const read = () => (store.get(a) as ShapeOf<'note'>).props.richText

		editor.updateEditing({ props: { richText: text('H') } })
		editor.updateEditing({ props: { richText: text('Ha') } })
		expect(read()).not.toEqual(text('Ha'))
		vi.advanceTimersByTime(TEXT_COMMIT_MS - 1)
		expect(read()).not.toEqual(text('Ha'))
		vi.advanceTimersByTime(1)
		expect(read()).toEqual(text('Ha'))

		editor.updateEditing({ props: { richText: text('Hallo') } })
		editor.stopEditing()
		expect(read()).toEqual(text('Hallo'))
		expect(editor.state.editingId).toBeNull()
	})
})

describe('Schreibschutz', () => {
	it('sperrt Note-Werkzeug, Löschen und Verschieben', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		click(editor, 500, 500)
		editor.setReadOnly(true)
		editor.setTool('note')
		expect(editor.state.toolId).toBe('select')
		editor.keyDown(key('Delete'))
		expect(store.get(a)).toBeDefined()
		const x = store.get(a)!.x
		drag(editor, [500, 500], [900, 500])
		expect(store.get(a)!.x).toBe(x)
	})

	it('Rückgängig und Wiederholen (Kürzel und Aufruf) tun nichts; der Verlauf bleibt für danach', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		const b = placeNote(editor, 1500, 500)
		editor.undo()
		expect(store.get(b)).toBeUndefined()

		editor.setReadOnly(true)
		expect(editor.keyDown(key('z', { metaKey: true }))).toBe(true)
		editor.undo()
		expect(store.get(a)).toBeDefined()
		editor.keyDown(key('z', { ctrlKey: true, shiftKey: true }))
		editor.keyDown(key('y', { ctrlKey: true }))
		editor.redo()
		expect(store.get(b)).toBeUndefined()

		editor.setReadOnly(false)
		editor.redo()
		expect(store.get(b)).toBeDefined()
		editor.keyDown(key('z', { metaKey: true }))
		editor.keyDown(key('z', { metaKey: true }))
		expect(store.get(a)).toBeUndefined()
	})
})

// Typprüfung der Hilfen: note() liefert AnyShape
void (note({ id: 'shape:t' }) satisfies AnyShape)
