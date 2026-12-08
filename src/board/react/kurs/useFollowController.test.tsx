// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { KursState, Presence, type BoardIdentity } from '../../sync'
import { BoardEditor } from '../editor/BoardEditor'
import { useFollowController } from './useFollowController'

const trainer: BoardIdentity = { userId: 'u-tr', name: 'Tina Trainer', role: 'trainer' }
const teil: BoardIdentity = { userId: 'u-tn', name: 'Anna Teil', role: 'teilnehmer' }

const newPresence = () => new Presence(new Awareness(new Y.Doc()))

function setup(me: BoardIdentity, praesentieren = true) {
	const kurs = new KursState(new Y.Doc(), { readOnly: false })
	const editor = new BoardEditor({ frames: [], pageId: 'page:automation' })
	editor.setPresence(newPresence())
	const hook = renderHook(() => useFollowController(editor, kurs, me, praesentieren))
	return { kurs, editor, ...hook }
}

/** Ein anderer Client erscheint in der Awareness (wie ein Update über den Server). */
function addPeer(awareness: Awareness, userId: string) {
	const remote = new Awareness(new Y.Doc())
	remote.setLocalState({
		user: { id: userId, name: userId },
		pageId: 'page:automation',
		viewport: { x: 0, y: 0, w: 800, h: 600 },
	})
	applyAwarenessUpdate(awareness, encodeAwarenessUpdate(remote, [remote.clientID]), 'remote')
}

describe('useFollowController über einen Generationswechsel (neue Presence)', () => {
	it('Opt-out bleibt bestehen; derselbe Controller', () => {
		const { kurs, editor, result, rerender } = setup(teil)
		act(() => kurs.setFollowUserId('u-tr'))
		const follow = result.current!
		expect(follow.getState()).toMatchObject({ target: 'u-tr', auto: true })
		act(() => follow.stop())
		expect(follow.getState()).toMatchObject({ target: null, optedOutOf: 'u-tr' })

		// Reset: bindConnection → editor.setPresence(neue Presence)
		act(() => editor.setPresence(newPresence()))
		rerender()
		expect(result.current).toBe(follow)
		expect(result.current!.getState()).toMatchObject({ target: null, optedOutOf: 'u-tr' })
	})

	it('manuelles Folgen bleibt bestehen und nutzt die Peers der neuen Presence', async () => {
		const { editor, result, rerender } = setup(trainer)
		const follow = result.current!
		act(() => follow.follow('u-tn'))
		expect(follow.getState()).toMatchObject({ target: 'u-tn', auto: false })

		const animateTo = vi.spyOn(editor.camera, 'animateTo')
		const awareness = new Awareness(new Y.Doc())
		act(() => editor.setPresence(new Presence(awareness)))
		rerender()
		expect(result.current).toBe(follow)
		expect(follow.getState()).toMatchObject({ target: 'u-tn', auto: false })

		await act(async () => {
			addPeer(awareness, 'u-tn')
			await new Promise((r) => setTimeout(r, 50))
		})
		expect(animateTo).toHaveBeenCalled()
	})

	it('ohne Presence kein Controller (lokal ohne Sync)', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const editor = new BoardEditor({ frames: [], pageId: 'page:automation' })
		const { result } = renderHook(() => useFollowController(editor, kurs, teil))
		expect(result.current).toBeNull()
	})
})

describe('useFollowController mit Präsentieren aus', () => {
	it('ein gesetztes followUserId führt nicht zum Folgen', () => {
		const { kurs, result } = setup(teil, false)
		act(() => kurs.setFollowUserId('u-tr'))
		expect(result.current!.getState()).toMatchObject({ target: null })
	})

	it('gezieltes Folgen einer Person funktioniert weiter', () => {
		const { result } = setup(trainer, false)
		act(() => result.current!.follow('u-tn'))
		expect(result.current!.getState()).toMatchObject({ target: 'u-tn', auto: false })
	})
})
