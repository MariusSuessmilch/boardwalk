/**
 * Reset im Editor: bindConnection hängt nach einem Generationswechsel den frischen Store ein; Auswahl und
 * Undo-Verlauf der alten Generation sind weg (echter Board-Server, `ws` als WebSocket).
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import {
	setupAuth,
	startBoardTestServer,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from '../../../../server/board/__tests__/helpers'
import { connectBoard, type BoardConnection, type BoardLoss } from '../../sync'
import { bindConnection } from './bind-connection'
import { BoardEditor } from './BoardEditor'

// Getippter Text bleibt gedrosselt im Editor, bis setStore ihn schreibt (sonst entschiede die Laufzeit des Resets).
vi.mock('./constants', async (importOriginal) => ({
	...(await importOriginal<typeof import('./constants')>()),
	TEXT_COMMIT_MS: 60_000,
}))

let fx: AuthFixture
let server: BoardTestServer
const cleanups: (() => void)[] = []

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	for (const c of cleanups.splice(0)) c()
	await server?.close()
})

function open(): { editor: BoardEditor; connection: BoardConnection } {
	const connection = connectBoard({
		url: server.url,
		token: fx.tokens.trainer,
		courseId: 'k1',
		WebSocketPolyfill: WebSocket,
	})
	const editor = new BoardEditor({ frames: [], pageId: 'page:automation' })
	const unbind = bindConnection(editor, connection)
	cleanups.push(() => {
		unbind()
		editor.detach()
		connection.destroy()
	})
	return { editor, connection }
}

describe('bindConnection', () => {
	it('Reset: frischer Store im Editor, Auswahl und Undo-Verlauf verworfen', async () => {
		server = await startBoardTestServer()
		const { editor, connection } = open()
		await waitFor(() => connection.status.get() === 'synced', { label: 'synced' })
		editor.setMe(await connection.me)
		expect(editor.store).toBe(connection.store)
		expect(editor.presence).toBe(connection.presence)

		const id = editor.createNote({ x: 100, y: 100 })!
		editor.select([id])
		expect(editor.history.canUndo()).toBe(true)
		await waitFor(
			() => server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes').has(id) === true,
		)

		await server.hocuspocus.generations.reset('k1')
		await waitFor(() => connection.generation === 1 && connection.status.get() === 'synced', {
			label: 'Generation 1',
		})

		expect(editor.store).toBe(connection.store)
		expect(editor.presence).toBe(connection.presence)
		expect(editor.getPageShapes()).toEqual([])
		expect(editor.state.selectedIds).toEqual([])
		expect(editor.history.canUndo()).toBe(false)
		// Undo holt die alte Note nicht zurück
		editor.undo()
		expect(editor.getShape(id)).toBeUndefined()
	})

	it('Reset während der Bearbeitung: der getippte, noch nicht geschriebene Text geht mit der Meldung', async () => {
		server = await startBoardTestServer()
		const { editor, connection } = open()
		await waitFor(() => connection.status.get() === 'synced', { label: 'synced' })
		editor.setMe(await connection.me)
		const losses: BoardLoss[] = []
		connection.subscribeLoss((loss) => losses.push(loss))
		const id = editor.createNote({ x: 100, y: 100 })!
		await waitFor(() => !connection.unsent.get(), { label: 'Note bestätigt' })

		editor.startEditing(id)
		editor.updateEditing({
			props: {
				richText: {
					type: 'doc',
					content: [
						{ type: 'paragraph', content: [{ type: 'text', text: 'gerade' }] },
						{ type: 'paragraph', content: [{ type: 'text', text: 'getippt' }] },
					],
				},
			},
		})
		// gedrosselt: noch nicht im Store, also auch nicht offen
		expect(connection.unsent.get()).toBe(false)

		await server.hocuspocus.generations.reset('k1')
		await waitFor(() => losses.length === 1, { label: 'Meldung' })
		expect(losses).toEqual([{ reason: 'reset', texts: ['gerade\ngetippt'] }])
		expect(editor.state.editingId).toBeNull()
		expect(editor.store).toBe(connection.store)
		expect(connection.unsent.get()).toBe(false)
	})
})
