// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { BoardStore } from '../core'
import { note } from '../core/test-helpers'
import { Presence } from '../sync'
import { BoardTools } from './BoardTools'
import { BoardEditor } from './editor/BoardEditor'
import { BoardEditorProvider } from './editor/context'
import { setup } from './editor/test-utils'
import { contentDenied } from './fragments'

afterEach(() => {
	cleanup()
	vi.useRealTimers()
})

describe('BoardTools', () => {
	it('zeigt Hinweise des Editors kurz an (z. B. gesperrte Shape)', () => {
		vi.useFakeTimers()
		const awareness = new Awareness(new Y.Doc())
		const store = new BoardStore(new Y.Doc())
		store.create(note({ id: 'shape:n', x: 100, y: 100 }))
		const editor = new BoardEditor({ frames: [], pageId: 'page:automation', store })
		editor.setPresence(new Presence(awareness))
		const remote = new Awareness(new Y.Doc())
		remote.setLocalState({ user: { id: 'u-bea', name: 'Bea' }, editing: 'shape:n' })
		applyAwarenessUpdate(awareness, encodeAwarenessUpdate(remote, [remote.clientID]), 'remote')

		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<BoardTools />
			</BoardEditorProvider>,
		)
		const notice = () => container.querySelector('.board-notice[role="status"]')
		expect(notice()).toBeNull()
		act(() => editor.startEditing('shape:n'))
		expect(notice()?.textContent).toBe('Wird gerade von Bea bearbeitet.')
		// NOTICE_MS in BoardTools.tsx
		act(() => vi.advanceTimersByTime(6000))
		expect(notice()).toBeNull()
		awareness.destroy()
		remote.destroy()
	})
})

describe('BoardTools: Folien mit 401 abgewiesen', () => {
	it('zeigt einen bleibenden Satz statt still leerer Folien', () => {
		const view = render(
			<BoardEditorProvider editor={setup('teilnehmer').editor}>
				<BoardTools />
			</BoardEditorProvider>,
		)
		expect(view.queryByRole('alert')).toBeNull()

		act(() => contentDenied.report(401))
		const hinweis = view.getByRole('alert')
		expect(hinweis.textContent).toBe(
			'Deine Anmeldung gilt nicht mehr, deshalb laden keine Folien mehr. Bitte den Link vom Trainer erneut öffnen.',
		)
		expect(hinweis.textContent).not.toMatch(/HTTP|401/)
	})
})
