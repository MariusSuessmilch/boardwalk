import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnyShape, ShapeOf, ShapeType } from '../../core'
import { textDoc } from '../richtext/doc'
import { NOTE_SCALE, NOTE_SIZE } from '../shapes/note'
import { NOTE_PAD_TEMPLATE_MAX_BYTES } from '../shapes/note-pad'
import { parseClipboard, serializeClipboard, toClipboardShapes } from './clipboard'
import { click, drag, FRAME, key, ptr, setup } from './test-utils'

const SIDE = NOTE_SIZE * NOTE_SCALE

function ofType<T extends ShapeType>(shapes: readonly AnyShape[], type: T): ShapeOf<T>[] {
	return shapes.filter((s) => s.type === type) as unknown as ShapeOf<T>[]
}

/** Notizblock mittig um (x, y) über das Werkzeug; danach nichts ausgewählt. */
function placePad(editor: ReturnType<typeof setup>['editor'], x: number, y: number): string {
	editor.setTool('note-pad')
	click(editor, x, y)
	const [id] = editor.state.selectedIds
	editor.selectNone()
	return id
}

beforeEach(() => {
	vi.stubGlobal('requestAnimationFrame', () => 1)
	vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('Notizblock-Werkzeug', () => {
	it('Klick setzt einen Block mittig unter den Zeiger, danach Auswahl mit dem Block ausgewählt (ohne Textmodus)', () => {
		const { editor, store } = setup()
		editor.setStyle('color', 'violet')
		editor.setTool('note-pad')
		click(editor, 1000, 1000)
		const [pad] = ofType(store.getAll(), 'note-pad')
		expect(pad.x).toBeCloseTo(1000 - SIDE / 2)
		expect(pad.y).toBeCloseTo(1000 - SIDE / 2)
		expect(pad.props).toMatchObject({
			w: NOTE_SIZE,
			h: NOTE_SIZE,
			scale: NOTE_SCALE,
			color: 'violet',
		})
		expect(pad.meta.authorName).toBe('Ich')
		expect(editor.state).toMatchObject({ toolId: 'select', selectedIds: [pad.id], editingId: null })
	})

	it('Esc beim Setzen verwirft den Block', () => {
		const { editor, store } = setup()
		editor.setTool('note-pad')
		editor.pointerDown(ptr(1000, 1000))
		editor.keyDown(key('Escape'))
		expect(store.getAll()).toHaveLength(0)
		expect(editor.state.toolId).toBe('select')
	})
})

describe('Abziehen', () => {
	it('Ziehen zieht eine Note mit Farbe, Größe und Vorlage ab; der Block bleibt unverändert', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		editor.updateShape(padId, {
			props: { color: 'blue', size: 'l', scale: 1.5, richText: textDoc('Idee: … / Nutzen: …') },
		})
		const before = store.get(padId)!
		const page = { x: before.x, y: before.y }

		drag(editor, [1000, 1000], [1500, 1200], { metaKey: true })

		const [note] = ofType(store.getAll(), 'note')
		expect(note).toBeDefined()
		expect(note.props).toEqual({
			w: NOTE_SIZE,
			h: NOTE_SIZE,
			color: 'blue',
			size: 'l',
			scale: 1.5,
			richText: textDoc('Idee: … / Nutzen: …'),
		})
		expect(note.x).toBeCloseTo(page.x + 500)
		expect(note.y).toBeCloseTo(page.y + 200)
		expect(note.meta.authorName).toBe('Ich')
		// oben auf dem Stapel, ausgewählt, kein Textmodus
		expect(note.index > before.index).toBe(true)
		expect(editor.state).toMatchObject({ selectedIds: [note.id], editingId: null })
		expect(store.get(padId)).toEqual(before)
		expect(ofType(store.getAll(), 'note-pad')).toHaveLength(1)
	})

	it('folgt dem Zeiger schon während des Ziehens und kopiert die Vorlage (nicht geteilt)', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		editor.updateShape(padId, { props: { richText: textDoc('Vorlage') } })
		drag(editor, [1000, 1000], [1300, 1000], { metaKey: true }, { release: false })
		const live = ofType(editor.getPageShapes(), 'note')[0]
		expect(live.x).toBeCloseTo(store.get(padId)!.x + 300)
		editor.pointerUp(ptr(1300, 1000, { metaKey: true }))
		const noteId = editor.state.selectedIds[0]
		editor.updateShape(noteId, { props: { richText: textDoc('Meine Idee') } })
		expect(store.get(padId)!.props).toMatchObject({ richText: textDoc('Vorlage') })
	})

	it('ein Undo-Schritt nimmt das Abziehen samt Verschieben zurück, Redo stellt es wieder her', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		drag(editor, [1000, 1000], [1500, 1200], { metaKey: true })
		const noteId = editor.state.selectedIds[0]
		const moved = store.get(noteId)!
		editor.undo()
		expect(store.get(noteId)).toBeUndefined()
		expect(store.get(padId)).toBeDefined()
		editor.redo()
		expect(store.get(noteId)).toMatchObject({ x: moved.x, y: moved.y })
	})

	it('mehrfach abziehen ergibt mehrere Notes, jede mit eigenem Undo-Schritt', () => {
		const { editor, store } = setup()
		placePad(editor, 1000, 1000)
		drag(editor, [1000, 1000], [1500, 1000], { metaKey: true })
		drag(editor, [1000, 1000], [1000, 1500], { metaKey: true })
		expect(ofType(store.getAll(), 'note')).toHaveLength(2)
		editor.undo()
		expect(ofType(store.getAll(), 'note')).toHaveLength(1)
	})

	it('Esc während des Ziehens verwirft die Note (nichts bleibt, Undo bleibt wirkungslos)', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		drag(editor, [1000, 1000], [1400, 1000], {}, { release: false })
		expect(ofType(store.getAll(), 'note')).toHaveLength(1)
		editor.keyDown(key('Escape'))
		editor.pointerUp(ptr(1400, 1000))
		expect(ofType(store.getAll(), 'note')).toHaveLength(0)
		expect(editor.state.selectedIds).toEqual([])
		editor.undo()
		expect(store.get(padId)).toBeDefined()
	})

	it('Note landet im Frame, über dem sie losgelassen wird', () => {
		const { editor, store } = setup()
		placePad(editor, 1000, 1000)
		drag(editor, [1000, 1000], [FRAME.x + 600, 600], { metaKey: true })
		const [note] = ofType(store.getAll(), 'note')
		expect(note.parentId).toBe(FRAME.id)
	})
})

