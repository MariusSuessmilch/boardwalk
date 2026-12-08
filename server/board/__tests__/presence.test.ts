/**
 * whoami-Nachricht und Presence-Schutz: Unit-Tests für guardAwarenessUpdate
 * und Integration über echten Server + HocuspocusProvider.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import {
	applyAwarenessUpdate,
	Awareness,
	encodeAwarenessUpdate,
	removeAwarenessStates,
} from 'y-protocols/awareness'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import type { Connection, Document } from '@hocuspocus/server'
import {
	setupAuth,
	sleep,
	startBoardTestServer,
	TEST_USERS,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
	type TestUserKey,
} from './helpers.js'
import { guardAwarenessUpdate, type WhoamiMessage } from '../presence.js'

let fx: AuthFixture
let boardAuth: typeof import('../auth.js')

beforeAll(async () => {
	fx = await setupAuth()
	boardAuth = await import('../auth.js')
})

afterAll(() => fx.cleanup())

// --- Unit: guardAwarenessUpdate ---------------------------------------------

interface FakeConnection {
	context: unknown
}

function fakeDocument(owned: Map<FakeConnection, Set<number>>) {
	return {
		getConnections: () => [...owned.keys()],
		getClients: (c: FakeConnection) => owned.get(c) ?? new Set<number>(),
	} as unknown as Document
}

const ctx = (userId: string, name = 'Name', role = 'teilnehmer') => ({
	userId,
	name,
	role,
	courseId: 'k1',
})

function guard(
	document: Document,
	connection: FakeConnection | undefined,
	states: Record<number, Record<string, unknown>>,
	removed: number[] = [],
) {
	const stateMap = new Map(Object.entries(states).map(([k, v]) => [Number(k), v]))
	const removedClients = new Set(removed)
	guardAwarenessUpdate({
		document,
		connection: connection as unknown as Connection | undefined,
		states: stateMap,
		removedClients,
	})
	return { states: Object.fromEntries(stateMap), removed: [...removedClients] }
}

describe('guardAwarenessUpdate', () => {
	it('erste Meldung beansprucht die clientId und bekommt die Server-Identität', () => {
		const a: FakeConnection = { context: ctx('ida', 'Anna') }
		const owned = new Map([[a, new Set<number>()]])
		const result = guard(fakeDocument(owned), a, {
			7: {
				user: { id: 'fremd', name: 'Tina', color: '#87cdcb', email: 'x@y.de' },
				cursor: { x: 1, y: 2 },
			},
		})
		// color rechnet der Empfänger aus der id; der Client-Wert wird verworfen
		expect(result.states[7]).toEqual({
			user: { id: 'ida', name: 'Anna' },
			cursor: { x: 1, y: 2 },
		})
		expect(owned.get(a)).toEqual(new Set([7]))
	})

	it('laser nur für Trainer/Freelancer, bei Teilnehmern entfernt', () => {
		const laser = { points: [{ x: 1, y: 2, t: 3 }] }
		const tn: FakeConnection = { context: ctx('idt') }
		const tr: FakeConnection = { context: ctx('idr', 'Tina', 'trainer') }
		const fl: FakeConnection = { context: ctx('idf', 'Fritz', 'freelancer') }
		const owned = new Map([
			[tn, new Set<number>()],
			[tr, new Set<number>()],
			[fl, new Set<number>()],
		])
		const doc = fakeDocument(owned)
		expect(guard(doc, tn, { 1: { laser, cursor: { x: 0, y: 0 } } }).states[1]).toEqual({
			user: { id: 'idt', name: 'Name' },
			cursor: { x: 0, y: 0 },
		})
		expect(guard(doc, tr, { 2: { laser } }).states[2]).toMatchObject({ laser })
		expect(guard(doc, fl, { 3: { laser } }).states[3]).toMatchObject({ laser })
	})

	it('Bearbeitungssperre editing geht bei allen Rollen unverändert durch', () => {
		const tn: FakeConnection = { context: ctx('idt', 'Anna') }
		const owned = new Map([[tn, new Set<number>()]])
		const result = guard(fakeDocument(owned), tn, {
			1: { pageId: 'page:automation', editing: 'shape:abc' },
		})
		expect(result.states[1]).toEqual({
			pageId: 'page:automation',
			editing: 'shape:abc',
			user: { id: 'idt', name: 'Anna' },
		})
	})

	it('verwirft States fremder clientIds und deren Entfernung', () => {
		const a: FakeConnection = { context: ctx('ida') }
		const b: FakeConnection = { context: ctx('idb') }
		const owned = new Map([
			[a, new Set([1])],
			[b, new Set([2])],
		])
		const result = guard(fakeDocument(owned), a, { 1: { cursor: null }, 2: { cursor: null } }, [2])
		expect(Object.keys(result.states)).toEqual(['1'])
		expect(result.removed).toEqual([])
	})

	it('nur eine clientId je Verbindung', () => {
		const a: FakeConnection = { context: ctx('ida') }
		const owned = new Map([[a, new Set<number>()]])
		const result = guard(fakeDocument(owned), a, { 3: { x: 1 }, 4: { x: 2 } })
		expect(Object.keys(result.states)).toEqual(['3'])
	})

	it('derselbe Nutzer übernimmt seine clientId von einer alten Verbindung', () => {
		const alt: FakeConnection = { context: ctx('ida') }
		const neu: FakeConnection = { context: ctx('ida') }
		const owned = new Map([
			[alt, new Set([5])],
			[neu, new Set<number>()],
		])
		const result = guard(fakeDocument(owned), neu, { 5: { x: 1 } })
		expect(Object.keys(result.states)).toEqual(['5'])
		expect(owned.get(neu)).toEqual(new Set([5]))
		expect(owned.get(alt)).toEqual(new Set())
	})

	it('anderer Nutzer kann eine fremde clientId nicht übernehmen', () => {
		const b: FakeConnection = { context: ctx('idb') }
		const a: FakeConnection = { context: ctx('ida') }
		const owned = new Map([
			[b, new Set([5])],
			[a, new Set<number>()],
		])
		const result = guard(fakeDocument(owned), a, { 5: { x: 1 } })
		expect(result.states).toEqual({})
		expect(owned.get(b)).toEqual(new Set([5]))
	})

	it('eigene Entfernung bleibt erlaubt, leere States bleiben leer', () => {
		const a: FakeConnection = { context: ctx('ida') }
		const owned = new Map([[a, new Set([1])]])
		expect(guard(fakeDocument(owned), a, {}, [1]).removed).toEqual([1])
		expect(guard(fakeDocument(owned), a, { 1: {} }).states).toEqual({ 1: {} })
	})

	it('ohne Verbindung (server-intern) unverändert', () => {
		const result = guard(fakeDocument(new Map()), undefined, { 9: { user: { id: 'x' } } }, [8])
		expect(result).toEqual({ states: { 9: { user: { id: 'x' } } }, removed: [8] })
	})
})

// --- Integration ------------------------------------------------------------

interface Client {
	provider: HocuspocusProvider
	doc: Y.Doc
	stateless: WhoamiMessage[]
	synced: boolean
}

let server: BoardTestServer | null = null
const sockets: HocuspocusProviderWebsocket[] = []
const providers: HocuspocusProvider[] = []

afterEach(async () => {
	for (const p of providers.splice(0)) p.destroy()
	for (const s of sockets.splice(0)) s.destroy()
	await server?.close()
	server = null
})

function socketFor(url: string) {
	const socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: WebSocket })
	sockets.push(socket)
	return socket
}

function open(socket: HocuspocusProviderWebsocket, user: TestUserKey, name: string): Client {
	const doc = new Y.Doc()
	const client: Client = { provider: null!, doc, stateless: [], synced: false }
	client.provider = new HocuspocusProvider({
		websocketProvider: socket,
		name,
		token: fx.tokens[user],
		document: doc,
		onStateless: ({ payload }) => client.stateless.push(JSON.parse(payload) as WhoamiMessage),
		onSynced: () => {
			client.synced = true
		},
	})
	client.provider.attach()
	providers.push(client.provider)
	return client
}

const userId = (user: TestUserKey) => boardAuth.boardUserId(TEST_USERS[user].email)

describe('whoami', () => {
	it('schickt je Dokument Identität und readOnly', async () => {
		server = await startBoardTestServer()
		const socket = socketFor(server.url)
		const kurs = open(socket, 'teilnehmer', 'k1/kurs')
		const arbeit = open(socket, 'teilnehmer', 'k1/arbeit@0')
		await waitFor(() => kurs.stateless.length > 0 && arbeit.stateless.length > 0)

		const expected = {
			type: 'whoami',
			userId: userId('teilnehmer'),
			name: TEST_USERS.teilnehmer.name,
			role: 'teilnehmer',
		}
		expect(kurs.stateless).toEqual([{ ...expected, readOnly: true }])
		expect(arbeit.stateless).toEqual([{ ...expected, readOnly: false }])
		expect(JSON.stringify(kurs.stateless)).not.toContain('@')
	})

	it('kommt nach einem Reconnect erneut', async () => {
		server = await startBoardTestServer()
		const socket = socketFor(server.url)
		const c = open(socket, 'teilnehmer', 'k1/arbeit@0')
		await waitFor(() => c.stateless.length === 1)
		socket.webSocket!.close()
		await waitFor(() => c.stateless.length === 2, { timeout: 8000, label: 'zweites whoami' })
	}, 10_000)
})

describe('Presence-Schutz', () => {
	const peerStates = (c: Client) =>
		[...c.provider.awareness!.getStates()]
			.filter(([id]) => id !== c.provider.awareness!.clientID)
			.map(([, s]) => s)

	it('falsche user.id wird mit der echten überschrieben', async () => {
		server = await startBoardTestServer()
		const a = open(socketFor(server.url), 'teilnehmer', 'k1/arbeit@0')
		const b = open(socketFor(server.url), 'teilnehmer2', 'k1/arbeit@0')
		await waitFor(() => a.synced && b.synced)

		a.provider.awareness!.setLocalState({
			user: { id: userId('trainer'), name: TEST_USERS.trainer.name, color: '#db73a6' },
			cursor: { x: 10, y: 20 },
		})
		await waitFor(() => peerStates(b).some((s) => s.cursor?.x === 10), { label: 'Presence bei B' })
		const seen = peerStates(b).find((s) => s.cursor?.x === 10)!
		expect(seen.user).toEqual({
			id: userId('teilnehmer'),
			name: TEST_USERS.teilnehmer.name,
		})
		expect(JSON.stringify(seen)).not.toContain('@')
	})

	it('bündelt Awareness-Broadcasts (flushDelay ~40 ms): 20 Cursor-Updates in 100 ms → wenige Nachrichten', async () => {
		server = await startBoardTestServer()
		const a = open(socketFor(server.url), 'teilnehmer', 'k1/arbeit@0')
		const b = open(socketFor(server.url), 'teilnehmer2', 'k1/arbeit@0')
		await waitFor(() => a.synced && b.synced)
		a.provider.awareness!.setLocalState({ cursor: { x: -1, y: 0 } })
		const aId = a.provider.awareness!.clientID
		await waitFor(() => b.provider.awareness!.getStates().get(aId)?.cursor?.x === -1)

		let received = 0
		b.provider.awareness!.on('update', ({ updated }: { updated: number[] }) => {
			if (updated.includes(aId)) received++
		})
		for (let i = 0; i < 20; i++) {
			a.provider.awareness!.setLocalState({ cursor: { x: i, y: 0 } })
			await sleep(5)
		}
		await waitFor(() => b.provider.awareness!.getStates().get(aId)?.cursor?.x === 19, {
			label: 'letzter Stand bei B',
		})
		await sleep(100)
		expect(received).toBeLessThanOrEqual(6)
	})

	it('fremden Awareness-Client setzen oder entfernen geht nicht', async () => {
		server = await startBoardTestServer()
		const a = open(socketFor(server.url), 'teilnehmer', 'k1/arbeit@0')
		const b = open(socketFor(server.url), 'teilnehmer2', 'k1/arbeit@0')
		const c = open(socketFor(server.url), 'trainer', 'k1/arbeit@0')
		await waitFor(() => a.synced && b.synced && c.synced)

		a.provider.awareness!.setLocalState({ cursor: { x: 1, y: 1 } })
		b.provider.awareness!.setLocalState({ cursor: { x: 2, y: 2 } })
		const bId = b.provider.awareness!.clientID
		await waitFor(() => c.provider.awareness!.getStates().get(bId)?.cursor?.x === 2)

		// A schickt einen State unter Bs clientId (mit höherer Uhr) …
		const fakeDoc = new Y.Doc()
		fakeDoc.clientID = bId
		const fake = new Awareness(fakeDoc)
		for (let i = 0; i < 20; i++) fake.setLocalState({ cursor: { x: 666, y: 666 } })
		applyAwarenessUpdate(a.provider.awareness!, encodeAwarenessUpdate(fake, [bId]), 'test')
		fake.destroy()
		await sleep(150)
		expect(c.provider.awareness!.getStates().get(bId)?.cursor).toEqual({ x: 2, y: 2 })

		// … und versucht, Bs Presence zu entfernen.
		removeAwarenessStates(a.provider.awareness!, [bId], 'test')
		await sleep(150)
		expect(c.provider.awareness!.getStates().get(bId)?.cursor).toEqual({ x: 2, y: 2 })
	})
})
