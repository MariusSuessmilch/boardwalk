// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureManifest } from './__fixtures__/manifest'
import { BoardCanvas } from './BoardCanvas'
import { ShortcutHelp } from './chrome/ShortcutHelp'
import { CAMERA_IDLE_MS } from './constants'
import { BoardEditorProvider } from './editor/context'
import { setup } from './editor/test-utils'
import { layoutFrames } from './layout'
import { ownsPointer } from './pointer'

type Editor = ReturnType<typeof setup>['editor']

beforeEach(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	)
	// jsdom kennt kein Zeiger-Einfangen
	Element.prototype.setPointerCapture = () => {}
})

afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('BoardCanvas: Weltebene beim Zoomen', () => {
	/*
	 * Mit will-change: transform während der Bewegung legte Chrome jede Folie in eine eigene Compositor-Ebene und
	 * rasterte sie zu Beginn jeder Bewegung neu; bei knappem GPU-Speicher fehlten Kacheln (Folien waagerecht
	 * abgeschnitten, Flackern). Die Welt bleibt deshalb immer ohne will-change.
	 */
	it('setzt beim Zoomen kein will-change an der Welt, auch nicht mitten in der Bewegung', () => {
		vi.useFakeTimers()
		const { editor } = setup()
		editor.camera.viewport = { w: 1512, h: 806 }
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<BoardCanvas layouts={layoutFrames(fixtureManifest)} editor={editor} onOpenDoc={() => {}} />
			</BoardEditorProvider>,
		)
		const world = container.querySelector<HTMLElement>('.board-world')!
		// Strg+Rad-Strom: je Bild ein kleiner Zoomschritt
		for (let i = 0; i < 20; i++) {
			act(() => {
				editor.camera.set({ x: 60000, y: 58000, z: 0.35 * 0.98 ** i })
				vi.advanceTimersByTime(16)
			})
			expect(world.style.transform).toContain(`scale(${0.35 * 0.98 ** i})`)
			expect(world.style.willChange).toBe('')
		}
		act(() => {
			vi.advanceTimersByTime(CAMERA_IDLE_MS + 50)
		})
		expect(world.style.willChange).toBe('')
	})
})

describe('BoardCanvas: Leertaste auf einem Knopf der Quiz-Karte', () => {
	function aufbau() {
		const { editor } = setup()
		editor.camera.viewport = { w: 1512, h: 806 }
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<BoardCanvas layouts={layoutFrames(fixtureManifest)} editor={editor} onOpenDoc={() => {}} />
			</BoardEditorProvider>,
		)
		const wurzel = container.querySelector<HTMLElement>('.board-viewport')!
		const karte = document.createElement('div')
		karte.setAttribute('data-board-quiz', 'frame:x#1')
		const knopf = document.createElement('button')
		karte.append(knopf)
		wurzel.append(karte)
		return { wurzel: wurzel as HTMLElement, knopf }
	}
	const leertaste = (ziel: HTMLElement) => {
		const e = new KeyboardEvent('keydown', {
			code: 'Space',
			key: ' ',
			bubbles: true,
			cancelable: true,
		})
		ziel.dispatchEvent(e)
		return e
	}

	/** jsdom kennt `:focus-visible` nicht verlässlich: der Test legt fest, ob der Fokus von der Tastatur kommt. */
	function mitFokusart(tastatur: boolean, ziel: Element, lauf: () => void) {
		const original = Element.prototype.matches
		const matches = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
			this: Element,
			sel: string,
		) {
			return sel === ':focus-visible' ? tastatur && this === ziel : original.call(this, sel)
		})
		try {
			lauf()
		} finally {
			matches.mockRestore()
		}
	}

	it('Knopf mit Mausfokus: die Leertaste gehört dem Board (Verschieben), der Knopf löst nicht aus', () => {
		const { wurzel, knopf } = aufbau()
		mitFokusart(false, knopf, () => {
			knopf.focus()
			const e = leertaste(knopf)
			expect(e.defaultPrevented).toBe(true)
			expect(wurzel.dataset.space).toBeDefined()
		})
	})

	it('Knopf mit Tastaturfokus (:focus-visible): der Knopf löst selbst aus, das Board nimmt die Taste nicht', () => {
		const { wurzel, knopf } = aufbau()
		mitFokusart(true, knopf, () => {
			knopf.focus()
			const e = leertaste(knopf)
			expect(e.defaultPrevented).toBe(false)
			expect(wurzel.dataset.space).toBeUndefined()
		})
	})
})

