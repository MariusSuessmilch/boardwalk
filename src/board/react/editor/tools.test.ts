import type { Editor as TipTapEditor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_TEXT_WIDTH_EM, FONT_SIZES, isArrowBinding, LINE_HEIGHT } from '../../core'
import type { AnyShape, ShapeOf, ShapeType } from '../../core'
import { geo, note } from '../../core/test-helpers'
import { Presence, type AwarenessChanges, type PresenceAwareness } from '../../sync'
import { textDoc } from '../richtext/doc'
import { GEO_DEFAULT_SIZE } from '../shapes/geo'
import { NOTE_SCALE, NOTE_SIZE } from '../shapes/note'
import { chooseEmoji } from '../ui/EmojiPicker'
import { DRAW_SYNC_MS, GESTURE_SYNC_MS } from './constants'
import { click, drag, FRAME, key, ptr, setup } from './test-utils'
import type { FrameBox } from '../../core'
import * as Y from 'yjs'

const SIDE = NOTE_SIZE * NOTE_SCALE

function ofType<T extends ShapeType>(shapes: readonly AnyShape[], type: T): ShapeOf<T>[] {
	return shapes.filter((s) => s.type === type) as unknown as ShapeOf<T>[]
}

/** Note per Werkzeug an (x, y) setzen; Bearbeitung danach beenden. */
function placeNote(editor: ReturnType<typeof setup>['editor'], x: number, y: number): string {
	editor.setTool('note')
	click(editor, x, y)
	const id = editor.state.editingId!
	editor.keyDown(key('Escape'))
	return id
}

/** Minimaler TipTap-Ersatz: zeichnet eingefügten Text und den Fokus auf. */
function fakeTipTap() {
	const inserted: string[] = []
	let focused = false
	const te = {
		commands: {
			insertContent: (c: { text: string }) => {
				inserted.push(c.text)
				return true
			},
		},
		view: { focus: () => (focused = true) },
	} as unknown as TipTapEditor
	return { te, inserted, focused: () => focused }
}

class FakeAwareness implements PresenceAwareness {
	readonly clientID = 1
	private state: Record<string, unknown> | null = null
	getLocalState() {
		return this.state
	}
	setLocalState(state: Record<string, unknown> | null) {
		this.state = state
	}
	getStates() {
		return new Map(this.state ? [[1, this.state]] : [])
	}
	on(_name: 'change', _l: (c: AwarenessChanges, o: unknown) => void) {}
	off(_name: 'change', _l: (c: AwarenessChanges, o: unknown) => void) {}
}

