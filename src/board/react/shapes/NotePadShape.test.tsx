// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BoardEditorProvider } from '../editor/context'
import { FRAME, ptr, setup } from '../editor/test-utils'
import { SelectionOverlay } from '../overlays/SelectionOverlay'
import { textDoc } from '../richtext/doc'
import { NOTE_PAD_TITLE } from './NotePadShape'
import { NOTE_PAD_TEMPLATE_MAX_BYTES } from './note-pad'
import { ShapesLayer } from './ShapesLayer'

const AREA = { x: -10000, y: -10000, w: 20000, h: 20000 }

afterEach(cleanup)

function renderBoard(
	editor: ReturnType<typeof setup>['editor'],
	{
		frameIds = [],
		area = AREA,
		zoom,
	}: { frameIds?: string[]; area?: typeof AREA | null; zoom?: number } = {},
) {
	return render(
		<BoardEditorProvider editor={editor}>
			<ShapesLayer frameIds={frameIds} area={area} zoom={zoom} />
			<SelectionOverlay />
		</BoardEditorProvider>,
	)
}

/** Block mit Vorlage bei (x, y); nichts ausgewählt. */
function padWithTemplate(editor: ReturnType<typeof setup>['editor'], x: number, y: number) {
	const id = editor.createNotePad({ x, y })!
	editor.updateShape(id, { props: { richText: textDoc('Idee: …'), color: 'violet' } })
	editor.selectNone()
	return id
}

describe('NotePadShape', () => {
	it('zeigt Vorlage, Beschriftung, Stapel-Blätter und den Bedien-Tooltip', () => {
		const { editor } = setup()
		const id = padWithTemplate(editor, 1000, 1000)
		const { container } = renderBoard(editor)
		const el = container.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!
		expect(el.classList.contains('board-note-pad')).toBe(true)
		expect(el.textContent).toContain('Idee: …')
		expect(el.querySelector('.board-note-pad-label')?.textContent).toBe('Notizblock')
		expect(el.getAttribute('title')).toBe(NOTE_PAD_TITLE)
		expect(el.style.getPropertyValue('--pad-fill')).toBe('#f5d0e2')
		expect(el.style.getPropertyValue('--pad-offset')).toBe('7px')
		expect(el.style.transform).toMatch(/^scale\(/)
	})

	it('Übersicht (klein): nur Block und Blätter, ohne Text und Beschriftung', () => {
		const { editor } = setup()
		const id = padWithTemplate(editor, 1000, 1000)
		const { container } = renderBoard(editor, { zoom: 0.01 })
		const el = container.querySelector<HTMLElement>(`[data-shape-id="${id}"]`)!
		expect(el.hasAttribute('data-small')).toBe(true)
		expect(el.textContent).toBe('')
		expect(el.getAttribute('title')).toBeNull()
	})

	it('im Frame wie in der Druckansicht (Frame-Container, ohne Bereich): ganz dargestellt', () => {
		const { editor, store } = setup()
		const id = padWithTemplate(editor, FRAME.x + 800, 800)
		expect(store.get(id)?.parentId).toBe(FRAME.id)
		const { container } = renderBoard(editor, { frameIds: [FRAME.id], area: null })
		const el = container.querySelector(`.board-frame-shapes [data-shape-id="${id}"]`)!
		expect(el.textContent).toContain('Idee: …')
		expect(el.querySelector('.board-note-pad-label')).not.toBeNull()
	})

	it('Vorlage bearbeiten: Text geht in den Block; über der Höchstgröße Hinweis statt Speichern', () => {
		const { editor, store } = setup()
		const id = padWithTemplate(editor, 1000, 1000)
		const { container } = renderBoard(editor)
		act(() => editor.startEditing(id))
		expect(container.querySelector(`[data-shape-id="${id}"] .ProseMirror`)).not.toBeNull()
		act(() => {
			editor.textEditor!.commands.setContent(textDoc('Nutzen:'), { emitUpdate: true })
		})
		act(() => editor.stopEditing())
		expect(store.get(id)!.props).toMatchObject({ richText: textDoc('Nutzen:') })

		act(() => editor.startEditing(id))
		act(() => {
			editor.textEditor!.commands.setContent(textDoc('x'.repeat(NOTE_PAD_TEMPLATE_MAX_BYTES)), {
				emitUpdate: true,
			})
		})
		expect(container.querySelector('.board-note-pad-warning')?.textContent).toMatch(/zu lang/)
		act(() => editor.stopEditing())
		expect(store.get(id)!.props).toMatchObject({ richText: textDoc('Nutzen:') })
	})
})

describe('Bedienhinweis am Notizblock (SelectionOverlay)', () => {
	it('Hover zeigt, wie man abzieht; ausgewählt, was Ziehen dann tut; beim Bearbeiten nichts', () => {
		const { editor } = setup()
		const id = padWithTemplate(editor, 1000, 1000)
		const { container } = renderBoard(editor)
		const hint = () => container.querySelector('[data-pad-hint]')?.textContent ?? null
		expect(hint()).toBeNull()
		act(() => editor.pointerMove(ptr(1000, 1000)))
		expect(hint()).toMatch(/Ziehen: Notiz abziehen/)
		act(() => editor.select([id]))
		expect(hint()).toMatch(/Ziehen verschiebt den Block/)
		act(() => editor.startEditing(id))
		expect(hint()).toBeNull()
	})
})