describe('ownsPointer', () => {
	it('gilt für die ganze Quiz-Karte, auch die Fläche ohne Knopf', () => {
		const karte = document.createElement('div')
		karte.setAttribute('data-board-quiz', 'frame:x#1')
		const flaeche = document.createElement('p')
		karte.append(flaeche)
		expect(ownsPointer(karte)).toBe(true)
		expect(ownsPointer(flaeche)).toBe(true)
		expect(ownsPointer(document.createElement('div'))).toBe(false)
		expect(ownsPointer(null)).toBe(false)
	})
})

function renderCanvas(editor: Editor, extra?: ReactNode) {
	const ui = (more?: ReactNode) => (
		<BoardEditorProvider editor={editor}>
			<BoardCanvas layouts={[]} editor={editor} onOpenDoc={() => {}} />
			{more}
		</BoardEditorProvider>
	)
	const utils = render(ui(extra))
	const viewport = utils.container.querySelector<HTMLElement>('.board-viewport')!
	return { ...utils, viewport, rerenderWith: (more?: ReactNode) => utils.rerender(ui(more)) }
}

/** Note anlegen; danach ist sie ausgewählt. */
function selectedNote(editor: Editor): string {
	let id = ''
	act(() => {
		id = editor.createNote({ x: 500, y: 500 })!
	})
	expect(editor.state.selectedIds).toEqual([id])
	return id
}

/** Fokus wie per Tab: Der Browser setzt dann `:focus-visible`. */
function focusByKeyboard(el: HTMLElement) {
	fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab' })
	act(() => el.focus())
}

/** Fokus wie per Mausklick (Chrome fokussiert Knöpfe beim Klick): ohne `:focus-visible`. */
function focusByMouse(el: HTMLElement) {
	fireEvent.mouseDown(el)
	act(() => el.focus())
}

/** Taste am fokussierten Element; `true` = Standardaktion nicht verhindert. */
const press = (k: string, code?: string) =>
	fireEvent.keyDown(document.activeElement ?? document.body, { key: k, code })

describe('Tastenkürzel und Fokus', () => {
	it('Hilfe-Dialog offen: Entf löscht nicht, Buchstaben wechseln kein Werkzeug, Escape schließt nur den Dialog', () => {
		const { editor, store } = setup()
		const onClose = vi.fn()
		const { rerenderWith } = renderCanvas(editor)
		const id = selectedNote(editor)
		const x = store.get(id)!.x
		rerenderWith(<ShortcutHelp tools={[]} onClose={onClose} />)
		expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull()

		press('Delete')
		press('Backspace')
		press('d')
		press('ArrowRight')
		expect(store.get(id)?.x).toBe(x)
		expect(editor.state.toolId).toBe('select')

		// Fokus außerhalb (z. B. Klick auf den Text des Dialogs): solange er offen ist, ruht das Board trotzdem.
		act(() => (document.activeElement as HTMLElement).blur())
		press('Delete')
		expect(store.get(id)).toBeDefined()

		press('Escape')
		expect(onClose).toHaveBeenCalledTimes(1)
		expect(editor.state.selectedIds).toEqual([id])

		// Geschlossen: Kürzel gelten wieder.
		rerenderWith()
		press('Delete')
		expect(store.get(id)).toBeUndefined()
	})

	it.each(['dialog', 'menu', 'listbox'])(
		'Fokus in einem Element mit role="%s" (Panel, Popover, Menü, Liste): Board-Kürzel ruhen',
		(role) => {
			const { editor, store } = setup()
			const { container } = renderCanvas(
				editor,
				<div role={role}>
					<button type="button">Knopf</button>
				</div>,
			)
			const id = selectedNote(editor)
			const x = store.get(id)!.x
			focusByMouse(container.querySelector('button')!)

			press('Delete')
			press('n')
			press('ArrowLeft')
			press('Escape')
			press('z', 'KeyZ')
			expect(store.get(id)?.x).toBe(x)
			expect(editor.state.toolId).toBe('select')
			expect(editor.state.selectedIds).toEqual([id])
		},
	)

	it('Knopf mit Tastatur-Fokus: Enter und Leertaste gehen an den Knopf, nicht ans Board', () => {
		const { editor } = setup()
		const { container, viewport } = renderCanvas(
			editor,
			<div role="toolbar">
				<button type="button">Knopf</button>
			</div>,
		)
		selectedNote(editor)
		focusByKeyboard(container.querySelector('button')!)

		expect(press('Enter')).toBe(true)
		expect(editor.state.editingId).toBeNull()
		expect(press(' ', 'Space')).toBe(true)
		expect(viewport.dataset.space).toBeUndefined()

		// Danach mit der Maus auf denselben Knopf: Fokus bleibt, gilt aber nicht mehr als Tastatur-Fokus.
		fireEvent.pointerDown(document.activeElement!, { pointerType: 'mouse', button: 0 })
		expect(press(' ', 'Space')).toBe(false)
		expect(viewport.dataset.space).toBe('')
	})

	it('Knopf per Klick fokussiert: Leertaste schwenkt, Enter bearbeitet die Auswahl (wie bisher)', () => {
		const { editor } = setup()
		const { container, viewport } = renderCanvas(
			editor,
			<div role="toolbar">
				<button type="button">Knopf</button>
			</div>,
		)
		const id = selectedNote(editor)
		focusByMouse(container.querySelector('button')!)

		expect(press(' ', 'Space')).toBe(false)
		expect(viewport.dataset.space).toBe('')
		fireEvent.keyUp(document.activeElement!, { key: ' ', code: 'Space' })
		expect(press('Enter')).toBe(false)
		expect(editor.state.editingId).toBe(id)
	})

	it('Andere Kürzel wirken auf einem fokussierten Knopf außerhalb von Dialogen weiter (Tastatur-Fokus)', () => {
		const { editor, store } = setup()
		const { container } = renderCanvas(
			editor,
			<div role="toolbar">
				<button type="button">Knopf</button>
			</div>,
		)
		const id = selectedNote(editor)
		focusByKeyboard(container.querySelector('button')!)
		press('Delete')
		expect(store.get(id)).toBeUndefined()
	})
})