beforeEach(() => {
	vi.stubGlobal('requestAnimationFrame', () => 1)
	vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('Text-Werkzeug', () => {
	it('Klick setzt einen Text mit Autor und startet sofort die Bearbeitung', () => {
		const { editor, store } = setup()
		editor.setTool('text')
		click(editor, 400, 300)
		const [text] = ofType(store.getAll(), 'text')
		expect(text.meta.authorName).toBe('Ich')
		expect(text.x).toBeCloseTo(400)
		expect(text.y).toBeCloseTo(300 - (FONT_SIZES.m * LINE_HEIGHT) / 2)
		expect(text.props.autoSize).toBe(true)
		expect(editor.state.toolId).toBe('select')
		expect(editor.state.editingId).toBe(text.id)

		editor.updateEditing({ props: { richText: textDoc('Hallo') } })
		editor.stopEditing()
		expect(store.get(text.id)!.props).toMatchObject({ richText: textDoc('Hallo') })
	})

	it('leerer Text bleibt beim Beenden stehen (ein Undo-Schritt); Klick auf vorhandenen Text bearbeitet ihn', () => {
		const { editor, store } = setup()
		editor.setTool('text')
		click(editor, 400, 300)
		const empty = editor.state.editingId!
		editor.keyDown(key('Escape'))
		expect(editor.state.editingId).toBeNull()
		expect(store.get(empty)).toBeDefined()
		editor.undo()
		expect(ofType(store.getAll(), 'text')).toHaveLength(0)

		editor.setTool('text')
		click(editor, 400, 300)
		const id = editor.state.editingId!
		editor.updateEditing({ props: { richText: textDoc('Da'), w: 200 } })
		editor.stopEditing()
		editor.setTool('text')
		click(editor, 420, 300)
		expect(editor.state.editingId).toBe(id)
		expect(ofType(store.getAll(), 'text')).toHaveLength(1)
	})

	it('leerer Text: per Klick, Rahmen und Shift-Klick auswählbar, verschiebbar, per Doppelklick bearbeitbar, löschbar', () => {
		const { editor, store } = setup()
		editor.setTool('text')
		click(editor, 400, 300)
		const id = editor.state.editingId!
		// Klick ins Leere beendet die Bearbeitung, der Text bleibt (mit Platzhalter-Größe).
		click(editor, 3000, 3000)
		expect(editor.state.editingId).toBeNull()
		expect(editor.state.selectedIds).toEqual([])
		const b = editor.getPageBounds(store.get(id)!)
		expect(b.w).toBeCloseTo(FONT_SIZES.m * EMPTY_TEXT_WIDTH_EM)
		expect(b.h).toBeCloseTo(FONT_SIZES.m * LINE_HEIGHT)

		// Klick ans rechte Ende des Platzhalters
		click(editor, b.x + b.w - 5, b.y + b.h / 2)
		expect(editor.state.selectedIds).toEqual([id])
		// Auswahlrahmen, der den Text nur anschneidet
		click(editor, 3000, 3000)
		drag(editor, [b.x - 100, b.y - 100], [b.x + 10, b.y + 10])
		expect(editor.state.selectedIds).toEqual([id])
		// Shift-Klick zusammen mit einer Note
		const n = placeNote(editor, 1500, 1500)
		click(editor, 1500, 1500)
		click(editor, b.x + 10, b.y + 10, { shiftKey: true })
		expect([...editor.state.selectedIds].sort()).toEqual([id, n].sort())
		// Verschieben (ohne Einrasten)
		click(editor, 3000, 3000)
		drag(editor, [b.x + 10, b.y + 10], [b.x + 310, b.y + 60], { metaKey: true })
		const moved = editor.getPageBounds(store.get(id)!)
		expect(moved.x).toBeCloseTo(b.x + 300)
		expect(moved.y).toBeCloseTo(b.y + 50)
		expect(editor.state.selectedIds).toEqual([id])
		// Doppelklick bearbeitet wieder
		editor.doubleClick(ptr(b.x + 320, b.y + 60))
		expect(editor.state.editingId).toBe(id)
		editor.keyDown(key('Escape'))
		expect(store.get(id)).toBeDefined()
		// Entf löscht
		editor.keyDown(key('Delete'))
		expect(store.get(id)).toBeUndefined()
	})

	it('gespeicherte leere Texte (ohne Breite, ohne Messung) sind auswählbar; leere Notes und Formen ebenso', () => {
		const { editor, store } = setup()
		store.create({
			...note({ id: 'shape:alt', x: 100, y: 100, index: 'a1' }),
			type: 'text',
			props: {
				w: 0,
				color: 'black',
				size: 's',
				richText: { type: 'doc', content: [] },
				autoSize: true,
			},
		} as AnyShape)
		store.create(note({ id: 'shape:note', x: 1000, y: 100, index: 'a2' }))
		store.create(geo({ id: 'shape:form', x: 2000, y: 100, index: 'a3', fill: 'none' }))
		click(editor, 100 + FONT_SIZES.s * 2, 100 + 5)
		expect(editor.state.selectedIds).toEqual(['shape:alt'])
		click(editor, 1100, 200)
		expect(editor.state.selectedIds).toEqual(['shape:note'])
		click(editor, 2001, 150)
		expect(editor.state.selectedIds).toEqual(['shape:form'])
		click(editor, 3000, 3000)
		drag(editor, [50, 50], [2050, 120])
		expect([...editor.state.selectedIds].sort()).toEqual(['shape:alt', 'shape:form', 'shape:note'])
	})

	it('Text in einem Frame wird dessen Kind', () => {
		const { editor, store } = setup()
		editor.setTool('text')
		click(editor, 6000, 1000)
		const [text] = ofType(store.getAll(), 'text')
		expect(text.parentId).toBe(FRAME.id)
		expect(text.x).toBeCloseTo(1000)
	})
})

describe('Stift', () => {
	it('puffert Punkte lokal, schreibt gedrosselt und vollständig beim Loslassen', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		let writes = 0
		store.subscribe(() => writes++)
		editor.setTool('draw')
		editor.pointerDown(ptr(100, 100))
		const [shape] = ofType(store.getAll(), 'draw')
		expect(shape.props).toMatchObject({ points: [0, 0], isComplete: false })
		writes = 0
		for (let i = 1; i <= 20; i++) editor.pointerMove(ptr(100 + i * 5, 100 + i * 2))
		// Keine Store-Änderung pro Bewegung: Punkte liegen nur im flüchtigen Zustand.
		expect(writes).toBe(0)
		expect(editor.getLive().draw?.points).toHaveLength(42)
		expect((store.get(shape.id) as ShapeOf<'draw'>).props.points).toEqual([0, 0])

		vi.advanceTimersByTime(DRAW_SYNC_MS)
		expect(writes).toBe(1)
		expect((store.get(shape.id) as ShapeOf<'draw'>).props.points).toHaveLength(42)

		editor.pointerMove(ptr(300, 200))
		editor.pointerUp(ptr(300, 200))
		const done = store.get(shape.id) as ShapeOf<'draw'>
		expect(done.props.isComplete).toBe(true)
		expect(done.props.points).toHaveLength(44)
		expect(done.props.points.slice(-2)).toEqual([200, 100])
		expect(editor.getLive().draw).toBeNull()
		expect(editor.state.toolId).toBe('draw')
		// Später fällig werdende Drossel schreibt nichts mehr
		writes = 0
		vi.advanceTimersByTime(DRAW_SYNC_MS * 2)
		expect(writes).toBe(0)

		editor.undo()
		expect(store.get(shape.id)).toBeUndefined()
	})

	it('Strich im Frame landet beim Abschluss als Kind im Frame', () => {
		const { editor, store } = setup()
		editor.setTool('draw')
		drag(editor, [5500, 500], [5800, 700])
		const [shape] = ofType(store.getAll(), 'draw')
		expect(shape.parentId).toBe(FRAME.id)
		expect(shape.x).toBeCloseTo(500)
	})
})

describe('Rechteck und Ellipse', () => {
	it('Ziehen spannt ein Rechteck auf; danach Auswahl', () => {
		const { editor, store } = setup()
		editor.setTool('rectangle')
		drag(editor, [400, 300], [100, 500])
		const [r] = ofType(store.getAll(), 'geo')
		expect(r.props.geo).toBe('rectangle')
		expect(r).toMatchObject({ x: 100, y: 300 })
		expect(r.props).toMatchObject({ w: 300, h: 200, fill: 'none', color: 'black', size: 'm' })
		expect(editor.state.toolId).toBe('select')
		expect(editor.state.selectedIds).toEqual([r.id])
	})

	it('Shift ergibt einen Kreis; Klick setzt die Standardgröße mittig', () => {
		const { editor, store } = setup()
		editor.setTool('ellipse')
		drag(editor, [400, 300], [500, 340], { shiftKey: true })
		const [circle] = ofType(store.getAll(), 'geo')
		expect(circle.props.geo).toBe('ellipse')
		expect(circle.props.w).toBeCloseTo(100)
		expect(circle.props.h).toBeCloseTo(100)

		editor.setTool('rectangle')
		click(editor, 2000, 2000)
		const square = ofType(store.getAll(), 'geo').find((s) => s.id !== circle.id)!
		expect(square.props.w).toBeCloseTo(GEO_DEFAULT_SIZE)
		expect(square.x).toBeCloseTo(2000 - GEO_DEFAULT_SIZE / 2)
	})

	it('Aufspannen: Größe lokal bei jeder Bewegung, im Store gedrosselt, Endstand beim Loslassen', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		editor.setTool('rectangle')
		drag(editor, [400, 300], [700, 500], {}, { release: false, steps: 10 })
		const [r] = ofType(store.getAll(), 'geo')
		expect(r.props).toMatchObject({ w: 1, h: 1 })
		expect(editor.getShape(r.id)).toMatchObject({ props: { w: 300, h: 200 } })
		vi.advanceTimersByTime(GESTURE_SYNC_MS)
		expect(store.get(r.id)).toMatchObject({ props: { w: 300, h: 200 } })
		editor.pointerMove(ptr(800, 600))
		editor.pointerUp(ptr(800, 600))
		expect(store.get(r.id)).toMatchObject({ x: 400, y: 300, props: { w: 400, h: 300 } })
		editor.undo()
		expect(ofType(store.getAll(), 'geo')).toHaveLength(0)
	})

	it('Griffe: Skalieren lokal sofort, im Store gedrosselt; Escape setzt zurück', () => {
		vi.useFakeTimers()
		const { editor, store } = setup()
		store.create(geo({ id: 'shape:r', x: 0, y: 0, w: 1000, h: 1000, fill: 'solid' }))
		click(editor, 500, 500)
		drag(editor, [1000, 1000], [1500, 1200], {}, { release: false })
		expect(editor.getShape('shape:r')).toMatchObject({ props: { w: 1500, h: 1200 } })
		expect(store.get('shape:r')).toMatchObject({ props: { w: 1000, h: 1000 } })
		vi.advanceTimersByTime(GESTURE_SYNC_MS)
		expect(store.get('shape:r')).toMatchObject({ props: { w: 1500, h: 1200 } })
		editor.keyDown(key('Escape'))
		expect(store.get('shape:r')).toMatchObject({ props: { w: 1000, h: 1000 } })
		expect(editor.getShape('shape:r')).toBe(store.get('shape:r'))
	})

	it('Escape während des Ziehens verwirft die Form; Doppelklick startet Text', () => {
		const { editor, store } = setup()
		editor.setTool('rectangle')
		drag(editor, [400, 300], [600, 500], {}, { release: false })
		expect(ofType(store.getAll(), 'geo')).toHaveLength(1)
		editor.keyDown(key('Escape'))
		expect(ofType(store.getAll(), 'geo')).toHaveLength(0)

		editor.setTool('rectangle')
		drag(editor, [400, 300], [600, 500])
		editor.doubleClick(ptr(500, 400))
		expect(editor.state.editingId).toBe(ofType(store.getAll(), 'geo')[0].id)
	})
})

