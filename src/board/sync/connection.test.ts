/**
 * Integration: connectBoard gegen den echten Board-Sync-Server (in-process,
 * `ws` als WebSocket-Polyfill), Test-Nutzer aus server/board/__tests__/helpers.
 */

import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import {
	captureLogger,
	setupAuth,
	sleep,
	startBoardTestServer,
	tempDataDir,
	TEST_USERS,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
	type TestUserKey,
} from '../../../server/board/__tests__/helpers'
import { createShapeId, type AnyShape } from '../core'
import {
	BOARD_WS_PATH,
	boardDocPrefix,
	boardWsUrl,
	closeAction,
	connectBoard,
	isReadOnlyStatus,
	type BoardConnection,
	type BoardLoss,
} from './connection'
import { colorForUser } from './presence'
import { KursReadOnlyError } from './kurs'

let fx: AuthFixture
let boardUserId: (email: string) => string
let server: BoardTestServer
const connections: BoardConnection[] = []

beforeAll(async () => {
	fx = await setupAuth()
	boardUserId = (await import('../../../server/board/auth')).boardUserId
})
afterAll(() => fx.cleanup())

afterEach(async () => {
	for (const c of connections.splice(0)) c.destroy()
	await server?.close()
})

function connectAs(user: TestUserKey, courseId = 'k1', modul?: string): BoardConnection {
	const conn = connectBoard({
		url: server.url,
		token: fx.tokens[user],
		courseId,
		modul,
		WebSocketPolyfill: WebSocket,
	})
	connections.push(conn)
	return conn
}

const synced = (...cs: BoardConnection[]) =>
	waitFor(() => cs.every((c) => c.status.get() === 'synced'), { label: 'synced' })

/** Sammelt die Meldungen über verworfene Arbeit (subscribeLoss). */
function lossesOf(c: BoardConnection): BoardLoss[] {
	const losses: BoardLoss[] = []
	c.subscribeLoss((loss) => losses.push(loss))
	return losses
}

function note(id: string, text: string): AnyShape {
	return {
		id,
		type: 'note',
		pageId: 'page:automation',
		parentId: null,
		x: 10,
		y: 20,
		index: 'a1',
		props: {
			w: 200,
			h: 200,
			color: 'yellow',
			size: 'm',
			richText: {
				type: 'doc',
				content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
			},
			scale: 1,
		},
		meta: {},
	}
}

/** Wie startBoardTestServer, aber mit kleinen Größengrenzen (server/board/limits.ts). */
async function startLimitedServer(limits: {
	maxUpdateBytes?: number
	maxDocumentBytes?: number
}): Promise<BoardTestServer> {
	const mod = await import('../../../server/board/server')
	const dataDir = tempDataDir()
	const { logger, lines } = captureLogger()
	const hocuspocus = mod.createBoardServer({
		dataDir,
		logger,
		debounce: 30,
		maxDebounce: 200,
		snapshotIntervalMs: 0,
		cleanupIntervalMs: 0,
		...limits,
	})
	const handleUpgrade = mod.createBoardUpgradeHandler(hocuspocus, logger)
	const httpServer = http.createServer()
	const sockets = new Set<Duplex>()
	httpServer.on('upgrade', (req, socket, head) => {
		sockets.add(socket)
		socket.on('close', () => sockets.delete(socket))
		if (mod.isBoardUpgradePath(req.url)) handleUpgrade(req, socket, head)
		else socket.destroy()
	})
	await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
	const { port } = httpServer.address() as AddressInfo
	return {
		url: `ws://127.0.0.1:${port}${mod.BOARD_WS_PATH}`,
		dataDir,
		hocuspocus,
		lines,
		dropSockets: () => sockets.forEach((socket) => socket.destroy()),
		close: async () => {
			hocuspocus.closeConnections()
			httpServer.closeAllConnections()
			await new Promise<void>((resolve) => httpServer.close(() => resolve()))
			await waitFor(() => hocuspocus.getDocumentsCount() === 0, { label: 'Dokumente entladen' })
			rmSync(dataDir, { recursive: true, force: true })
		},
	}
}

