// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { pageToScreen } from '../../core'
import { Presence } from '../../sync'
import { BoardEditor } from '../editor/BoardEditor'
import { BoardEditorProvider } from '../editor/context'
import { RemoteCursors } from './RemoteCursors'

afterEach(cleanup)

/** Fremder Client, dessen Zustand wie über den Server in die Awareness der Presence kommt. */
function remoteClient(target: Awareness, id: string, name: string) {
	const remote = new Awareness(new Y.Doc())
	return {
		clientId: remote.clientID,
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

describe('RemoteCursors', () => {
	it('Bewegung setzt nur die Lage am DOM; React rendert bei Kommen, Gehen und Umbenennen', async () => {
		const awareness = new Awareness(new Y.Doc())
		const editor = new BoardEditor({ frames: [], pageId: 'page:automation' })
		editor.setPresence(new Presence(awareness))
		let commits = 0
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<Profiler id="cursors" onRender={() => commits++}>
					<RemoteCursors />
				</Profiler>
			</BoardEditorProvider>,
		)
		const bea = remoteClient(awareness, 'u-bea', 'Bea')
		const kai = remoteClient(awareness, 'u-kai', 'Kai')
		bea.set({ cursor: { x: 5, y: 6 } })
		kai.set({ cursor: { x: 50, y: 60 } })
		await frame()
		const cursors = () => [...container.querySelectorAll<HTMLElement>('.board-cursor')]
		expect(cursors().map((el) => el.dataset.userId)).toEqual(['u-bea', 'u-kai'])
		const at = (x: number, y: number) => {
			const p = pageToScreen(editor.camera.camera, { x, y })
			return `translate(${p.x}px, ${p.y}px)`
		}
		expect(cursors()[0].style.transform).toBe(at(5, 6))

		const before = commits
		for (let i = 1; i <= 20; i++) {
			bea.set({ cursor: { x: 5 + i, y: 6 } })
			kai.set({ cursor: { x: 50, y: 60 + i } })
			await frame()
		}
		expect(commits).toBe(before)
		expect(cursors()[0].style.transform).toBe(at(25, 6))
		expect(cursors()[1].style.transform).toBe(at(50, 80))

		// Kamera bewegt sich (Meldung je Bild) → Lage folgt ohne React
		act(() => editor.camera.set({ x: 100, y: 50, z: 2 }))
		await frame()
		expect(cursors()[0].style.transform).toBe(at(25, 6))
		expect(at(25, 6)).not.toBe('translate(25px, 6px)')
		expect(commits).toBe(before)

		// Umbenennen → React
		bea.set({ cursor: { x: 25, y: 6 }, user: { id: 'u-bea', name: 'Beate' } })
		await frame()
		expect(commits).toBeGreaterThan(before)
		expect(cursors()[0].textContent).toBe('Beate')

		// Gehen → Zeiger weg
		kai.leave()
		await frame()
		expect(cursors().map((el) => el.dataset.userId)).toEqual(['u-bea'])
		// Zeiger verlässt das Board → ausgeblendet
		bea.set({ user: { id: 'u-bea', name: 'Beate' } })
		await frame()
		expect(cursors()).toEqual([])
	})
})