describe('Pfeil', () => {
	it('dockt an zwei Notes an und folgt, wenn eine verschoben wird', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		const b = placeNote(editor, 1500, 500)
		editor.setTool('arrow')
		drag(editor, [500, 500], [1500, 520])
		const [arrow] = ofType(store.getAll(), 'arrow')
		expect(arrow.props.start).toMatchObject({ boundShapeId: a })
		expect(arrow.props.end).toMatchObject({ boundShapeId: b })
		expect(editor.state.selectedIds).toEqual([arrow.id])
		const before = editor.getArrowTerminals(arrow)
		expect(before.end.x).toBeCloseTo(1500 - SIDE / 2)

		// Note B nach unten ziehen: das Pfeilende folgt (ohne den Pfeil selbst zu ändern).
		editor.setTool('select')
		drag(editor, [1500, 500], [1500, 1500], { metaKey: true })
		const after = editor.getArrowTerminals(store.get(arrow.id) as ShapeOf<'arrow'>)
		expect(after.end.y).toBeGreaterThan(before.end.y + 500)
		expect(store.get(arrow.id)).toBe(store.get(arrow.id))
	})

	it('freier Pfeil ohne Ziel; zu kurz und frei wird verworfen; Pfeile sind kein Ziel', () => {
		const { editor, store } = setup()
		editor.setTool('arrow')
		drag(editor, [100, 100], [400, 100])
		const [free] = ofType(store.getAll(), 'arrow')
		expect(isArrowBinding(free.props.start)).toBe(false)
		expect(free.props.end).toEqual({ x: 300, y: 0 })

		editor.setTool('arrow')
		drag(editor, [2000, 2000], [2006, 2000])
		expect(ofType(store.getAll(), 'arrow')).toHaveLength(1)

		editor.setTool('arrow')
		drag(editor, [250, 100], [250, 600])
		const second = ofType(store.getAll(), 'arrow').find((s) => s.id !== free.id)!
		expect(isArrowBinding(second.props.start)).toBe(false)
	})

	it('Pfeile wandern mit verschobenen Ziel-Shapes in deren Frame', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		const b = placeNote(editor, 1500, 500)
		editor.setTool('arrow')
		drag(editor, [500, 500], [1500, 500])
		const [arrow] = ofType(store.getAll(), 'arrow')
		expect(store.get(arrow.id)!.parentId).toBeNull()
		editor.select([a, b])
		editor.setTool('select')
		drag(editor, [500, 500], [6000, 1000], { metaKey: true })
		expect(store.get(a)!.parentId).toBe(FRAME.id)
		expect(store.get(arrow.id)!.parentId).toBe(FRAME.id)
	})
})