describe('boardWsUrl', () => {
	it('folgt dem Protokoll der Seite', () => {
		expect(boardWsUrl({ protocol: 'http:', host: 'localhost:5273' })).toBe(
			`ws://localhost:5273${BOARD_WS_PATH}`,
		)
		expect(boardWsUrl({ protocol: 'https:', host: 'board.example' })).toBe(
			'wss://board.example/board-ws',
		)
	})
})

describe('connectBoard', () => {
	it('verbindet, meldet Identität und Schreibrecht je Rolle', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		const statuses: string[] = []
		tn.status.subscribe((s) => statuses.push(s))
		expect(tn.status.get()).toBe('connecting')
		await synced(tr, tn)
		expect(statuses).toEqual(['synced'])

		expect(await tr.me).toEqual({
			userId: boardUserId(TEST_USERS.trainer.email),
			name: TEST_USERS.trainer.name,
			role: 'trainer',
		})
		expect((await tn.me).role).toBe('teilnehmer')
		expect(tr.kurs.readOnly).toBe(false)
		expect(tn.kurs.readOnly).toBe(true)
	})

	it('Trainer blendet aus → Teilnehmer sieht es', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)
		const changed: string[] = []
		tn.kurs.subscribeHidden((ids) => changed.push(...ids))

		tr.kurs.setHiddenMany(['frame:a', 'frame:b'], true)
		await waitFor(() => tn.kurs.isHidden('frame:b'), { label: 'hidden beim Teilnehmer' })
		expect(tn.kurs.getHiddenIds().sort()).toEqual(['frame:a', 'frame:b'])
		expect(changed.sort()).toEqual(['frame:a', 'frame:b'])
	})

	it('Teilnehmer-Schreibversuch auf kurs wird lokal unterbunden und kommt nicht beim Trainer an', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)

		expect(() => tn.kurs.setHidden('frame:tn', true)).toThrow(KursReadOnlyError)
		expect(() => tn.kurs.setFollowUserId('irgendwer')).toThrow(KursReadOnlyError)
		expect(() => tn.kurs.toggleTimer()).toThrow(KursReadOnlyError)
		expect(tn.kurs.isHidden('frame:tn')).toBe(false)

		// Kontrolle, dass der Kanal funktioniert: eine spätere Trainer-Änderung kommt an
		await sleep(100)
		tr.kurs.setHidden('frame:tr', true)
		await waitFor(() => tn.kurs.isHidden('frame:tr'))
		expect(tr.kurs.getHiddenIds()).toEqual(['frame:tr'])
		expect(tr.kurs.getFollowUserId()).toBeNull()
		expect(server.hocuspocus.documents.get('k1/kurs')?.getMap('hidden').toJSON()).toEqual({
			'frame:tr': true,
		})
	})

	it('Note in arbeit von Teilnehmer A erscheint bei B', async () => {
		server = await startBoardTestServer()
		const a = connectAs('teilnehmer')
		const b = connectAs('teilnehmer2')
		await synced(a, b)
		const seen: string[] = []
		b.store.subscribe((ids) => seen.push(...ids))

		const id = createShapeId()
		a.store.create(note(id, 'Hallo von Anna'))
		await waitFor(() => b.store.get(id) !== undefined, { label: 'Note bei B' })
		expect(b.store.get(id)).toEqual(a.store.get(id))
		expect(seen).toContain(id)
	})

	it('Presence von A erscheint bei B mit der Server-ID', async () => {
		server = await startBoardTestServer()
		const a = connectAs('teilnehmer')
		const b = connectAs('teilnehmer2')
		await synced(a, b)
		await a.me

		a.presence.setCursor({ x: 42, y: 7 })
		a.presence.setViewport({ x: 0, y: 0, w: 1200, h: 800 })
		await waitFor(() => b.presence.getPeers().some((p) => p.cursor?.x === 42), {
			label: 'Presence bei B',
		})
		const [peer] = b.presence.getPeers()
		const annaId = boardUserId(TEST_USERS.teilnehmer.email)
		expect(peer.user.id).toBe(annaId)
		expect(peer.user.name).toBe(TEST_USERS.teilnehmer.name)
		expect(peer.viewport).toEqual({ x: 0, y: 0, w: 1200, h: 800 })
		expect(JSON.stringify(peer)).not.toContain('@')
		// A sieht sich selbst nicht
		await waitFor(() => a.presence.getPeers().length === 1)
		expect(a.presence.getPeers()[0].user.id).toBe(boardUserId(TEST_USERS.teilnehmer2.email))
	})

	it('Timer-Start beim Trainer → gleiche Endzeit beim Teilnehmer', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)
		const sessionChanges: number[] = []
		tn.kurs.subscribeSession(() => sessionChanges.push(1))

		tr.kurs.setTimer(10 * 60_000, { start: true })
		const { endsAt } = tr.kurs.getTimer()
		await waitFor(() => tn.kurs.getTimer().running, { label: 'Timer beim Teilnehmer' })
		expect(tn.kurs.getTimer()).toEqual(tr.kurs.getTimer())
		expect(tn.kurs.getTimer().endsAt).toBe(endsAt)
		expect(sessionChanges.length).toBeGreaterThan(0)

		tr.kurs.setFollowUserId((await tr.me).userId)
		await waitFor(() => tn.kurs.getFollowUserId() === boardUserId(TEST_USERS.trainer.email))
	})

	it('fremder Raum → denied, me lehnt ab', async () => {
		server = await startBoardTestServer()
		const c = connectAs('teilnehmer', 'k2')
		await expect(c.me).rejects.toMatchObject({ name: 'BoardAccessError', reason: 'foreign-room' })
		await waitFor(() => c.status.get() === 'denied')
		await sleep(50)
		expect(c.status.get()).toBe('denied')
	})

	it('Board je Modul: Trainer und AAE-Teilnehmer teilen das AAE-Board, Primary-Teilnehmer sind dort abgewiesen', async () => {
		const AAE = 'second'
		server = await startBoardTestServer()
		const tr = connectAs('trainer', 'k1', AAE)
		const eva = connectAs('aae', 'k1', AAE)
		const auto = connectAs('teilnehmer', 'k1')
		await synced(tr, eva, auto)
		const id = createShapeId()
		tr.store.create(note(id, 'nur im AAE-Board'))
		await waitFor(() => eva.store.get(id) !== undefined, { label: 'Notiz bei Eva' })
		await sleep(50)
		expect(auto.store.get(id)).toBeUndefined()
		expect([...server.hocuspocus.documents.keys()].sort()).toEqual(
			['k1/arbeit@0', 'k1/kurs', `k1/${AAE}/arbeit@0`, `k1/${AAE}/kurs`].sort(),
		)

		const fremd = connectAs('teilnehmer', 'k1', AAE)
		await expect(fremd.me).rejects.toMatchObject({ reason: 'foreign-module' })
		await waitFor(() => fremd.status.get() === 'denied')
	})

	it('boardDocPrefix: Primary zweiteilig, andere Module dreiteilig', () => {
		expect(boardDocPrefix('001')).toBe('001')
		expect(boardDocPrefix('001', 'primary')).toBe('001')
		expect(boardDocPrefix('001', 'second')).toBe('001/second')
	})

	it('Serverfehler beim Laden (kein endgültiger Grund) → offline, nach Behebung verbindet der Client neu', async () => {
		server = await startBoardTestServer()
		const file = join(server.dataDir, 'k1', 'kurs.bin')
		mkdirSync(join(server.dataDir, 'k1'), { recursive: true })
		writeFileSync(file, Y.encodeStateAsUpdate(new Y.Doc()))
		chmodSync(file, 0o000)
		try {
			const c = connectAs('teilnehmer')
			let rejected = false
			c.me.catch(() => (rejected = true))
			await waitFor(() => c.status.get() === 'offline', { label: 'offline' })
			await sleep(300)
			expect(c.status.get()).not.toBe('denied')
			chmodSync(file, 0o644) // Fehler behoben
			await waitFor(() => c.status.get() === 'synced', { label: 'synced', timeout: 10_000 })
			await expect(c.me).resolves.toMatchObject({ role: 'teilnehmer' })
			expect(rejected).toBe(false)
		} finally {
			chmodSync(file, 0o644)
		}
	})

	it('Presence ohne Farbe vom Server: Farbe aus der ID; Laser nur von Staff', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)
		await Promise.all([tr.me, tn.me])
		tr.presence.addLaserPoint({ x: 1, y: 1 })
		tn.presence.addLaserPoint({ x: 2, y: 2 })
		tn.presence.setCursor({ x: 9, y: 9 })
		await waitFor(() => tn.presence.getPeers()[0]?.laser !== undefined, { label: 'Laser beim TN' })
		await waitFor(() => tr.presence.getPeers()[0]?.cursor?.x === 9, {
			label: 'Cursor beim Trainer',
		})
		const [trainerSeen] = tn.presence.getPeers()
		const [teilSeen] = tr.presence.getPeers()
		expect(trainerSeen.user.color).toBe(colorForUser(trainerSeen.user.id))
		expect(teilSeen.user.color).toBe(colorForUser(teilSeen.user.id))
		expect(teilSeen.laser).toBeUndefined()
	})

	it('Server beendet die Verbindung bewusst (Gruppenlink erneuert) → meldet sich sofort neu an', async () => {
		server = await startBoardTestServer()
		const c = connectAs('teilnehmer')
		await synced(c)
		const verlauf: string[] = []
		c.status.subscribe((status) => verlauf.push(status))
		server.hocuspocus.closeConnections()
		await waitFor(() => verlauf.at(-1) === 'synced', { label: 'wieder verbunden' })
		expect(verlauf[0]).toBe('connecting')
	})
})

