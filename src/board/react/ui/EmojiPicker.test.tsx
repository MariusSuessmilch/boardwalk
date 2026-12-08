// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import { EmojiPicker, EmojiPreview } from './EmojiPicker'

/** requestAnimationFrame von Hand: Die Vorschau schreibt erst im nächsten Bild. */
let frames: FrameRequestCallback[] = []
const flushFrames = () => act(() => frames.splice(0).forEach((cb) => cb(0)))

beforeEach(() => {
	frames = []
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
	vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

/** Board-Aufbau wie in BoardPage: Viewport (Board), Werkzeugleiste und Werkzeug-Ebene als Geschwister. */
function renderBoard(editor = setup('teilnehmer').editor) {
	const view = render(
		<BoardEditorProvider editor={editor}>
			<div className="board-viewport" data-testid="board">
				<div className="board-shape" data-testid="shape" />
			</div>
			<div className="board-tools ui-panel" data-testid="leiste">
				<EmojiPicker />
			</div>
			<div className="board-tools-layer">
				<EmojiPreview />
			</div>
		</BoardEditorProvider>,
	)
	const fab = () => view.container.querySelector<HTMLButtonElement>('.board-emoji-fab')!
	const preview = () => view.container.querySelector<HTMLElement>('[data-emoji-preview]')
	const panel = () => view.container.querySelector('.board-emoji-panel')
	const pick = (emoji: string) =>
		fireEvent.click(
			[...view.container.querySelectorAll('.board-emoji-row button')].find(
				(b) => b.textContent === emoji,
			)!,
		)
	return { ...view, editor, fab, preview, panel, pick }
}

function move(target: Element, x: number, y: number, pointerType = 'mouse') {
	// jsdom kennt kein PointerEvent mit clientX/pointerType: MouseEvent mit den Feldern genügt den Handlern.
	const event = new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y })
	Object.defineProperty(event, 'pointerType', { value: pointerType })
	act(() => {
		target.dispatchEvent(event)
	})
}

describe('Emoji-Panel', () => {
	it('Emoji wählen schließt das Panel und startet den Platzier-Modus; erneuter Klick auf den Knopf bricht ab', () => {
		const { editor, fab, panel, pick } = renderBoard()
		fireEvent.click(fab())
		expect(panel()).not.toBeNull()
		pick('👍')
		expect(panel()).toBeNull()
		expect(editor.state).toMatchObject({ toolId: 'emoji', emoji: '👍' })
		expect(fab().getAttribute('aria-pressed')).toBe('true')

		fireEvent.click(fab())
		expect(editor.state).toMatchObject({ toolId: 'select', emoji: null })
		expect(panel()).toBeNull()
		expect(fab().getAttribute('aria-pressed')).toBe('false')
		expect(editor.store.getAll()).toHaveLength(0)
	})

	it('Klicks auf die Leiste setzen nichts, der Modus bleibt', () => {
		const { editor, fab, pick, getByTestId } = renderBoard()
		fireEvent.click(fab())
		pick('🚀')
		const leiste = getByTestId('leiste')
		fireEvent.pointerDown(leiste)
		fireEvent.pointerUp(leiste)
		fireEvent.click(leiste)
		expect(editor.state).toMatchObject({ toolId: 'emoji', emoji: '🚀' })
		expect(editor.store.getAll()).toHaveLength(0)
	})
})

describe('Emoji-Vorschau am Zeiger', () => {
	it('folgt dem Zeiger über dem Board (Transform je Bild, Zoom als Skalierung), nicht über Leisten und nicht bei Touch', () => {
		const { editor, preview, pick, fab, getByTestId } = renderBoard()
		editor.camera.set({ x: 0, y: 0, z: 0.35 })
		flushFrames()
		expect(preview()).toBeNull()
		fireEvent.click(fab())
		pick('🚀')
		const el = preview()!
		expect(el.textContent).toBe('🚀')
		expect(el.getAttribute('aria-hidden')).toBe('true')

		move(getByTestId('shape'), 120, 80)
		// Erst im nächsten Bild geschrieben
		expect(el.style.transform).toBe('')
		flushFrames()
		expect(el.style.visibility).toBe('visible')
		expect(el.style.transform).toBe('translate3d(120px, 80px, 0) scale(0.35) translate(-50%, -50%)')

		// Mehrere Bewegungen in einem Bild: ein Schreibvorgang mit der letzten Position
		move(getByTestId('board'), 200, 90)
		move(getByTestId('board'), 210, 95)
		expect(frames).toHaveLength(1)
		flushFrames()
		expect(el.style.transform).toBe('translate3d(210px, 95px, 0) scale(0.35) translate(-50%, -50%)')

		// Zoom ändert sich ohne Zeigerbewegung: Größe folgt (Kamera meldet im nächsten Bild, Vorschau schreibt danach)
		editor.camera.set({ x: 0, y: 0, z: 1 })
		flushFrames()
		flushFrames()
		expect(el.style.transform).toBe('translate3d(210px, 95px, 0) scale(1) translate(-50%, -50%)')

		// Über der Werkzeugleiste: keine Vorschau
		move(getByTestId('leiste'), 30, 300)
		flushFrames()
		expect(el.style.visibility).toBe('hidden')

		// Touch: keine Hover-Vorschau
		move(getByTestId('board'), 300, 300, 'touch')
		flushFrames()
		expect(el.style.visibility).toBe('hidden')

		// Abbruch: Vorschau weg
		act(() => editor.setTool('select'))
		expect(preview()).toBeNull()
	})
})