// --- Touch: wer bekommt den Finger? -------------------------------------------------------------

type PointerKind = 'touch' | 'mouse' | 'pen'

/** Synthetisches Zeiger-Ereignis am Board (Board-Element bei 0,0, Kamera z = 1: Bildschirm = Seite). */
function pointer(
	el: HTMLElement,
	type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel',
	x: number,
	y: number,
	{ id = 1, kind = 'touch' as PointerKind } = {},
) {
	fireEvent[type](el, {
		pointerId: id,
		pointerType: kind,
		clientX: x,
		clientY: y,
		button: type === 'pointerMove' ? -1 : 0,
		buttons: type === 'pointerUp' || type === 'pointerCancel' ? 0 : 1,
	})
}

/** Ein Zeiger zieht von `from` nach `to` (in Schritten) und lässt los. */
function swipe(
	el: HTMLElement,
	from: [number, number],
	to: [number, number],
	{ id = 1, kind = 'touch' as PointerKind, release = true } = {},
) {
	pointer(el, 'pointerDown', from[0], from[1], { id, kind })
	for (const t of [0.25, 0.5, 0.75, 1]) {
		pointer(el, 'pointerMove', from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, {
			id,
			kind,
		})
	}
	if (release) pointer(el, 'pointerUp', to[0], to[1], { id, kind })
}

function tap(el: HTMLElement, x: number, y: number, id = 1) {
	pointer(el, 'pointerDown', x, y, { id })
	pointer(el, 'pointerUp', x, y, { id })
}

const ORIGIN = { x: 0, y: 0, z: 1 }
const ofType = (store: ReturnType<typeof setup>['store'], type: string) =>
	store.getAll().filter((s) => s.type === type)