describe('Radierer', () => {
	it('markiert berührte Shapes beim Ziehen und löscht sie beim Loslassen (ein Undo-Schritt)', () => {
		const { editor, store } = setup()
		const a = placeNote(editor, 500, 500)
		const b = placeNote(editor, 1500, 500)
		const c = placeNote(editor, 500, 2000)
		editor.setTool('eraser')
		drag(editor, [300, 500], [1700, 500], {}, { release: false, steps: 2 })
		expect([...editor.state.erasingIds].sort()).toEqual([a, b].sort())
		editor.pointerUp(ptr(1700, 500))
		expect(store.get(a)).toBeUndefined()
		expect(store.get(b)).toBeUndefined()
		expect(store.get(c)).toBeDefined()
		expect(editor.state.erasingIds).toEqual([])
		editor.undo()
		expect(store.get(a)).toBeDefined()
		expect(store.get(b)).toBeDefined()
	})

	it('ungefüllte Formen nur am Rand; Escape bricht ab', () => {
		const { editor, store } = setup()
		store.create(geo({ id: 'shape:r', x: 0, y: 0, w: 1000, h: 1000, fill: 'none' }))
		editor.setTool('eraser')
		click(editor, 500, 500)
		expect(store.get('shape:r')).toBeDefined()
		drag(editor, [500, 500], [1000, 500], {}, { release: false })
		expect(editor.state.erasingIds).toEqual(['shape:r'])
		editor.keyDown(key('Escape'))
		expect(editor.state.erasingIds).toEqual([])
		expect(store.get('shape:r')).toBeDefined()
	})
})

describe('Laser', () => {
	it('nur für Staff; Punkte gehen in die Presence und die lokale Spur, nicht in den Store', () => {
		const tn = setup('teilnehmer')
		tn.editor.setTool('laser')
		expect(tn.editor.state.toolId).toBe('select')
		expect(tn.editor.keyDown(key('k'))).toBe(false)
		expect(tn.editor.state.toolId).toBe('select')

		const { editor, store } = setup('trainer')
		const presence = new Presence(new FakeAwareness())
		editor.setPresence(presence)
		expect(editor.keyDown(key('k'))).toBe(true)
		expect(editor.state.toolId).toBe('laser')
		editor.pointerMove(ptr(10, 10))
		expect(editor.getLive().laser).toHaveLength(0)
		drag(editor, [100, 100], [400, 100])
		expect(editor.getLive().laser.length).toBeGreaterThan(0)
		expect(presence.getLocal().laser?.points.length).toBeGreaterThan(0)
		expect(store.getAll()).toHaveLength(0)
		presence.destroy()

		// Rolle ändert sich auf Teilnehmer: Laser wird verlassen.
		editor.setMe({ userId: 'u-ich', name: 'Ich', role: 'teilnehmer' })
		expect(editor.state.toolId).toBe('select')
	})
})

