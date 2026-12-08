/**
 * Integrationstests: echter HTTP-Server + WebSocket-Upgrade auf /board-ws,
 * HocuspocusProvider (mit `ws` als Polyfill) als Client.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import type { Hocuspocus } from '@hocuspocus/server'
import {
	captureLogger,
	setupAuth,
	sleep,
	tempDataDir,
	TEST_USERS,
	waitFor,
	type AuthFixture,
	type LogLine,
	type TestUserKey,
} from './helpers.js'

let fx: AuthFixture
let mod: typeof import('../server.js')
let boardAuth: typeof import('../auth.js')

beforeAll(async () => {
	fx = await setupAuth()
	mod = await import('../server.js')
	boardAuth = await import('../auth.js')
})

afterAll(() => fx.cleanup())

// --- Test-Server -----------------------------------------------------------

interface TestServer {
	url: string
	dataDir: string
	hocuspocus: Hocuspocus
	lines: LogLine[]
	close: () => Promise<void>
}

const servers: TestServer[] = []
const clients: TestClient[] = []
const dataDirs: string[] = []

async function startServer(
	opts: {
		dataDir?: string
		debounce?: number
		maxDebounce?: number
		maxDocumentBytes?: number
	} = {},
): Promise<TestServer> {
	const dataDir = opts.dataDir ?? tempDataDir()
	if (!opts.dataDir) dataDirs.push(dataDir)
	const { logger, lines } = captureLogger()
	const hocuspocus = mod.createBoardServer({
		dataDir,
		logger,
		debounce: opts.debounce ?? 30,
		maxDebounce: opts.maxDebounce ?? 200,
		snapshotIntervalMs: 0,
		cleanupIntervalMs: 0,
		maxDocumentBytes: opts.maxDocumentBytes,
	})
	const handleUpgrade = mod.createBoardUpgradeHandler(hocuspocus, logger)
	const httpServer = http.createServer()
	httpServer.on('upgrade', (req, socket, head) => {
		if (mod.isBoardUpgradePath(req.url)) handleUpgrade(req, socket, head)
		else socket.destroy()
	})
	await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
	const { port } = httpServer.address() as AddressInfo
	const server: TestServer = {
		url: `ws://127.0.0.1:${port}${mod.BOARD_WS_PATH}`,
		dataDir,
		hocuspocus,
		lines,
		close: async () => {
			hocuspocus.closeConnections()
			httpServer.closeAllConnections()
			await new Promise<void>((resolve) => httpServer.close(() => resolve()))
			// Beim Trennen speichert Hocuspocus sofort und entlädt dann; erst danach dataDir löschen.
			await waitFor(() => hocuspocus.getDocumentsCount() === 0, { label: 'Dokumente entladen' })
		},
	}
	servers.push(server)
	return server
}

// --- Test-Client -----------------------------------------------------------

interface TestClient {
	doc: Y.Doc
	provider: HocuspocusProvider
	socket: HocuspocusProviderWebsocket
	state: { synced: boolean; scope?: string; failed?: string; closed?: string }
	destroy: () => void
}

function connect(
	url: string,
	name: string,
	token: string,
	socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: WebSocket }),
	doc = new Y.Doc(),
): TestClient {
	const state: TestClient['state'] = { synced: false }
	const provider = new HocuspocusProvider({
		websocketProvider: socket,
		name,
		token,
		document: doc,
		onAuthenticated: ({ scope }) => {
			state.scope = scope
		},
		onAuthenticationFailed: ({ reason }) => {
			state.failed = reason
		},
		onSynced: () => {
			state.synced = true
		},
		onClose: ({ event }) => {
			state.closed = event.reason
		},
	})
	provider.attach()
	const client: TestClient = {
		doc,
		provider,
		socket,
		state,
		destroy: () => {
			provider.destroy()
			socket.destroy()
		},
	}
	clients.push(client)
	return client
}

function connectAs(server: TestServer, user: TestUserKey, name: string): TestClient {
	return connect(server.url, name, fx.tokens[user])
}

const synced = (...cs: TestClient[]) =>
	waitFor(() => cs.every((c) => c.state.synced), { label: 'synced' })
const failed = (c: TestClient) => waitFor(() => c.state.failed !== undefined, { label: 'failed' })

afterEach(async () => {
	for (const c of clients.splice(0)) c.destroy()
	for (const s of servers.splice(0)) await s.close()
	for (const d of dataDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function serverMap(server: TestServer, docName: string, mapName: string) {
	return server.hocuspocus.documents.get(docName)?.getMap(mapName).toJSON()
}

// --- Rollen & Räume --------------------------------------------------------

describe('Rollen', () => {
	it('Teilnehmer-Schreiben in kurs wird verworfen, Trainer-Schreiben kommt an', async () => {
		const server = await startServer()
		const tn = connectAs(server, 'teilnehmer', 'k1/kurs')
		const tr = connectAs(server, 'trainer', 'k1/kurs')
		await synced(tn, tr)
		expect(tn.state.scope).toBe('readonly')
		expect(tr.state.scope).toBe('read-write')

		tn.doc.getMap('hidden').set('frame:teilnehmer', true)
		await sleep(150)
		tr.doc.getMap('hidden').set('frame:trainer', true)
		await waitFor(() => tn.doc.getMap('hidden').get('frame:trainer') === true, {
			label: 'Trainer-Änderung beim Teilnehmer',
		})

		expect(serverMap(server, 'k1/kurs', 'hidden')).toEqual({ 'frame:trainer': true })
		expect(tr.doc.getMap('hidden').has('frame:teilnehmer')).toBe(false)
	})

	it('Teilnehmer-Schreiben in arbeit kommt beim zweiten Client an', async () => {
		const server = await startServer()
		const a = connectAs(server, 'teilnehmer', 'k1/arbeit@0')
		const b = connectAs(server, 'teilnehmer2', 'k1/arbeit@0')
		await synced(a, b)
		expect(a.state.scope).toBe('read-write')

		a.doc.getMap('shapes').set('shape:1', 'note von anna')
		await waitFor(() => b.doc.getMap('shapes').get('shape:1') === 'note von anna', {
			label: 'Note beim zweiten Client',
		})
		expect(serverMap(server, 'k1/arbeit@0', 'shapes')).toEqual({ 'shape:1': 'note von anna' })
	})

	it('kurs und arbeit laufen über eine WebSocket-Verbindung mit eigenem Schreibrecht', async () => {
		const server = await startServer()
		const socket = new HocuspocusProviderWebsocket({
			url: server.url,
			WebSocketPolyfill: WebSocket,
		})
		const kurs = connect(server.url, 'k1/kurs', fx.tokens.teilnehmer, socket)
		const arbeit = connect(server.url, 'k1/arbeit@0', fx.tokens.teilnehmer, socket)
		await synced(kurs, arbeit)
		expect(kurs.state.scope).toBe('readonly')
		expect(arbeit.state.scope).toBe('read-write')

		kurs.doc.getMap('hidden').set('x', true)
		arbeit.doc.getMap('shapes').set('y', 'ok')
		await waitFor(() => serverMap(server, 'k1/arbeit@0', 'shapes')?.y === 'ok')
		await sleep(50)
		expect(serverMap(server, 'k1/kurs', 'hidden')).toEqual({})
	})

	it('Freelancer darf kurs schreiben', async () => {
		const server = await startServer()
		const fl = connectAs(server, 'freelancer', 'k1/kurs')
		await synced(fl)
		expect(fl.state.scope).toBe('read-write')
		fl.doc.getMap('session').set('followUserId', 'abc')
		await waitFor(() => serverMap(server, 'k1/kurs', 'session')?.followUserId === 'abc')
	})
})

describe('Folientexte', () => {
	const valid = { original: 'abc', texte: ['Neu'], von: 'Anna', am: '2026-11-22T10:00:00.000Z' }

	it('Trainer-Eintrag kommt bei Teilnehmern an, ungültige Einträge entfernt der Server ohne Text im Log', async () => {
		const server = await startServer()
		const tn = connectAs(server, 'teilnehmer', 'k1/kurs')
		const tr = connectAs(server, 'trainer', 'k1/kurs')
		await synced(tn, tr)

		tr.doc.transact(() => {
			const map = tr.doc.getMap('slideTexts')
			map.set('frame:a#0', valid)
			map.set('kaputt', { ...valid, texte: ['GEHEIMER-TEXT'] })
			map.set('frame:a#1', { ...valid, texte: 'GEHEIMER-TEXT' })
		})
		await waitFor(() => tn.doc.getMap('slideTexts').get('frame:a#0') !== undefined, {
			label: 'Eintrag beim Teilnehmer',
		})
		await waitFor(
			() => Object.keys(serverMap(server, 'k1/kurs', 'slideTexts') ?? {}).length === 1,
			{
				label: 'ungültige Einträge entfernt',
			},
		)
		await waitFor(() => tr.doc.getMap('slideTexts').size === 1, { label: 'Entfernen beim Trainer' })
		expect(serverMap(server, 'k1/kurs', 'slideTexts')).toEqual({ 'frame:a#0': valid })
		const warn = server.lines.filter((l) => String(l.msg).includes('Folientexte'))
		expect(warn.length).toBeGreaterThan(0)
		expect(JSON.stringify(server.lines)).not.toContain('GEHEIMER-TEXT')
		expect(JSON.stringify(warn)).toContain('k1/kurs')
	})

	it('Teilnehmer-Schreiben in slideTexts wird verworfen', async () => {
		const server = await startServer()
		const tn = connectAs(server, 'teilnehmer', 'k1/kurs')
		await synced(tn)
		tn.doc.getMap('slideTexts').set('frame:a#0', valid)
		await sleep(150)
		expect(serverMap(server, 'k1/kurs', 'slideTexts')).toEqual({})
	})
})

describe('Abweisung', () => {
	it('Teilnehmer fordert fremden Raum an → abgewiesen', async () => {
		const server = await startServer()
		const c = connectAs(server, 'teilnehmer', 'k2/arbeit@0')
		await failed(c)
		expect(c.state.failed).toBe('foreign-room')
		expect(c.state.synced).toBe(false)
		expect(server.hocuspocus.documents.has('k2/arbeit@0')).toBe(false)
	})

	it('ungültiges Token → abgewiesen', async () => {
		const server = await startServer()
		const c = connect(server.url, 'k1/arbeit@0', 'abc.def')
		await failed(c)
		expect(c.state.failed).toBe('invalid-token')
	})

	it('ungültiger Dokumentname → abgewiesen', async () => {
		const server = await startServer()
		const c = connectAs(server, 'trainer', 'k1/irgendwas')
		await failed(c)
		expect(c.state.failed).toBe('invalid-document')
	})

	it('arbeit ohne Generation (`k1/arbeit`) → abgewiesen, auch wenn arbeit.bin existiert', async () => {
		const server = await startServer()
		mkdirSync(join(server.dataDir, 'k1'), { recursive: true })
		writeFileSync(join(server.dataDir, 'k1', 'arbeit.bin'), Y.encodeStateAsUpdate(new Y.Doc()))
		const c = connectAs(server, 'trainer', 'k1/arbeit')
		await failed(c)
		expect(c.state.failed).toBe('invalid-document')
		expect(server.hocuspocus.documents.has('k1/arbeit')).toBe(false)
	})

	it('unerwarteter Fehler in onAuthenticate → server-error statt permission-denied', async () => {
		const server = await startServer()
		// kurs.bin als Ordner: Lesen der Generation scheitert mit EISDIR
		mkdirSync(join(server.dataDir, 'k1', 'kurs.bin'), { recursive: true })
		const c = connectAs(server, 'teilnehmer', 'k1/arbeit@0')
		await failed(c)
		expect(c.state.failed).toBe('server-error')
		expect(server.lines.some((l) => l.level >= 50 && l.documentName === 'k1/arbeit@0')).toBe(true)
	})

	it('Fehler beim Laden des Dokuments → server-error', async () => {
		const server = await startServer()
		mkdirSync(join(server.dataDir, 'k1', 'kurs.bin'), { recursive: true })
		const c = connectAs(server, 'trainer', 'k1/kurs')
		await failed(c)
		expect(c.state.failed).toBe('server-error')
		expect(server.hocuspocus.documents.has('k1/kurs')).toBe(false)
	})

	it('Token in der URL-Query wird ignoriert', async () => {
		const server = await startServer()
		const url = `${server.url}?token=${encodeURIComponent(fx.tokens.trainer)}`
		const c = connect(url, 'k1/kurs', '')
		await failed(c)
		expect(c.state.failed).toBe('invalid-token')
	})

	it('loggt Abweisungen ohne Token und E-Mail', async () => {
		const server = await startServer()
		const c = connectAs(server, 'teilnehmer', 'k2/arbeit@0')
		await failed(c)
		const line = server.lines.find((l) => l.reason === 'foreign-room')
		expect(line).toMatchObject({ channel: 'board', documentName: 'k2/arbeit@0' })
		const all = JSON.stringify(server.lines)
		expect(all).not.toContain(fx.tokens.teilnehmer)
		expect(all).not.toContain(TEST_USERS.teilnehmer.email)
	})
})

describe('Kontext & Logging', () => {
	it('Kontext enthält { userId, name, role, courseId } und keine E-Mail', async () => {
		const server = await startServer()
		const c = connectAs(server, 'teilnehmer', 'k1/arbeit@0')
		await synced(c)
		const [connection] = server.hocuspocus.documents.get('k1/arbeit@0')!.getConnections()
		const ctx = connection.context
		expect(ctx).toMatchObject({
			userId: boardAuth.boardUserId(TEST_USERS.teilnehmer.email),
			name: TEST_USERS.teilnehmer.name,
			role: 'teilnehmer',
			courseId: 'k1',
		})
		expect(JSON.stringify(ctx)).not.toContain('@')
		expect(JSON.stringify(ctx)).not.toContain(fx.tokens.teilnehmer)
	})

	it('loggt jede Änderung mit userId, Dokument und Byte-Größe (channel: board)', async () => {
		const server = await startServer()
		const c = connectAs(server, 'trainer', 'k1/arbeit@0')
		await synced(c)
		c.doc.getMap('shapes').set('shape:1', 'x')
		const userId = boardAuth.boardUserId(TEST_USERS.trainer.email)
		await waitFor(() => server.lines.some((l) => l.userId === userId && l.bytes !== undefined))
		const line = server.lines.find((l) => l.userId === userId && l.bytes !== undefined)!
		expect(line).toMatchObject({ channel: 'board', documentName: 'k1/arbeit@0' })
		expect(line.bytes).toBeGreaterThan(0)
		expect(typeof line.requestId).toBe('string')
	})
})

// --- Persistenz ------------------------------------------------------------

describe('Persistenz', () => {
	it('Neustart mit gleichem dataDir lädt den Stand', async () => {
		const dataDir = tempDataDir()
		dataDirs.push(dataDir)
		const a = await startServer({ dataDir })
		const c1 = connectAs(a, 'trainer', 'k1/arbeit@0')
		await synced(c1)
		c1.doc.getMap('shapes').set('shape:1', 'überlebt den Neustart')
		const file = join(dataDir, 'k1', 'arbeit.bin')
		await waitFor(() => existsSync(file), { label: 'arbeit.bin geschrieben' })
		c1.destroy()
		await a.close()

		const b = await startServer({ dataDir })
		const c2 = connectAs(b, 'teilnehmer', 'k1/arbeit@0')
		await synced(c2)
		await waitFor(() => c2.doc.getMap('shapes').get('shape:1') === 'überlebt den Neustart', {
			label: 'Stand nach Neustart',
		})
		expect(readdirSync(join(dataDir, 'k1'))).toEqual(['arbeit.bin'])
	})

	it('kaputte Datei → Quarantäne, leerer Start, Log-Eintrag', async () => {
		const dataDir = tempDataDir()
		dataDirs.push(dataDir)
		mkdirSync(join(dataDir, 'k1'), { recursive: true })
		const garbage = Buffer.from('kein yjs')
		writeFileSync(join(dataDir, 'k1', 'arbeit.bin'), garbage)

		const server = await startServer({ dataDir })
		const c = connectAs(server, 'trainer', 'k1/arbeit@0')
		await synced(c)
		expect(c.doc.getMap('shapes').toJSON()).toEqual({})

		const qDir = join(dataDir, 'k1', 'quarantine')
		const [q] = readdirSync(qDir)
		expect(readFileSync(join(qDir, q))).toEqual(garbage)
		expect(server.lines.some((l) => l.level >= 50 && l.documentName === 'k1/arbeit@0')).toBe(true)

		c.doc.getMap('shapes').set('shape:neu', 'neu')
		await waitFor(() => existsSync(join(dataDir, 'k1', 'arbeit.bin')))
		expect(readdirSync(qDir)).toEqual([q])
	})

	it('maxDebounce speichert auch unter Dauer-Änderungen', async () => {
		const server = await startServer({ debounce: 300, maxDebounce: 400 })
		const c = connectAs(server, 'trainer', 'k1/arbeit@0')
		await synced(c)
		const file = join(server.dataDir, 'k1', 'arbeit.bin')

		let storedWhileTyping = false
		const start = Date.now()
		for (let i = 0; Date.now() - start < 1500; i++) {
			c.doc.getMap('shapes').set('shape:1', `stand ${i}`)
			await sleep(50)
			if (existsSync(file)) storedWhileTyping = true
		}
		expect(storedWhileTyping).toBe(true)
	})

	it('flushBoardStores schreibt ausstehende Änderungen sofort', async () => {
		const server = await startServer({ debounce: 60_000, maxDebounce: 120_000 })
		const c = connectAs(server, 'trainer', 'k1/kurs')
		await synced(c)
		c.doc.getMap('hidden').set('frame:1', true)
		await waitFor(() => serverMap(server, 'k1/kurs', 'hidden')?.['frame:1'] === true)
		const file = join(server.dataDir, 'k1', 'kurs.bin')
		expect(existsSync(file)).toBe(false)

		await mod.flushBoardStores(server.hocuspocus)

		const doc = new Y.Doc()
		Y.applyUpdate(doc, readFileSync(file))
		expect(doc.getMap('hidden').toJSON()).toEqual({ 'frame:1': true })
	})
})

describe('Größengrenzen', () => {
	const MiB = 1024 * 1024
	const shapes = (server: TestServer) =>
		server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes')

	it('WebSocket-Nachrichten über 8 MiB schließen die Verbindung (auch vor der Anmeldung)', async () => {
		const server = await startServer()
		const ws = new WebSocket(server.url)
		await new Promise((r) => ws.once('open', r))
		const closed = new Promise<number>((r) => ws.once('close', (code) => r(code)))
		ws.on('error', () => {})
		ws.send(Buffer.alloc(8 * MiB + 1))
		expect(await closed).toBe(1009)
	})

	it('einzelnes Update über 2 MiB wird abgelehnt (Verbindung zum Dokument zu, warn-Log)', async () => {
		const server = await startServer()
		const c = connectAs(server, 'teilnehmer', 'k1/arbeit@0')
		await synced(c)
		c.doc.getMap('shapes').set('gross', 'x'.repeat(2 * MiB + 100))
		await waitFor(() => c.state.closed !== undefined, { label: 'Dokument geschlossen' })
		expect(c.state.closed).toBe('update-too-large')
		expect(shapes(server)?.has('gross') ?? false).toBe(false)
		expect(server.lines.some((l) => l.level === 40 && l.reason === 'update-too-large')).toBe(true)
	})

	it('Erst-Sync mit 3 MiB Offline-Änderungen kommt durch', async () => {
		const server = await startServer()
		const offline = new Y.Doc()
		offline.getMap('shapes').set('offline', 'y'.repeat(3 * MiB))
		const c = connect(server.url, 'k1/arbeit@0', fx.tokens.teilnehmer, undefined, offline)
		await synced(c)
		await waitFor(
			() => (shapes(server)?.get('offline') as string | undefined)?.length === 3 * MiB,
			{
				label: 'Offline-Änderungen auf dem Server',
			},
		)
		expect(c.state.closed).toBeUndefined()
	})

	it('arbeit über der Dokument-Obergrenze nimmt keine Änderungen mehr an', async () => {
		const server = await startServer({ maxDocumentBytes: MiB })
		const c = connectAs(server, 'teilnehmer', 'k1/arbeit@0')
		await synced(c)
		for (let i = 0; i < 5 && c.state.closed === undefined; i++) {
			c.doc.getMap('shapes').set(`teil${i}`, String(i).repeat(300 * 1024))
			await sleep(100)
		}
		await waitFor(() => c.state.closed !== undefined, { label: 'Dokument geschlossen' })
		expect(c.state.closed).toBe('document-too-large')
		// Die Verbindung war die einzige: Hocuspocus speichert und entlädt das Dokument.
		await waitFor(() => !server.hocuspocus.documents.has('k1/arbeit@0'), { label: 'entladen' })
		const stored = new Y.Doc()
		Y.applyUpdate(stored, readFileSync(join(server.dataDir, 'k1', 'arbeit.bin')))
		expect(stored.getMap('shapes').size).toBeLessThan(5)
		expect(stored.getMap('shapes').size).toBeGreaterThanOrEqual(3)
		expect(server.lines.some((l) => l.level === 40 && l.reason === 'document-too-large')).toBe(true)

		// kurs hat keine Dokument-Obergrenze (schreibt nur Staff)
		const tr = connectAs(server, 'trainer', 'k1/kurs')
		await synced(tr)
		tr.doc.getMap('hidden').set('gross', 'z'.repeat(1.5 * MiB))
		await waitFor(() => serverMap(server, 'k1/kurs', 'hidden')?.gross !== undefined)
	})
})

describe('isBoardUpgradePath', () => {
	it('nimmt nur /board-ws (mit oder ohne Query)', () => {
		expect(mod.isBoardUpgradePath('/board-ws')).toBe(true)
		expect(mod.isBoardUpgradePath('/board-ws?x=1')).toBe(true)
		expect(mod.isBoardUpgradePath('/ws?token=abc')).toBe(false)
		expect(mod.isBoardUpgradePath('/?token=abc')).toBe(false)
		expect(mod.isBoardUpgradePath('/board-ws/x')).toBe(false)
		expect(mod.isBoardUpgradePath('/board-wsx')).toBe(false)
		expect(mod.isBoardUpgradePath(undefined)).toBe(false)
	})
})
