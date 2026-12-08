// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BoardEditorProvider } from '../editor/context'
import { click, setup } from '../editor/test-utils'
import { ShapesLayer } from '../shapes/ShapesLayer'

afterEach(cleanup)

describe('Textbearbeitung startet mit Fokus', () => {
	it('fokussiert den Editor einer frisch gesetzten Note synchron (ohne auf Timer zu warten)', () => {
		const { editor } = setup()
		render(
			<BoardEditorProvider editor={editor}>
				<ShapesLayer frameIds={[]} area={{ x: -10000, y: -10000, w: 20000, h: 20000 }} />
			</BoardEditorProvider>,
		)
		act(() => {
			editor.setTool('note')
			click(editor, 500, 500)
		})
		// Ohne Fokus gingen die ersten Tasten verloren: TipTaps autofocus käme erst nach setTimeout + rAF.
		const active = document.activeElement as HTMLElement | null
		expect(active?.classList.contains('ProseMirror')).toBe(true)
		expect(active?.closest('[data-editing]')?.getAttribute('data-shape-id')).toBe(
			editor.state.editingId,
		)
		expect(editor.textEditor).not.toBeNull()
	})
})
