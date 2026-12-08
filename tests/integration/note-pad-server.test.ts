/**
 * Notizblock auf dem Server: notePadViolation (Grenzen und Werte), guardNotePads (ungültige Blöcke fliegen raus) und
 * die Parität der Server-Kopien mit dem Client (das Sync-Image enthält nur server/).
 */

import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { BoardStore } from '../../src/board/core/store'
import { COLOR_NAMES, SIZE_NAMES } from '../../src/board/core/types'
import type { AnyShape } from '../../src/board/core/types'
import { NOTE_MAX_SCALE, NOTE_MIN_SCALE } from '../../src/board/react/shapes/note'
import { NOTE_PAD_TEMPLATE_MAX_BYTES } from '../../src/board/react/shapes/note-pad'
import {
	BOARD_COLOR_NAMES,
	BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES,
	BOARD_NOTE_PAD_SCALE,
	BOARD_SIZE_NAMES,
	guardNotePads,
	notePadViolation,
} from '../../server/board/limits.js'
import {
	captureLogger,
	setupAuth,
	startBoardTestServer,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from '../../server/board/__tests__/helpers.js'

const text = (t: string) => ({
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
})

const validProps = () => ({
	w: 200,
	h: 200,
	color: 'yellow',
	size: 'm',
	scale: 1.3,
	richText: text('Idee: … / Nutzen: …'),
})

function pad(id: string, props: Record<string, unknown> = {}, type = 'note-pad'): AnyShape {
	return {
		id,
		type,
		pageId: 'page:automation',
		parentId: null,
		x: 0,
		y: 0,
		index: 'a1',
		props: { ...validProps(), ...props },
		meta: { authorId: 'u1', authorName: 'Anna' },
	} as AnyShape
}

describe('notePadViolation', () => {
	it('lässt gültige Blöcke durch (auch als Y.Map), Vorlage bis zur Grenze', () => {
		expect(notePadViolation(validProps())).toBeNull()
		const map = new Y.Doc().getMap<unknown>('p')
		for (const [k, v] of Object.entries(validProps())) map.set(k, v)
		expect(notePadViolation(map)).toBeNull()
		expect(notePadViolation({ ...validProps(), richText: { type: 'doc', content: [] } })).toBeNull()
		expect(notePadViolation({ ...validProps(), richText: text('x'.repeat(500)) }, 600)).toBeNull()
	})

	it.each([
		['keine Props', undefined, 'props-missing'],
		['Breite 0', { w: 0 }, 'size-invalid'],
		['Höhe unendlich', { h: Infinity }, 'size-invalid'],
		['Breite als Text', { w: '200' }, 'size-invalid'],
		['Skalierung zu groß', { scale: 41 }, 'scale-invalid'],
		['Skalierung zu klein', { scale: 0.05 }, 'scale-invalid'],
		['Skalierung fehlt', { scale: undefined }, 'scale-invalid'],
		['unbekannte Farbe', { color: 'gold' }, 'style-invalid'],
		['unbekannte Größe', { size: 'xxl' }, 'style-invalid'],
		['Vorlage kein Objekt', { richText: 'Idee' }, 'template-invalid'],
		['Vorlage als Liste', { richText: [] }, 'template-invalid'],
		[
			'Vorlage zu groß',
			{ richText: text('x'.repeat(BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES)) },
			'template-too-large',
		],
	])('weist ab: %s', (_, patch, reason) => {
		const props = patch === undefined ? undefined : { ...validProps(), ...patch }
		expect(notePadViolation(props)).toBe(reason)
	})
})

describe('Server-Kopien wie im Client', () => {
	it('Farben, Größen, Skalierung und Vorlagen-Grenze stimmen überein', () => {
		expect(BOARD_COLOR_NAMES).toEqual([...COLOR_NAMES])
		expect(BOARD_SIZE_NAMES).toEqual([...SIZE_NAMES])
		expect(BOARD_NOTE_PAD_SCALE).toEqual({ min: NOTE_MIN_SCALE, max: NOTE_MAX_SCALE })
		expect(BOARD_MAX_NOTE_PAD_TEMPLATE_BYTES).toBe(NOTE_PAD_TEMPLATE_MAX_BYTES)
	})
})

describe('guardNotePads (Y.Doc)', () => {
	/** Server-Dokument mit Wächter, Client-Store; `push` schickt die Client-Änderungen hin und die Antwort zurück. */
	function setup() {
		const serverDoc = new Y.Doc()
		const { logger, lines } = captureLogger()
		guardNotePads(serverDoc, logger)
		const client = new BoardStore(new Y.Doc())
		const push = () => {
			Y.applyUpdate(
				serverDoc,
				Y.encodeStateAsUpdate(client.doc, Y.encodeStateVector(serverDoc)),
				'client',
			)
			Y.applyUpdate(
				client.doc,
				Y.encodeStateAsUpdate(serverDoc, Y.encodeStateVector(client.doc)),
				'server',
			)
		}
		const ids = () => [...serverDoc.getMap('shapes').keys()].sort()
		return { client, push, ids, lines }
	}

	it('gültige Blöcke und andere Shapes bleiben, ungültige Blöcke entfernt der Server (auch beim Client)', () => {
		const { client, push, ids, lines } = setup()
		client.create(pad('shape:gut'))
		client.create(pad('shape:note', { color: 'gold' }, 'note'))
		client.create(pad('shape:riesig', { richText: text('x'.repeat(40_000)) }))
		client.create(pad('shape:schief', { scale: 1000 }))
		push()
		expect(ids()).toEqual(['shape:gut', 'shape:note'])
		expect([...client.shapes.keys()].sort()).toEqual(['shape:gut', 'shape:note'])
		const warn = lines.find((l) => l.msg === 'Ungültigen Notizblock entfernt')
		expect(warn?.shapes).toEqual(
			expect.arrayContaining([
				{ id: 'shape:riesig', reason: 'template-too-large' },
				{ id: 'shape:schief', reason: 'scale-invalid' },
			]),
		)
	})

	it('eine spätere ungültige Änderung (Vorlage zu groß, Typ umgetauft) entfernt den Block', () => {
		const { client, push, ids } = setup()
		client.create(pad('shape:a'))
		client.create(pad('shape:b', { color: 'gold' }, 'note'))
		push()
		expect(ids()).toEqual(['shape:a', 'shape:b'])
		client.update('shape:a', { props: { richText: text('y'.repeat(40_000)) } as never })
		client.shapes.get('shape:b')!.set('type', 'note-pad')
		push()
		expect(ids()).toEqual([])
	})

	it('gültige Änderungen (Farbe, Vorlage, Position) lassen den Block stehen', () => {
		const { client, push, ids } = setup()
		client.create(pad('shape:a'))
		push()
		client.update('shape:a', { x: 50, props: { color: 'red', richText: text('Neu') } as never })
		push()
		expect(ids()).toEqual(['shape:a'])
		expect(client.get('shape:a')?.props).toMatchObject({ color: 'red' })
	})
})

describe('guardNotePads am echten Server', () => {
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

	function connect(token: string) {
		const doc = new Y.Doc()
		const socket = new HocuspocusProviderWebsocket({
			url: server.url,
			WebSocketPolyfill: WebSocket,
		})
		let synced = false
		const provider = new HocuspocusProvider({
			websocketProvider: socket,
			name: 'k1/arbeit@0',
			token,
			document: doc,
			onSynced: () => {
				synced = true
			},
		})
		provider.attach()
		cleanups.push(() => {
			provider.destroy()
			socket.destroy()
		})
		return { store: new BoardStore(doc), synced: () => synced }
	}

	it('Teilnehmer legt einen gültigen und einen ungültigen Block an: nur der gültige bleibt, bei allen', async () => {
		server = await startBoardTestServer()
		const anna = connect(fx.tokens.teilnehmer)
		const carl = connect(fx.tokens.teilnehmer2)
		await waitFor(() => anna.synced() && carl.synced(), { label: 'synced' })
		anna.store.create(pad('shape:gut'))
		anna.store.create(pad('shape:riesig', { richText: text('x'.repeat(40_000)) }))
		await waitFor(() => carl.store.get('shape:gut') !== undefined, { label: 'Block bei Carl' })
		await waitFor(() => !anna.store.shapes.has('shape:riesig'), { label: 'bei Anna entfernt' })
		expect(carl.store.shapes.has('shape:riesig')).toBe(false)
		const serverShapes = server.hocuspocus.documents.get('k1/arbeit@0')!.getMap('shapes')
		expect([...serverShapes.keys()]).toEqual(['shape:gut'])
		expect(
			server.lines.some(
				(l) => l.msg === 'Ungültigen Notizblock entfernt' && l.documentName === 'k1/arbeit@0',
			),
		).toBe(true)
	})
})
