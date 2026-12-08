/**
 * Anmeldung von connectBoard mit kurzlebigem WebSocket-Token (M4): Der Browser holt es per fetchWsToken bei jedem
 * Verbindungsaufbau neu. Gegen den echten Board-Sync-Server (in-process, `ws` als Polyfill); fetch liefert hier
 * direkt ein Token aus server/auth.ts, wie es GET /auth/ws-token täte.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import {
	setupAuth,
	startBoardTestServer,
	TEST_USERS,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from '../../../server/board/__tests__/helpers'
import { fetchWsToken } from '../../auth'
import { connectBoard, type BoardConnection, type BoardStatus } from './connection'

let fx: AuthFixture
let auth: typeof import('../../../server/auth')
let server: BoardTestServer
const connections: BoardConnection[] = []

beforeAll(async () => {
	fx = await setupAuth()
	auth = await import('../../../server/auth')
})
afterAll(() => fx.cleanup())

afterEach(async () => {
	for (const c of connections.splice(0)) c.destroy()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	await server?.close()
})

function connect(token: string | (() => Promise<string>)): BoardConnection {
	const conn = connectBoard({
		url: server.url,
		token,
		courseId: 'k1',
		WebSocketPolyfill: WebSocket,
	})
	connections.push(conn)
	return conn
}

/** Alle Zustände einer Verbindung ab jetzt. */
function track(c: BoardConnection): BoardStatus[] {
	const seen: BoardStatus[] = [c.status.get()]
	c.status.subscribe((s) => seen.push(s))
	return seen
}

const HOUR = 60 * 60 * 1000

describe('connectBoard mit WebSocket-Token', () => {
	it('holt bei Verbindungsaufbau und jeder Wiederverbindung ein frisches Token (fetchWsToken)', async () => {
		server = await startBoardTestServer()
		const fetchMock = vi.fn(
			async () =>
				new Response(JSON.stringify({ token: auth.createWsToken(TEST_USERS.teilnehmer) })),
		)
		vi.stubGlobal('fetch', fetchMock)
		const c = connect(fetchWsToken)
		await waitFor(() => c.status.get() === 'synced', { label: 'synced' })
		const first = fetchMock.mock.calls.length
		expect(first).toBeGreaterThanOrEqual(2) // je Dokument eins: kurs, arbeit
		expect(fetchMock).toHaveBeenCalledWith('/auth/ws-token', { cache: 'no-store' })

		server.dropSockets()
		await waitFor(() => c.status.get() === 'offline', { label: 'offline' })
		await waitFor(() => c.status.get() === 'synced', { label: 'wieder synced', timeout: 10_000 })
		expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(first + 2)
	})

	it('nach Stunden (Standby): ein festes Token wäre abgelaufen, die Funktion holt ein neues', async () => {
		server = await startBoardTestServer()
		const fest = connect(auth.createWsToken(TEST_USERS.teilnehmer))
		const frisch = connect(async () => auth.createWsToken(TEST_USERS.teilnehmer))
		await waitFor(() => [fest, frisch].every((c) => c.status.get() === 'synced'), {
			label: 'synced',
		})

		const realNow = Date.now.bind(Date)
		vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 3 * HOUR)
		server.dropSockets()
		await waitFor(() => frisch.status.get() === 'offline', { label: 'offline' })
		await waitFor(() => frisch.status.get() === 'synced', {
			label: 'frisch wieder synced',
			timeout: 10_000,
		})
		await waitFor(() => fest.status.get() === 'denied', {
			label: 'festes Token abgewiesen',
			timeout: 10_000,
		})
	})

	it('leeres Token (Sitzung ungültig, /auth/ws-token 401) → denied mit invalid-token', async () => {
		server = await startBoardTestServer()
		const c = connect(async () => '')
		await expect(c.me).rejects.toMatchObject({ reason: 'invalid-token' })
		await waitFor(() => c.status.get() === 'denied', { label: 'denied' })
	})

	it('Token-Abruf scheitert (Netz, 502) → kein denied, neuer Versuch, dann synced', async () => {
		server = await startBoardTestServer()
		let calls = 0
		const c = connect(async () => {
			calls++
			if (calls === 1) throw new Error('WebSocket-Token: HTTP 502')
			return auth.createWsToken(TEST_USERS.teilnehmer)
		})
		const seen = track(c)
		await waitFor(() => c.status.get() === 'synced', { label: 'synced', timeout: 10_000 })
		expect(seen).toContain('offline')
		expect(seen).not.toContain('denied')
		expect(calls).toBeGreaterThanOrEqual(3)
	})
})