describe('Reset (Generationen)', () => {
	const shapesOf = (c: BoardConnection) => c.store.getAll().map((s) => s.id)
	const serverShapes = (name: string) =>
		Object.keys(server.hocuspocus.documents.get(name)?.getMap('shapes').toJSON() ?? {})

	it('öffnet arbeit@<n> der aktuellen Generation erst nach dem Kurs-Dokument', async () => {
		server = await startBoardTestServer()
		const c = connectAs('teilnehmer')
		expect(c.generation).toBeNull()
		await synced(c)
		expect(c.generation).toBe(0)
		expect(server.hocuspocus.documents.has('k1/arbeit@0')).toBe(true)
		expect(server.hocuspocus.documents.has('k1/arbeit')).toBe(false)
	})

	it('zwei Clients: nach dem Reset sehen beide ein leeres Board, der alte Stand kommt nicht zurück', async () => {
		server = await startBoardTestServer()
		const a = connectAs('trainer')
		const b = connectAs('teilnehmer')
		await synced(a, b)
		const oldStore = a.store
		const swaps = { a: 0, b: 0 }
		a.subscribeArbeit(() => swaps.a++)
		b.subscribeArbeit(() => swaps.b++)
		const losses = { a: lossesOf(a), b: lossesOf(b) }
		const id = createShapeId()
		b.store.create(note(id, 'vor dem Reset'))
		await waitFor(() => a.store.get(id) !== undefined, { label: 'Note bei A' })
		await waitFor(() => !b.unsent.get(), { label: 'Note bestätigt' })

		const result = await server.hocuspocus.generations.reset('k1')
		expect(result?.generation).toBe(1)

		await waitFor(() => a.generation === 1 && b.generation === 1, { label: 'Generation 1' })
		await synced(a, b)
		expect(swaps).toEqual({ a: 1, b: 1 })
		// Meldung mit Grund; beim Server bestätigte Arbeit ist nichts zu retten
		expect(losses).toEqual({
			a: [{ reason: 'reset', texts: [] }],
			b: [{ reason: 'reset', texts: [] }],
		})
		expect(a.store).not.toBe(oldStore)
		expect(shapesOf(a)).toEqual([])
		expect(shapesOf(b)).toEqual([])
		// Der alte Stand wird nicht in die neue Generation hochgeladen.
		await sleep(300)
		expect(serverShapes('k1/arbeit@1')).toEqual([])
		expect(shapesOf(a)).toEqual([])

		// Neue Generation funktioniert für beide (Store und Presence)
		const id2 = createShapeId()
		a.store.create(note(id2, 'nach dem Reset'))
		await waitFor(() => b.store.get(id2) !== undefined, { label: 'neue Note bei B' })
		a.presence.setCursor({ x: 1, y: 2 })
		await waitFor(() => b.presence.getPeers().some((p) => p.cursor?.x === 1), {
			label: 'Presence nach dem Reset',
		})
		expect(b.presence.getPeers()[0].user.id).toBe(boardUserId(TEST_USERS.trainer.email))
	})

	it('Client war beim Reset offline: lokale Änderungen landen nicht in der neuen Generation', async () => {
		server = await startBoardTestServer()
		const a = connectAs('teilnehmer')
		const b = connectAs('teilnehmer2')
		await synced(a, b)
		const before = createShapeId()
		a.store.create(note(before, 'vor dem Ausfall'))
		await waitFor(() => serverShapes('k1/arbeit@0').includes(before))

		server.dropSockets()
		await waitFor(() => a.status.get() === 'offline' && b.status.get() === 'offline', {
			label: 'offline',
		})
		const losses = { a: lossesOf(a), b: lossesOf(b) }
		const offline = createShapeId()
		a.store.create(note(offline, 'offline geschrieben'))
		expect(a.unsent.get()).toBe(true)
		await server.hocuspocus.generations.reset('k1')

		// Provider verbinden sich mit Backoff neu, sehen Generation 1 und wechseln.
		await waitFor(() => a.generation === 1 && a.status.get() === 'synced', {
			label: 'A in Generation 1',
			timeout: 10_000,
		})
		await waitFor(() => b.generation === 1 && b.status.get() === 'synced', {
			label: 'B in Generation 1',
			timeout: 10_000,
		})
		await sleep(200)
		expect(shapesOf(a)).toEqual([])
		expect(shapesOf(b)).toEqual([])
		expect(serverShapes('k1/arbeit@1')).toEqual([])
		// Der verworfene, nie gesendete Text steht in der Meldung (zum Kopieren); danach ist nichts mehr offen.
		expect(losses).toEqual({
			a: [{ reason: 'reset', texts: ['offline geschrieben'] }],
			b: [{ reason: 'reset', texts: [] }],
		})
		expect(a.unsent.get()).toBe(false)
	})

	it('Teilnehmer kann die Generation nicht setzen (Kurs-Dokument ist für ihn schreibgeschützt)', async () => {
		server = await startBoardTestServer()
		const tn = connectAs('teilnehmer')
		await synced(tn)
		tn.kursDoc.getMap('session').set('arbeitGeneration', 3)
		await sleep(150)
		expect(await server.hocuspocus.generations.current('k1')).toBe(0)
		expect(server.hocuspocus.documents.get('k1/kurs')?.getMap('session').toJSON()).toEqual({})
	})
})