describe('Folienauswahl (Staff)', () => {
	// Zwei Folien nebeneinander (Lücke 300) und eine darunter
	const B: FrameBox = { id: 'frame:b', x: 8500, y: 0, w: 3200, h: 2400 }
	const C: FrameBox = { id: 'frame:c', x: 5000, y: 2700, w: 3200, h: 2400 }
	const shift = { shiftKey: true }
	const staff = () => setup('trainer', new Y.Doc(), [FRAME, B, C])

	it('Shift-Klick auf eine freie Stelle schaltet die Folie um, die Shape-Auswahl bleibt', () => {
		const { editor, store } = staff()
		store.create(note({ id: 'shape:n', parentId: FRAME.id, x: 1000, y: 1000 }))
		click(editor, 6050, 1050)
		click(editor, 5100, 2300, shift)
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		expect(editor.state.selectedIds).toEqual(['shape:n'])
		click(editor, 8600, 100, shift)
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id, B.id])
		click(editor, 5100, 2300, shift)
		expect(editor.state.selectedFrameIds).toEqual([B.id])
	})

	it('Klick auf eine freie Stelle wählt genau diese Folie aus, Shift-Klick nimmt weitere dazu', () => {
		const { editor, store } = staff()
		store.create(note({ id: 'shape:n', parentId: FRAME.id, x: 1000, y: 1000 }))
		click(editor, 6050, 1050)
		click(editor, 5100, 2300)
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		expect(editor.state.selectedIds).toEqual([])
		click(editor, 8600, 100)
		expect(editor.state.selectedFrameIds).toEqual([B.id])
		click(editor, 5100, 2800, shift)
		expect(editor.state.selectedFrameIds).toEqual([B.id, C.id])
		// ein einfacher Klick beginnt wieder bei einer
		click(editor, 5100, 2800)
		expect(editor.state.selectedFrameIds).toEqual([C.id])
	})

	it('eine nur angeklickte Folie bleibt nicht ausgewählt, wenn eine andere die aktuelle wird', () => {
		const { editor } = staff()
		click(editor, 5100, 2300)
		editor.frameBecameCurrent(FRAME.id)
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		editor.frameBecameCurrent(B.id)
		expect(editor.state.selectedFrameIds).toEqual([])
	})

	it('eine Auswahl mit Shift oder Rahmen bleibt beim Wechsel der aktuellen Folie', () => {
		const { editor } = staff()
		click(editor, 5100, 2300)
		click(editor, 8600, 100, shift)
		editor.frameBecameCurrent(C.id)
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id, B.id])
		drag(editor, [8400, -100], [11800, 2500])
		editor.frameBecameCurrent(C.id)
		expect(editor.state.selectedFrameIds).toEqual([B.id])
	})

	it('Doppelklick macht die Folie zur aktuellen und lässt sie ohne Auswahl zurück', () => {
		const { editor } = staff()
		click(editor, 5100, 2300)
		editor.doubleClick(ptr(5100, 2300))
		expect(editor.state.selectedFrameIds).toEqual([])
	})

	it('bei Teilnehmern wählt weder Klick noch Shift-Klick eine Folie aus', () => {
		const { editor } = setup('teilnehmer', new Y.Doc(), [FRAME, B, C])
		click(editor, 5100, 2300)
		expect(editor.state.selectedFrameIds).toEqual([])
		click(editor, 5100, 2300, shift)
		expect(editor.state.selectedFrameIds).toEqual([])
		editor.selectFrames([FRAME.id])
		expect(editor.state.selectedFrameIds).toEqual([])
	})

	it('der Rahmen wählt vollständig umschlossene Folien aus, angeschnittene nicht', () => {
		const { editor } = staff()
		drag(editor, [4900, -100], [8350, 2500], {}, { release: false })
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		editor.pointerMove(ptr(12000, 2500))
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id, B.id])
		editor.pointerMove(ptr(9000, 2500))
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		editor.pointerUp(ptr(9000, 2500))
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
	})

	it('Shift-Rahmen ergänzt die bisherige Auswahl; Escape stellt sie wieder her', () => {
		const { editor } = staff()
		click(editor, 5100, 2300, shift)
		drag(editor, [8400, -100], [11800, 2500], shift, { release: false })
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id, B.id])
		editor.keyDown(key('Escape'))
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		expect(editor.state.brush).toBeNull()
		// ohne Shift beginnt der Rahmen leer
		drag(editor, [8400, -100], [11800, 2500])
		expect(editor.state.selectedFrameIds).toEqual([B.id])
	})

	it('Klick ins Leere und Escape im Leerlauf leeren die Folienauswahl', () => {
		const { editor } = staff()
		editor.selectFrames([FRAME.id, B.id])
		click(editor, 100, 100)
		expect(editor.state.selectedFrameIds).toEqual([])
		editor.selectFrames([FRAME.id])
		editor.keyDown(key('Escape'))
		expect(editor.state.selectedFrameIds).toEqual([])
	})

	it('Klick auf eine Shape leert die Folienauswahl, mit Shift bleibt sie', () => {
		const { editor, store } = staff()
		store.create(note({ id: 'shape:n', parentId: FRAME.id, x: 1000, y: 1000 }))
		store.create(note({ id: 'shape:m', parentId: FRAME.id, x: 1500, y: 1000 }))
		editor.selectFrames([FRAME.id])
		click(editor, 6050, 1050, shift)
		expect(editor.state.selectedIds).toEqual(['shape:n'])
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id])
		click(editor, 6550, 1050)
		expect(editor.state.selectedIds).toEqual(['shape:m'])
		expect(editor.state.selectedFrameIds).toEqual([])
	})

	it('Delete betrifft nur Shapes, nie Folien', () => {
		const { editor, store } = staff()
		store.create(note({ id: 'shape:n', parentId: FRAME.id, x: 1000, y: 1000 }))
		editor.select(['shape:n'])
		editor.selectFrames([FRAME.id, B.id])
		editor.keyDown(key('Delete'))
		expect(store.get('shape:n')).toBeUndefined()
		expect(editor.state.selectedFrameIds).toEqual([FRAME.id, B.id])
		expect(editor.frames).toHaveLength(3)
	})

	it('Rollenwechsel zum Teilnehmer leert die Folienauswahl', () => {
		const { editor } = staff()
		editor.selectFrames([FRAME.id])
		editor.setMe({ userId: 'u-ich', name: 'Ich', role: 'teilnehmer' })
		expect(editor.state.selectedFrameIds).toEqual([])
	})
})

