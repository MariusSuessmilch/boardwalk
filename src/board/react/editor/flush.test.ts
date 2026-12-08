// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShapeOf } from '../../core'
import { textDoc } from '../richtext/doc'
import { click, key, setup } from './test-utils'

afterEach(() => {
	vi.useRealTimers()
	Reflect.deleteProperty(document, 'visibilityState')
})

function editingNote() {
	const ctx = setup()
	ctx.editor.setTool('note')
	click(ctx.editor, 500, 500)
	const id = ctx.editor.state.editingId!
	const read = () => (ctx.store.get(id) as ShapeOf<'note'>).props.richText
	return { ...ctx, id, read }
}

describe('Gedrosselte Texteingabe beim Verlassen der Seite', () => {
	it('wird bei pagehide und beim Wechsel in den Hintergrund sofort geschrieben', () => {
		vi.useFakeTimers()
		const { editor, read } = editingNote()
		const unmount = editor.mount()

		editor.updateEditing({ props: { richText: textDoc('Hallo') } })
		expect(read()).not.toEqual(textDoc('Hallo'))
		window.dispatchEvent(new Event('pagehide'))
		expect(read()).toEqual(textDoc('Hallo'))

		editor.updateEditing({ props: { richText: textDoc('Hallo Welt') } })
		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
		document.dispatchEvent(new Event('visibilitychange'))
		expect(read()).toEqual(textDoc('Hallo'))
		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
		document.dispatchEvent(new Event('visibilitychange'))
		expect(read()).toEqual(textDoc('Hallo Welt'))
		expect(editor.state.editingId).not.toBeNull()

		// Abgemeldet: keine Reaktion mehr auf die Ereignisse
		unmount()
		editor.updateEditing({ props: { richText: textDoc('später') } })
		window.dispatchEvent(new Event('pagehide'))
		expect(read()).toEqual(textDoc('Hallo Welt'))
		editor.keyDown(key('Escape'))
		expect(read()).toEqual(textDoc('später'))
	})
})