describe('Nicht gesendete Änderungen (unsent)', () => {
	const serverShapes = (name: string) =>
		Object.keys(server.hocuspocus.documents.get(name)?.getMap('shapes').toJSON() ?? {})

	it('Verbindungsaufbau und Wiederverbinden ohne eigene Änderung melden nichts', async () => {
		server = await startBoardTestServer()
		const tn = connectAs('teilnehmer')
		const tr = connectAs('trainer')
		const seen: boolean[] = []
		tn.unsent.subscribe((u) => seen.push(u))
		tr.unsent.subscribe((u) => seen.push(u))
		await synced(tn, tr)
		server.dropSockets()
		await waitFor(() => tn.status.get() === 'offline', { label: 'offline' })
		await waitFor(() => tn.status.get() === 'synced' && tr.status.get() === 'synced', {
			label: 'wieder synced',
			timeout: 10_000,
		})
		await sleep(100)
		expect(seen).toEqual([])
		expect(tn.unsent.get()).toBe(false)
		expect(tr.unsent.get()).toBe(false)
	})

	it('offline Geschriebenes bleibt offen, bis der Server es nach dem Wiederverbinden bestätigt', async () => {
		server = await startBoardTestServer()
		const c = connectAs('teilnehmer')
		await synced(c)
		const seen: boolean[] = []
		c.unsent.subscribe((u) => seen.push(u))
		// online: kurz offen, mit der Bestätigung erledigt
		const online = createShapeId()
		c.store.create(note(online, 'online'))
		expect(c.unsent.get()).toBe(true)
		await waitFor(() => !c.unsent.get(), { label: 'online bestätigt' })
		expect(serverShapes('k1/arbeit@0')).toContain(online)

		server.dropSockets()
		await waitFor(() => c.status.get() === 'offline', { label: 'offline' })
		const offline = createShapeId()
		c.store.create(note(offline, 'offline'))
		expect(c.unsent.get()).toBe(true)
		await sleep(200)
		expect(c.unsent.get()).toBe(true)
		await waitFor(() => c.status.get() === 'synced', { label: 'wieder synced', timeout: 10_000 })
		await waitFor(() => !c.unsent.get(), { label: 'offline bestätigt' })
		expect(serverShapes('k1/arbeit@0')).toContain(offline)
		expect(seen).toEqual([true, false, true, false])
	})

	it('Kurs-Dokument (Staff): offline Ausgeblendetes zählt mit', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		await synced(tr)
		server.dropSockets()
		await waitFor(() => tr.status.get() === 'offline', { label: 'offline' })
		tr.kurs.setHidden('frame:x', true)
		expect(tr.unsent.get()).toBe(true)
		await waitFor(() => tr.status.get() === 'synced', { label: 'wieder synced', timeout: 10_000 })
		await waitFor(() => !tr.unsent.get(), { label: 'bestätigt' })
		expect(server.hocuspocus.documents.get('k1/kurs')?.getMap('hidden').get('frame:x')).toBe(true)
	})
})