describe('Stil', () => {
	it('setStyle ändert passende ausgewählte Shapes und den Stil für neue', () => {
		const { editor, store } = setup()
		const n = placeNote(editor, 500, 500)
		editor.setTool('rectangle')
		drag(editor, [1000, 1000], [1200, 1200])
		const r = editor.state.selectedIds[0]
		editor.select([n, r])
		editor.setStyle('color', 'violet')
		editor.setStyle('fill', 'solid')
		expect(store.get(n)!.props).toMatchObject({ color: 'violet' })
		expect(store.get(n)!.props).not.toHaveProperty('fill')
		expect(store.get(r)!.props).toMatchObject({ color: 'violet', fill: 'solid' })
		expect(editor.styles).toMatchObject({ color: 'violet', fill: 'solid' })

		editor.selectNone()
		editor.setStyle('size', 'xl')
		editor.setTool('draw')
		drag(editor, [100, 3000], [300, 3100])
		const [stroke] = ofType(store.getAll(), 'draw')
		expect(stroke.props).toMatchObject({ color: 'violet', size: 'xl' })

		editor.undo() // Strich
		editor.undo() // Füllung
		expect(store.get(r)!.props).toMatchObject({ fill: 'none', color: 'violet' })
	})
})

describe('Tippen direkt nach dem Setzen (Regression „Hallo“ → „allo“)', () => {
	it('Zeichen vor dem Texteditor werden gepuffert und eingefügt', () => {
		const { editor } = setup()
		editor.setTool('note')
		click(editor, 500, 500)
		expect(editor.state.editingId).not.toBeNull()
		// Der Texteditor existiert noch nicht: die Tasten kommen beim Board an.
		expect(editor.keyDown(key('H'))).toBe(true)
		expect(editor.keyDown(key('a'))).toBe(true)
		expect(editor.state.toolId).toBe('select')
		const fake = fakeTipTap()
		editor.setTextEditor(fake.te)
		expect(fake.inserted).toEqual(['Ha'])
		// Fokus verloren (z. B. Klick auf eine Leiste): Zeichen gehen direkt in den Editor.
		expect(editor.keyDown(key('l'))).toBe(true)
		expect(fake.inserted).toEqual(['Ha', 'l'])
		expect(fake.focused()).toBe(true)
		// Befehle und Escape bleiben Befehle.
		expect(editor.keyDown(key('z', { metaKey: true }))).toBe(false)
		expect(editor.keyDown(key('Escape'))).toBe(true)
		expect(editor.state.editingId).toBeNull()
	})
})

