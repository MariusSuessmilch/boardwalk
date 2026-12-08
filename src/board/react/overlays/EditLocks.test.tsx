// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { BoardStore } from '../../core'
import { note } from '../../core/test-helpers'
import { colorForUser, Presence } from '../../sync'
import { BoardEditor } from '../editor/BoardEditor'
import { BoardEditorProvider } from '../editor/context'
import { EditLocks } from './EditLocks'

afterEach(cleanup)

function remoteClient(target: Awareness, id: string, name: string) {
	const remote = new Awareness(new Y.Doc())
	return {
		set(state: Record<string, unknown>) {
			remote.setLocalState({ user: { id, name }, pageId: 'page:automation', ...state })
			applyAwarenessUpdate(target, encodeAwarenessUpdate(remote, [remote.clientID]), 'remote')
		},
		leave() {
			remote.setLocalState(null)
			applyAwarenessUpdate(target, encodeAwarenessUpdate(remote, [remote.clientID]), 'remote')
		},
	}
}

const frame = () => act(() => new Promise((r) => setTimeout(r, 40)))

describe('EditLocks', () => {
	it('zeigt „wird bearbeitet von …“ an der Shape, folgt ihr und verschwindet mit der Sperre', async () => {
		const awareness = new Awareness(new Y.Doc())
		const store = new BoardStore(new Y.Doc())
		store.create(note({ id: 'shape:n', x: 100, y: 200, w: 200, h: 200 }))
		const editor = new BoardEditor({ frames: [], pageId: 'page:automation', store })
		editor.setPresence(new Presence(awareness))
		let commits = 0
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<Profiler id="locks" onRender={() => commits++}>
					<EditLocks />
				</Profiler>
			</BoardEditorProvider>,
		)
		const locks = () => [...container.querySelectorAll<HTMLElement>('.board-edit-lock')]
		const bea = remoteClient(awareness, 'u-bea', 'Bea')
		bea.set({ cursor: { x: 0, y: 0 } })
		await frame()
		expect(locks()).toHaveLength(0)

		bea.set({ cursor: { x: 0, y: 0 }, editing: 'shape:n' })
		await frame()
		expect(locks()).toHaveLength(1)
		const [lock] = locks()
		expect(lock.dataset.editLock).toBe('shape:n')
		expect(lock.textContent).toBe('wird bearbeitet von Bea')
		expect(lock.style.left).toBe('100px')
		expect(lock.style.top).toBe('200px')
		const name = lock.querySelector<HTMLElement>('.board-edit-lock-name')!
		expect(name.style.background).not.toBe('')
		expect(lock.style.getPropertyValue('--lock-color')).toBe(colorForUser('u-bea'))

		// Zeigerbewegung allein rendert nicht neu.
		const before = commits
		for (let i = 1; i <= 5; i++) bea.set({ cursor: { x: i, y: i }, editing: 'shape:n' })
		await frame()
		expect(commits).toBe(before)

		// Jemand verschiebt die Shape: Die Anzeige folgt.
		act(() => store.update('shape:n', { x: 400 }))
		expect(locks()[0].style.left).toBe('400px')

		// Unbekannte Shape: nichts; Sperre weg: nichts.
		bea.set({ editing: 'shape:gibt-es-nicht' })
		await frame()
		expect(locks()).toHaveLength(0)
		bea.set({ editing: 'shape:n' })
		await frame()
		expect(locks()).toHaveLength(1)
		bea.leave()
		await frame()
		expect(locks()).toHaveLength(0)
		awareness.destroy()
	})
})