describe('presence: false (Druckansicht)', () => {
	it('Druckansicht liest nur und taucht bei niemandem als Person auf', async () => {
		server = await startBoardTestServer()
		const tn = connectAs('teilnehmer')
		await synced(tn)
		const id = createShapeId()
		tn.store.create(note(id, 'für die Druckansicht'))
		const ex = connectBoard({
			url: server.url,
			token: fx.tokens.teilnehmer2,
			courseId: 'k1',
			WebSocketPolyfill: WebSocket,
			presence: false,
		})
		connections.push(ex)
		await synced(ex)
		await waitFor(() => ex.store.get(id) !== undefined, { label: 'Note in der Druckansicht' })
		expect(ex.kurs.readOnly).toBe(true)
		await sleep(150)
		expect(tn.presence.getPeers()).toEqual([])
		expect(ex.arbeitDoc).toBe(ex.store.doc)
	})

	it('leerer Awareness-State {} (hält die Verbindung wach), auch nach Settern wie vom Editor', async () => {
		server = await startBoardTestServer()
		const tn = connectAs('teilnehmer')
		const ex = connectBoard({
			url: server.url,
			token: fx.tokens.teilnehmer2,
			courseId: 'k1',
			WebSocketPolyfill: WebSocket,
			presence: false,
		})
		connections.push(ex)
		await synced(tn, ex)
		const serverState = () =>
			server.hocuspocus.documents
				.get('k1/arbeit@0')
				?.awareness.getStates()
				.get(ex.arbeitDoc.clientID)
		// Nicht-leerer lokaler State: y-protocols erneuert ihn alle 15 s, der Provider bleibt so nie 30 s still.
		await waitFor(() => serverState() !== undefined, { label: 'State beim Server' })
		expect(serverState()).toEqual({})
		// BoardEditor.setPresence ruft diese Setter; die Druckansicht darf trotzdem nicht als Person auftauchen.
		ex.presence.setPageId('page:anders')
		ex.presence.setViewport({ x: 0, y: 0, w: 100, h: 100 })
		ex.presence.setCursor({ x: 1, y: 2 })
		await sleep(150)
		expect(serverState()).toEqual({})
		expect(tn.presence.getPeers()).toEqual([])
	})
})