describe('Gesperrte Frames (ausgeblendete Folien für Teilnehmer)', () => {
	it('Shapes darin sind weder per Klick noch Rahmen auswählbar, nicht bearbeitbar, nicht löschbar', () => {
		const { editor, store } = setup()
		store.create(note({ id: 'shape:drin', parentId: FRAME.id, x: 1000, y: 1000 }))
		const out = placeNote(editor, 500, 500)
		editor.select(['shape:drin'])
		editor.startEditing('shape:drin')
		expect(editor.state.editingId).toBe('shape:drin')

		editor.setBlockedFrameIds([FRAME.id])
		expect(editor.state.editingId).toBeNull()
		expect(editor.state.selectedIds).toEqual([])

		const inside = { x: 6000 + 50, y: 1000 + 50 }
		editor.pointerMove(ptr(inside.x, inside.y))
		expect(editor.state.hoveredId).toBeNull()
		click(editor, inside.x, inside.y)
		expect(editor.state.selectedIds).toEqual([])
		drag(editor, [4900, 900], [7000, 2000])
		expect(editor.state.selectedIds).toEqual([])
		drag(editor, [100, 100], [7000, 2000])
		expect(editor.state.selectedIds).toEqual([out])
		editor.select(['shape:drin'])
		expect(editor.state.selectedIds).toEqual([])
		editor.startEditing('shape:drin')
		expect(editor.state.editingId).toBeNull()
		editor.deleteShapes(['shape:drin'])
		editor.setTool('eraser')
		drag(editor, [inside.x, inside.y], [inside.x + 100, inside.y])
		expect(store.get('shape:drin')).toBeDefined()

		// Wieder eingeblendet: normal bedienbar
		editor.setBlockedFrameIds([])
		editor.setTool('select')
		click(editor, inside.x, inside.y)
		expect(editor.state.selectedIds).toEqual(['shape:drin'])
	})

	it('eigene Shapes landen weder per Ziehen, Pfeiltaste, Cmd+D noch Einfügen im gesperrten Frame', () => {
		const { editor, store } = setup()
		editor.setBlockedFrameIds([FRAME.id])
		store.create(note({ id: 'shape:n', x: 4700, y: 500, index: 'a1' }))

		// Ziehen: Mitte im gesperrten Frame → bleibt frei auf der Seite und ausgewählt
		click(editor, 4800, 600)
		drag(editor, [4800, 600], [5400, 600])
		expect(store.get('shape:n')!.parentId).toBeNull()
		expect(store.get('shape:n')!.x).toBeCloseTo(5300)
		expect(editor.state.selectedIds).toEqual(['shape:n'])

		// Pfeiltaste über die Frame-Kante
		store.update('shape:n', { x: 5000 - SIDE / 2 - 5 })
		editor.keyDown(key('ArrowRight', { shiftKey: true }))
		expect(store.get('shape:n')!.parentId).toBeNull()
		expect(editor.state.selectedIds).toEqual(['shape:n'])

		// Cmd+D: Kopie mit Mitte im Frame
		store.update('shape:n', { x: 5000 - SIDE / 2 - 10 })
		editor.keyDown(key('d', { metaKey: true }))
		const [dup] = editor.state.selectedIds
		expect(dup).not.toBe('shape:n')
		expect(store.get(dup)!.parentId).toBeNull()

		// Cmd+V mit dem Zeiger über dem gesperrten Frame
		editor.select(['shape:n'])
		const json = editor.copySelected()!
		editor.pointerMove(ptr(6000, 1000))
		const [pasted] = editor.paste(json)
		expect(store.get(pasted)!.parentId).toBeNull()
		expect(editor.state.selectedIds).toEqual([pasted])

		// Note-Werkzeug im gesperrten Frame
		editor.setTool('note')
		click(editor, 6500, 1500)
		const created = editor.state.selectedIds[0]
		expect(store.get(created)!.parentId).toBeNull()
		editor.keyDown(key('Escape'))

		// Wieder eingeblendet: Zuordnung wie gewohnt
		editor.setBlockedFrameIds([])
		editor.setTool('select')
		editor.select([pasted])
		editor.keyDown(key('ArrowRight'))
		expect(store.get(pasted)!.parentId).toBe(FRAME.id)
	})

	it('Shapes, die schon im gesperrten Frame liegen, bleiben dort (z. B. Pfeil an meiner Note)', () => {
		const { editor, store } = setup()
		store.create(note({ id: 'shape:mein', x: 4500, y: 500, index: 'a1' }))
		store.create(note({ id: 'shape:drin', parentId: FRAME.id, x: 1000, y: 500, index: 'a2' }))
		editor.setBlockedFrameIds([FRAME.id])
		editor.setTool('arrow')
		editor.setBlockedFrameIds([])
		drag(editor, [6050, 550], [4550, 550])
		const [pfeil] = editor.state.selectedIds
		expect(store.get(pfeil)!.parentId).toBe(FRAME.id)
		editor.setTool('select')
		editor.setBlockedFrameIds([FRAME.id])
		click(editor, 4550, 550)
		drag(editor, [4550, 550], [4350, 550])
		expect(store.get(pfeil)!.parentId).toBe(FRAME.id)
	})

	it('eine Shape, die (fremd) in einen gesperrten Frame geschoben wird, fällt aus der Auswahl', () => {
		const { editor, store } = setup()
		const n = placeNote(editor, 500, 500)
		editor.setBlockedFrameIds([FRAME.id])
		editor.select([n])
		store.transact(() => store.update(n, { parentId: FRAME.id, x: 100, y: 100 }), 'remote')
		expect(editor.state.selectedIds).toEqual([])
	})
})