describe('Auswählen und Verschieben des Blocks', () => {
	it('Klick ohne Ziehen wählt den Block aus (keine Note); danach verschiebt Ziehen ihn', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		const start = store.get(padId)!
		click(editor, 1000, 1000)
		expect(editor.state.selectedIds).toEqual([padId])
		expect(ofType(store.getAll(), 'note')).toHaveLength(0)
		drag(editor, [1000, 1000], [1400, 1100], { metaKey: true })
		expect(ofType(store.getAll(), 'note')).toHaveLength(0)
		expect(store.get(padId)).toMatchObject({ x: start.x + 400, y: start.y + 100 })
		expect(editor.state.selectedIds).toEqual([padId])
	})

	it('Auswahlrahmen nimmt den Block mit; Ziehen einer anderen Shape der Auswahl verschiebt ihn mit', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		const noteId = editor.createNote({ x: 1600, y: 1000 })!
		editor.stopEditing()
		editor.selectNone()
		const start = store.get(padId)!
		drag(editor, [500, 500], [2000, 1500])
		expect([...editor.state.selectedIds].sort()).toEqual([padId, noteId].sort())
		drag(editor, [1600, 1000], [1600, 1300], { metaKey: true })
		expect(store.get(padId)).toMatchObject({ x: start.x, y: start.y + 300 })
		expect(ofType(store.getAll(), 'note')).toHaveLength(1)
	})

	it('Ziehen auf dem Block in einer Mehrfachauswahl verschiebt alles, statt abzuziehen', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		const noteId = editor.createNote({ x: 1600, y: 1000 })!
		editor.stopEditing()
		editor.select([padId, noteId])
		const note = store.get(noteId)!
		drag(editor, [1000, 1000], [1000, 1200], { metaKey: true })
		expect(store.get(noteId)).toMatchObject({ x: note.x, y: note.y + 200 })
		expect(ofType(store.getAll(), 'note')).toHaveLength(1)
	})

	it('Shift-Klick nimmt den Block zur Auswahl dazu, ohne abzuziehen', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		const noteId = editor.createNote({ x: 1600, y: 1000 })!
		editor.stopEditing()
		editor.select([noteId])
		click(editor, 1000, 1000, { shiftKey: true })
		expect([...editor.state.selectedIds].sort()).toEqual([noteId, padId].sort())
		expect(ofType(store.getAll(), 'note')).toHaveLength(1)
	})

	it('Mauszeiger: „grab“ über einem nicht ausgewählten Block, „grabbing“ beim Abziehen', () => {
		const { editor } = setup()
		const padId = placePad(editor, 1000, 1000)
		editor.pointerMove(ptr(1000, 1000))
		expect(editor.state.cursor).toBe('grab')
		expect(editor.state.hoveredId).toBe(padId)
		drag(editor, [1000, 1000], [1300, 1000], {}, { release: false })
		expect(editor.state.cursor).toBe('grabbing')
		editor.pointerUp(ptr(1300, 1000))
		expect(editor.state.cursor).toBeNull()
		click(editor, 1000, 1000)
		editor.pointerMove(ptr(1001, 1000))
		expect(editor.state.cursor).toBeNull()
	})
})