describe('Größengrenzen (server/board/limits.ts)', () => {
	const serverShapes = (name: string) =>
		Object.keys(server.hocuspocus.documents.get(name)?.getMap('shapes').toJSON() ?? {})

	it('closeAction: zu großes Update einmal neu verbinden, beim zweiten Mal aufgeben; volles Dokument', () => {
		expect(closeAction('update-too-large', false)).toBe('reconnect')
		expect(closeAction('update-too-large', true)).toBe('too-large')
		expect(closeAction('document-too-large', false)).toBe('full')
		expect(closeAction('document-too-large', true)).toBe('full')
		expect(closeAction(undefined, false)).toBe('offline')
		expect(closeAction('', true)).toBe('offline')
	})

	it('schreibgeschützt bei denied, full, too-large', () => {
		expect(isReadOnlyStatus('full')).toBe(true)
		expect(isReadOnlyStatus('too-large')).toBe(true)
		expect(isReadOnlyStatus('denied')).toBe(true)
		expect(isReadOnlyStatus('synced')).toBe(false)
		expect(isReadOnlyStatus('offline')).toBe(false)
		expect(isReadOnlyStatus('connecting')).toBe(false)
	})

	it('update-too-large → einmal neu verbinden, die Änderung kommt per SyncStep2 an', async () => {
		server = await startLimitedServer({ maxUpdateBytes: 20_000 })
		const c = connectAs('teilnehmer')
		await synced(c)
		const seen: string[] = []
		c.status.subscribe((s) => seen.push(s))
		const id = createShapeId()
		c.store.create(note(id, 'x'.repeat(30_000)))
		await waitFor(() => serverShapes('k1/arbeit@0').includes(id), {
			label: 'Note beim Server',
			timeout: 10_000,
		})
		await waitFor(() => c.status.get() === 'synced', { label: 'wieder synced' })
		expect(seen).toContain('connecting')
		expect(seen).not.toContain('too-large')
	})

	it('document-too-large → full: liest frisch abgeglichen weiter, keine Schleife', async () => {
		server = await startLimitedServer({ maxDocumentBytes: 20_000 })
		const a = connectAs('teilnehmer')
		const b = connectAs('teilnehmer2')
		await synced(a, b)
		let swaps = 0
		a.subscribeArbeit(() => swaps++)
		const losses = lossesOf(a)
		const rejected = 'y'.repeat(4000)
		for (let i = 0; i < 12 && a.status.get() !== 'full'; i++) {
			a.store.create(note(createShapeId(), rejected))
			await sleep(150)
		}
		await waitFor(() => a.status.get() === 'full', { label: 'full' })
		// frisches Dokument mit dem Stand des Servers (ohne die abgelehnte Änderung)
		await waitFor(
			() =>
				swaps === 1 &&
				a.store.getAll().length > 0 &&
				a.store.getAll().length === serverShapes('k1/arbeit@0').length,
			{ label: 'Stand des Servers' },
		)
		await waitFor(() => a.status.get() === 'full', { label: 'wieder full nach dem Neuaufbau' })
		// Meldung mit Grund und dem abgelehnten Text; das frische Dokument hat nichts Offenes
		expect(losses).toHaveLength(1)
		expect(losses[0].reason).toBe('full')
		expect(losses[0].texts.length).toBeGreaterThan(0)
		expect(losses[0].texts.every((t) => t === rejected)).toBe(true)
		expect(a.unsent.get()).toBe(false)
		// keine Schleife
		const changes: string[] = []
		a.status.subscribe((s) => changes.push(s))
		await sleep(1000)
		expect(changes).toEqual([])
		expect(swaps).toBe(1)
		// Presence der anderen kommt weiter an
		b.presence.setCursor({ x: 3, y: 4 })
		await waitFor(() => a.presence.getPeers().some((p) => p.cursor?.x === 3), {
			label: 'Presence nach full',
		})
		// Reset (neue Generation) hebt full auf
		await server.hocuspocus.generations.reset('k1')
		await waitFor(() => a.generation === 1 && a.status.get() === 'synced', {
			label: 'synced in Generation 1',
		})
	})
})