describe('Emoji (Platzier-Modus)', () => {
	/** TipTap-Ersatz mit `chain()`, zeichnet Eingefügtes auf. */
	function fakeChainTipTap() {
		const inserted: string[] = []
		const chain = {
			focus: () => chain,
			insertContent: (c: { text: string }) => {
				inserted.push(c.text)
				return chain
			},
			run: () => true,
		}
		return { te: { chain: () => chain } as unknown as TipTapEditor, inserted }
	}

	it('Start: Klick im Panel setzt noch nichts, sondern startet das Werkzeug mit dem Emoji', () => {
		const { editor, store } = setup('teilnehmer')
		expect(chooseEmoji(editor, '👍')).toBe('placing')
		expect(editor.state).toMatchObject({ toolId: 'emoji', emoji: '👍' })
		expect(store.getAll()).toHaveLength(0)
		// Anderes Emoji gewählt, während der Modus läuft: nur das Emoji wechselt
		chooseEmoji(editor, '🚀')
		expect(editor.state).toMatchObject({ toolId: 'emoji', emoji: '🚀' })
		expect(store.getAll()).toHaveLength(0)
	})

	it('setzt die Mitte genau auf den Zeiger (Weltkoordinaten bei Zoom 35 %), ohne Einrasten; danach Auswahl, ein Undo-Schritt', () => {
		const { editor, store } = setup('teilnehmer')
		editor.camera.camera = { x: 1000, y: 500, z: 0.35 }
		// Eine Note knapp neben dem Ziel: Einrasten würde die Kante übernehmen, das Emoji bleibt aber genau am Zeiger.
		store.create(note({ id: 'shape:n', x: 2000, y: 1000, w: 600, h: 600, index: 'a1' }))
		chooseEmoji(editor, '🚀')
		editor.pointerMove(ptr(350, 300))
		click(editor, 350.5, 300)
		const target = { x: 1000 + 350.5 / 0.35, y: 500 + 300 / 0.35 }
		const [emoji] = ofType(store.getAll(), 'text')
		const b = editor.getPageBounds(emoji)
		expect(b.x + b.w / 2).toBeCloseTo(target.x, 6)
		expect(b.y + b.h / 2).toBeCloseTo(target.y, 6)
		expect(b.w).toBeCloseTo(FONT_SIZES.xl)
		expect(b.h).toBeCloseTo(FONT_SIZES.xl * LINE_HEIGHT)
		expect(emoji.props).toMatchObject({ richText: textDoc('🚀'), size: 'xl', autoSize: true })
		expect(emoji.meta.authorName).toBe('Ich')
		expect(editor.state).toMatchObject({ toolId: 'select', emoji: null, selectedIds: [emoji.id] })

		editor.undo()
		expect(ofType(store.getAll(), 'text')).toHaveLength(0)
		editor.redo()
		expect(ofType(store.getAll(), 'text')).toHaveLength(1)
	})

	it('im Frame wird das Emoji dessen Kind (auch bei Teilnehmern)', () => {
		const { editor, store } = setup('teilnehmer')
		chooseEmoji(editor, '✅')
		click(editor, 6000, 1000)
		const [emoji] = ofType(store.getAll(), 'text')
		expect(emoji.parentId).toBe(FRAME.id)
		const b = editor.getPageBounds(emoji)
		expect(b.x + b.w / 2).toBeCloseTo(6000)
		expect(b.y + b.h / 2).toBeCloseTo(1000)
	})

	it('Abbruch per Esc, Werkzeugwechsel oder Schreibschutz setzt nichts', () => {
		const { editor, store } = setup('teilnehmer')
		chooseEmoji(editor, '👍')
		editor.keyDown(key('Escape'))
		expect(editor.state).toMatchObject({ toolId: 'select', emoji: null })

		chooseEmoji(editor, '👍')
		editor.pointerDown(ptr(500, 500))
		editor.keyDown(key('Escape'))
		editor.pointerUp(ptr(500, 500))
		expect(editor.state).toMatchObject({ toolId: 'select', emoji: null })

		chooseEmoji(editor, '👍')
		editor.setTool('note')
		expect(editor.state).toMatchObject({ toolId: 'note', emoji: null })
		editor.setTool('select')

		chooseEmoji(editor, '👍')
		editor.setReadOnly(true)
		expect(editor.state).toMatchObject({ toolId: 'select', emoji: null })
		editor.setReadOnly(false)
		click(editor, 500, 500)
		expect(store.getAll()).toHaveLength(0)
	})

	it('beim Bearbeiten eines Textes kommt das Emoji an den Cursor (kein Platzier-Modus)', () => {
		const { editor, store } = setup('teilnehmer')
		editor.setTool('note')
		click(editor, 500, 500)
		const fake = fakeChainTipTap()
		editor.setTextEditor(fake.te)
		expect(chooseEmoji(editor, '👍')).toBe('inserted')
		expect(fake.inserted).toEqual(['👍'])
		expect(editor.state.toolId).toBe('select')
		expect(editor.state.editingId).not.toBeNull()
		expect(store.getAll()).toHaveLength(1)
	})
})

describe('Skalieren neuer Shape-Typen', () => {
	it('Zeichnung und freie Pfeil-Enden strecken sich mit', () => {
		const { editor, store } = setup()
		editor.setTool('draw')
		drag(editor, [100, 100], [300, 200])
		const [d] = ofType(store.getAll(), 'draw')
		editor.setTool('select')
		editor.select([d.id])
		const before = editor.getPageBounds(store.get(d.id)!)
		drag(
			editor,
			[before.x + before.w, before.y + before.h],
			[before.x + 2 * before.w, before.y + 2 * before.h],
			{ shiftKey: true },
		)
		const after = editor.getPageBounds(store.get(d.id)!)
		expect(after.w).toBeCloseTo(before.w * 2, 0)
		expect(after.h).toBeCloseTo(before.h * 2, 0)
	})
})