describe('Touch: ein Finger', () => {
	it.each([
		['draw'],
		['rectangle'],
		['ellipse'],
		['arrow'],
		['eraser'],
		['note'],
		['note-pad'],
		['text'],
		['emoji'],
		['laser'],
	])('Werkzeug %s bekommt den Finger: Ziehen schwenkt nicht', (tool) => {
		const { editor } = setup('trainer')
		const { viewport } = renderCanvas(editor)
		act(() => {
			if (tool === 'emoji') editor.startEmoji('🙂')
			else editor.setTool(tool)
		})
		expect(editor.state.toolId).toBe(tool)
		swipe(viewport, [300, 300], [420, 360])
		expect(editor.camera.camera).toEqual(ORIGIN)
	})

	it('Stift: ein Finger zeichnet einen Strich', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		act(() => editor.setTool('draw'))
		swipe(viewport, [100, 100], [300, 200])
		const [stroke] = ofType(store, 'draw')
		expect(stroke).toBeDefined()
		expect(stroke.props).toMatchObject({ isComplete: true })
		expect((stroke.props as { points: number[] }).points.length).toBeGreaterThan(4)
	})

	it('Rechteck: ein Finger spannt die Form auf; Radierer: ein Finger löscht, was er überstreicht', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		act(() => editor.setTool('rectangle'))
		swipe(viewport, [100, 100], [300, 250])
		const [rect] = ofType(store, 'geo')
		expect(rect.props).toMatchObject({ w: 200, h: 150 })

		act(() => editor.setTool('eraser'))
		swipe(viewport, [50, 175], [400, 175])
		expect(ofType(store, 'geo')).toHaveLength(0)
	})

	it('Auswahl: auf einer ausgewählten Shape verschiebt der Finger sie, auf einem Griff skaliert er', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		const id = selectedNote(editor)
		const before = store.get(id)!
		swipe(viewport, [500, 500], [700, 600])
		expect(editor.camera.camera).toEqual(ORIGIN)
		expect(store.get(id)!.x).toBeCloseTo(before.x + 200)
		expect(store.get(id)!.y).toBeCloseTo(before.y + 100)

		const box = editor.getSelectionBounds()!
		swipe(viewport, [box.x + box.w, box.y + box.h], [box.x + box.w + 100, box.y + box.h + 100])
		expect(editor.camera.camera).toEqual(ORIGIN)
		expect(editor.getSelectionBounds()!.w).toBeGreaterThan(box.w + 50)
		expect(store.get(id)!.x).toBeCloseTo(box.x)
	})

	it('Auswahl: auf freier Fläche und auf einer nicht ausgewählten Shape schwenkt der Finger; Tippen wählt aus', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		const id = selectedNote(editor)
		const x = store.get(id)!.x
		act(() => editor.selectNone())

		swipe(viewport, [1500, 1500], [1600, 1550])
		expect(editor.camera.camera).toEqual({ x: -100, y: -50, z: 1 })

		act(() => editor.camera.set(ORIGIN))
		swipe(viewport, [500, 500], [700, 600])
		expect(editor.camera.camera).toEqual({ x: -200, y: -100, z: 1 })
		expect(store.get(id)!.x).toBe(x)
		expect(editor.state.selectedIds).toEqual([])

		act(() => editor.camera.set(ORIGIN))
		tap(viewport, 500, 500)
		expect(editor.state.selectedIds).toEqual([id])
		tap(viewport, 1500, 1500)
		expect(editor.state.selectedIds).toEqual([])
	})

	it('Auswahl: im Rahmen einer Mehrfachauswahl (zwischen den Shapes) verschiebt der Finger alle', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		let ids: string[] = []
		act(() => {
			ids = [editor.createNote({ x: 500, y: 500 })!, editor.createNote({ x: 1500, y: 500 })!]
			editor.select(ids)
		})
		const xs = ids.map((id) => store.get(id)!.x)
		swipe(viewport, [1000, 500], [1100, 500])
		expect(editor.camera.camera).toEqual(ORIGIN)
		expect(ids.map((id) => store.get(id)!.x)).toEqual(xs.map((x) => x + 100))
	})

	it('Hand: ein Finger schwenkt immer, auch auf einer ausgewählten Shape', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		const id = selectedNote(editor)
		const x = store.get(id)!.x
		act(() => editor.setTool('hand'))
		swipe(viewport, [500, 500], [600, 500])
		expect(editor.camera.camera).toEqual({ x: -100, y: 0, z: 1 })
		expect(store.get(id)!.x).toBe(x)
	})

	it('Doppeltipp auf eine Notiz startet die Bearbeitung; ein Doppelklick des Browsers danach zählt nicht doppelt', () => {
		const { editor } = setup()
		const { viewport } = renderCanvas(editor)
		const id = selectedNote(editor)
		act(() => editor.selectNone())
		const doubleClick = vi.spyOn(editor, 'doubleClick')
		tap(viewport, 500, 500)
		tap(viewport, 504, 503)
		expect(editor.state.editingId).toBe(id)
		fireEvent.dblClick(viewport, { clientX: 504, clientY: 503 })
		expect(doubleClick).toHaveBeenCalledTimes(1)
	})

	it('Zwei Tipps mit Pause oder weit auseinander sind kein Doppeltipp', () => {
		const { editor } = setup()
		const { viewport } = renderCanvas(editor)
		selectedNote(editor)
		act(() => editor.selectNone())
		let now = 1000
		vi.spyOn(performance, 'now').mockImplementation(() => now)
		tap(viewport, 500, 500)
		now += 1000
		tap(viewport, 500, 500)
		expect(editor.state.editingId).toBeNull()
		now += 100
		tap(viewport, 400, 400)
		now += 100
		tap(viewport, 600, 600)
		expect(editor.state.editingId).toBeNull()
	})
})