describe('Quiz-Kanal (mit echtem Server)', () => {
	const KEY = 'frame:lokal-quiz-n8n#1'
	const steuerung = {
		lauf: 'Xy3kP0aQ9bR_',
		hash: '0a1b2c3d4e5f',
		anzahl: 6,
		phase: 'frage' as const,
		frage: 1,
	}
	const antwort = (antwortNr: 0 | 1 | 2 | 3) => ({
		quiz: KEY,
		lauf: steuerung.lauf,
		hash: steuerung.hash,
		frage: steuerung.frage,
		antwort: antwortNr,
	})

	it('Teilnehmerin sendet über connectBoard(...).quiz und bekommt quiz-ok', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)
		expect(tn.quiz.verbunden).toBe(true)
		tr.kurs.setQuiz(KEY, steuerung)
		await waitFor(() => tn.kurs.getQuiz(KEY) !== null, { label: 'Steuerung beim Teilnehmer' })

		const id = tn.quiz.antworten(antwort(2))
		expect(id).not.toBeNull()
		expect(tn.quiz.ausstehend(KEY)).toMatchObject({ id, frage: 1, antwort: 2 })
		await waitFor(() => tn.quiz.ausstehend(KEY) === null && tn.quiz.meine(KEY) !== null, {
			label: 'quiz-ok',
		})
		expect(tn.quiz.meine(KEY)).toMatchObject({ lauf: steuerung.lauf })
		expect(tn.quiz.meine(KEY)!.antworten[1]).toBe(2)
		// der Server schreibt die Summe ins Kurs-Dokument, alle sehen sie
		await waitFor(() => tn.kurs.getQuizStand(KEY)?.antworten === 1, { label: 'quizStand' })
	})

	it('nach dropSockets kommt quiz-meine wieder', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)
		tr.kurs.setQuiz(KEY, steuerung)
		await waitFor(() => tn.kurs.getQuiz(KEY) !== null)
		tn.quiz.antworten(antwort(3))
		await waitFor(() => tn.quiz.meine(KEY)?.antworten[1] === 3, { label: 'quiz-ok' })
		const vorher = tn.quiz.meine(KEY)

		server.dropSockets()
		await waitFor(() => tn.quiz.meine(KEY) !== vorher, {
			label: 'quiz-meine nach Reconnect',
			timeout: 15_000,
		})
		expect(tn.quiz.meine(KEY)).toEqual({ lauf: steuerung.lauf, antworten: expect.any(Array) })
		expect(tn.quiz.meine(KEY)!.antworten[1]).toBe(3)
	})

	it('Staff bekommt quiz-staff, Teilnehmende nie', async () => {
		server = await startBoardTestServer()
		const tr = connectAs('trainer')
		const tn = connectAs('teilnehmer')
		await synced(tr, tn)
		tr.kurs.setQuiz(KEY, steuerung)
		await waitFor(() => tn.kurs.getQuiz(KEY) !== null)
		tn.quiz.antworten(antwort(0))
		await waitFor(() => tr.quiz.staff(KEY)?.personen.some((p) => p.antworten[1] === 0) === true, {
			label: 'quiz-staff beim Trainer',
		})
		expect(tr.quiz.staff(KEY)!.personen[0]!.anzeige).toBe(TEST_USERS.teilnehmer.name)
		expect(tn.quiz.staff(KEY)).toBeNull()
	})
})