describe('Vorlage', () => {
	it('Doppelklick bearbeitet die Vorlage; abgezogene Notes bringen sie mit', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		click(editor, 1000, 1000)
		editor.doubleClick(ptr(1000, 1000))
		expect(editor.state.editingId).toBe(padId)
		editor.updateEditing({ props: { richText: textDoc('Idee:'), h: 260 } })
		editor.keyDown(key('Escape'))
		expect(store.get(padId)!.props).toMatchObject({ richText: textDoc('Idee:'), h: 260 })
		editor.selectNone()
		drag(editor, [1000, 1000], [1600, 1000], { metaKey: true })
		const [note] = ofType(store.getAll(), 'note')
		expect(note.props).toMatchObject({ richText: textDoc('Idee:'), h: 260 })
	})

	it('Enter am ausgewählten Block bearbeitet die Vorlage', () => {
		const { editor } = setup()
		const padId = placePad(editor, 1000, 1000)
		editor.select([padId])
		editor.keyDown(key('Enter'))
		expect(editor.state.editingId).toBe(padId)
	})
})

describe('Rechte', () => {
	it.each(['teilnehmer', 'freelancer', 'trainer'] as const)(
		'%s: anlegen, verschieben, umfärben, Größe, duplizieren, abziehen, löschen',
		(role) => {
			const { editor, store } = setup(role)
			const padId = placePad(editor, 1000, 1000)
			click(editor, 1000, 1000)
			drag(editor, [1000, 1000], [1200, 1000], { metaKey: true })
			editor.setStyle('color', 'green')
			editor.setStyle('size', 'xl')
			expect(store.get(padId)!.props).toMatchObject({ color: 'green', size: 'xl' })
			const [copy] = editor.duplicateSelected()
			expect(store.get(copy)?.type).toBe('note-pad')
			editor.selectNone()
			const pad = store.get(padId)!
			drag(editor, [pad.x + 10, pad.y + 10], [pad.x + 10, pad.y + 600], { metaKey: true })
			expect(ofType(store.getAll(), 'note')).toHaveLength(1)
			editor.select([padId, copy])
			editor.deleteSelected()
			expect(ofType(store.getAll(), 'note-pad')).toHaveLength(0)
			expect(ofType(store.getAll(), 'note')).toHaveLength(1)
		},
	)

	it('Schreibschutz: kein Abziehen, Klick wählt den Block nur aus', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		editor.setReadOnly(true)
		drag(editor, [1000, 1000], [1500, 1000])
		expect(ofType(store.getAll(), 'note')).toHaveLength(0)
		expect(editor.state.selectedIds).toEqual([padId])
		expect(editor.claimsTouch(ptr(1000, 1000))).toBe(false)
	})
})

describe('Touch', () => {
	it('Finger auf einem Block gehört der Auswahl (Abziehen bzw. Verschieben), sonst verschiebt er das Bild', () => {
		const { editor } = setup()
		const padId = placePad(editor, 1000, 1000)
		expect(editor.claimsTouch(ptr(1000, 1000))).toBe(true)
		expect(editor.claimsTouch(ptr(3000, 3000))).toBe(false)
		editor.select([padId])
		expect(editor.claimsTouch(ptr(1000, 1000))).toBe(true)
		// Im Hand-Werkzeug schwenkt ein Finger immer; der Stift zeichnet (über dem Block ebenso).
		editor.setTool('hand')
		expect(editor.claimsTouch(ptr(1000, 1000))).toBe(false)
		editor.setTool('draw')
		expect(editor.claimsTouch(ptr(1000, 1000))).toBe(true)
	})
})

describe('Zwischenablage', () => {
	it('kopiert Blöcke samt Vorlage; Vorlagen über der Höchstgröße werden nicht eingefügt', () => {
		const { editor, store } = setup()
		const padId = placePad(editor, 1000, 1000)
		editor.updateShape(padId, { props: { richText: textDoc('Vorlage') } })
		editor.select([padId])
		const json = editor.copySelected()!
		const pasted = editor.paste(json, { x: 3000, y: 3000 })
		expect(store.get(pasted[0])).toMatchObject({
			type: 'note-pad',
			props: { richText: textDoc('Vorlage') },
		})

		const huge = toClipboardShapes([store.get(padId)!], { frames: [], shapes: store })
		huge[0].props.richText = textDoc('x'.repeat(NOTE_PAD_TEMPLATE_MAX_BYTES))
		expect(parseClipboard(serializeClipboard(huge))).toBeNull()
	})
})