describe('Touch: zwei Finger', () => {
	it('schwenken und zoomen in jedem Werkzeug', () => {
		for (const tool of ['select', 'hand', 'draw', 'note']) {
			const { editor, store } = setup()
			const { viewport, unmount } = renderCanvas(editor)
			act(() => editor.setTool(tool))
			pointer(viewport, 'pointerDown', 400, 300, { id: 1 })
			pointer(viewport, 'pointerDown', 600, 300, { id: 2 })
			pointer(viewport, 'pointerMove', 700, 300, { id: 2 })
			pointer(viewport, 'pointerMove', 350, 300, { id: 1 })
			pointer(viewport, 'pointerUp', 700, 300, { id: 2 })
			pointer(viewport, 'pointerUp', 350, 300, { id: 1 })
			expect(editor.camera.camera.z, tool).toBeGreaterThan(1)
			expect(store.getAll(), tool).toHaveLength(0)
			unmount()
		}
	})

	it('Zweiter Finger bricht einen Strich ab: kein halber Strich bleibt', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		act(() => editor.setTool('draw'))
		swipe(viewport, [100, 100], [200, 150], { release: false })
		expect(ofType(store, 'draw')).toHaveLength(1)
		pointer(viewport, 'pointerDown', 500, 300, { id: 2 })
		expect(ofType(store, 'draw')).toHaveLength(0)
		expect(editor.getLive().draw).toBeNull()
		pointer(viewport, 'pointerMove', 600, 300, { id: 2 })
		pointer(viewport, 'pointerMove', 150, 150, { id: 1 })
		expect(editor.camera.camera.z).toBeGreaterThan(1)
		pointer(viewport, 'pointerUp', 600, 300, { id: 2 })
		pointer(viewport, 'pointerMove', 180, 150, { id: 1 })
		pointer(viewport, 'pointerUp', 180, 150, { id: 1 })
		expect(store.getAll()).toHaveLength(0)
	})

	it('Zweiter Finger bricht das Verschieben ab: die Shape steht wieder am Ausgangspunkt', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		const id = selectedNote(editor)
		const { x, y } = store.get(id)!
		swipe(viewport, [500, 500], [650, 550], { release: false })
		expect(editor.getShape(id)!.x).toBeCloseTo(x + 150)
		pointer(viewport, 'pointerDown', 900, 900, { id: 2 })
		expect(editor.getShape(id)!.x).toBe(x)
		pointer(viewport, 'pointerUp', 900, 900, { id: 2 })
		pointer(viewport, 'pointerUp', 650, 550, { id: 1 })
		expect(store.get(id)).toMatchObject({ x, y })
	})

	it('Zweiter Finger, bevor der erste sich bewegt: nichts entsteht, auch kein Tippen beim Loslassen', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		act(() => editor.setTool('note'))
		pointer(viewport, 'pointerDown', 400, 300, { id: 1 })
		pointer(viewport, 'pointerDown', 600, 300, { id: 2 })
		pointer(viewport, 'pointerUp', 600, 300, { id: 2 })
		pointer(viewport, 'pointerUp', 400, 300, { id: 1 })
		expect(store.getAll()).toHaveLength(0)
		expect(editor.state.toolId).toBe('note')
	})
})

describe('Maus und Stift unverändert', () => {
	it('Maus: Ziehen auf freier Fläche spannt den Auswahlrahmen auf, auf einer Shape verschiebt es sie', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		const id = selectedNote(editor)
		const x = store.get(id)!.x
		act(() => editor.selectNone())
		swipe(viewport, [100, 100], [800, 800], { kind: 'mouse', release: false })
		expect(editor.state.brush).not.toBeNull()
		pointer(viewport, 'pointerUp', 800, 800, { kind: 'mouse' })
		expect(editor.state.selectedIds).toEqual([id])
		act(() => editor.selectNone())
		swipe(viewport, [500, 500], [600, 500], { kind: 'mouse' })
		expect(store.get(id)!.x).toBeCloseTo(x + 100)
		expect(editor.camera.camera).toEqual(ORIGIN)
	})

	it('Stift (pen): zeichnet; ein zweiter Stift-Kontakt bricht nichts ab', () => {
		const { editor, store } = setup()
		const { viewport } = renderCanvas(editor)
		act(() => editor.setTool('draw'))
		swipe(viewport, [100, 100], [300, 200], { kind: 'pen' })
		expect(ofType(store, 'draw')).toHaveLength(1)
		expect(editor.camera.camera).toEqual(ORIGIN)
	})
})
