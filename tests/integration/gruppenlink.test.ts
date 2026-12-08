/**
 * Gruppenlink am echten server/sync.ts (eigener Prozess, eigener Port, Temp-Ordner): Ein Gast tritt per Link bei,
 * verbindet sich per Hocuspocus mit dem Arbeitsdokument seines Kurs-Boards und schreibt; das Kurs-Dokument ist für ihn
 * nur lesend; ein anderes Kurs-Board und gewöhnliche Räume werden abgewiesen; nach „Link erneuern“ gilt die alte
 * Sitzung nicht mehr.
 *
 * Die Kurs-Boards legt der Test direkt im Store an (kurs-boards.json in AUTH_DATA_DIR, vor dem Start des Servers: er
 * hält die Datei im Speicher). „Link erneuern“ schreibt der Test ebenfalls in die Datei und startet den Server neu.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { writeTestContentDir } from '../course-index-fixture'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import {
	kursBoardAnlegen,
	setupAuth,
	waitFor,
	type AuthFixture,
} from '../../server/board/__tests__/helpers'

const ROOT = resolve(import.meta.dirname, '../..')

/** Test index and guides for the spawned server (the engine tree ships only the demo course). */
const content = writeTestContentDir([])
const PORT = 31_000 + Math.floor(Math.random() * 2000)
const BASE = `http://127.0.0.1:${PORT}`
const WS = `ws://127.0.0.1:${PORT}/board-ws`

const BOARD = 'k-2026-11-19-trail-aaaaaa'
const ANDERES = 'k-2026-11-19-trail-bbbbbb'

let fx: AuthFixture
let cwd: string
let proc: ChildProcess | null = null
let output = ''
let link: { token: string; version: number }
let anderesLink: { token: string }
const clients: Client[] = []

async function starten(): Promise<void> {
	proc = spawn(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, 'server/sync.ts')], {
		cwd,
		env: {
			...process.env,
			// not 'production': the server reads BOARD_CONTENT_DIR only outside production (server/board/content-dir.ts)
			NODE_ENV: 'test',
			BOARD_CONTENT_DIR: content,
			SYNC_PORT: String(PORT),
			AUTH_DATA_DIR: fx.authDir,
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	const p = proc
	p.stdout?.on('data', (d) => (output += d))
	p.stderr?.on('data', (d) => (output += d))
	for (let i = 0; i < 150; i++) {
		if (p.exitCode !== null) throw new Error(`sync.ts beendet:\n${output.slice(-2000)}`)
		try {
			if ((await fetch(`${BASE}/auth/status`)).ok) return
		} catch {
			// noch nicht oben
		}
		await new Promise((r) => setTimeout(r, 100))
	}
	throw new Error(`sync.ts nicht erreichbar:\n${output.slice(-2000)}`)
}

async function stoppen(): Promise<void> {
	const p = proc
	proc = null
	if (!p || p.exitCode !== null) return
	p.kill('SIGTERM')
	for (let i = 0; i < 50 && p.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100))
	if (p.exitCode === null) p.kill('SIGKILL')
}

beforeAll(async () => {
	fx = await setupAuth()
	cwd = mkdtempSync(join(tmpdir(), 'gruppenlink-'))
	const board = await kursBoardAnlegen(BOARD, 'trail')
	const anderes = await kursBoardAnlegen(ANDERES, 'trail')
	link = board.link
	anderesLink = anderes.link
	await starten()
}, 30_000)

afterEach(() => {
	for (const c of clients.splice(0)) c.destroy()
})

afterAll(async () => {
	await stoppen()
	rmSync(cwd, { recursive: true, force: true })
	rmSync(content, { recursive: true, force: true })
	fx.cleanup()
})

// --- Hilfen ------------------------------------------------------------------

interface Client {
	doc: Y.Doc
	state: { synced: boolean; scope?: string; failed?: string }
	destroy: () => void
}

function verbinden(name: string, token: string): Client {
	const doc = new Y.Doc()
	const state: Client['state'] = { synced: false }
	const socket = new HocuspocusProviderWebsocket({ url: WS, WebSocketPolyfill: WebSocket })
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
	})
	provider.attach()
	const client: Client = {
		doc,
		state,
		destroy: () => {
			provider.destroy()
			socket.destroy()
		},
	}
	clients.push(client)
	return client
}

const synced = (c: Client) => waitFor(() => c.state.synced, { label: 'synced', timeout: 8000 })
const failed = (c: Client) =>
	waitFor(() => c.state.failed !== undefined, { label: 'failed', timeout: 8000 })

/** Beitritt über den Link wie im Browser; liefert den Wert des Cookies `session` (Sitzungs-Token). */
async function beitreten(token: string, name: string): Promise<string> {
	const res = await fetch(`${BASE}/auth/gruppe/${token}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
		body: JSON.stringify({ name }),
	})
	expect(res.status).toBe(200)
	expect(await res.json()).toEqual({ ok: true })
	const m = /^session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')
	expect(m).not.toBeNull()
	return decodeURIComponent(m![1])
}

const statusMit = async (token: string) =>
	(
		await fetch(`${BASE}/auth/status`, {
			headers: { Cookie: `session=${encodeURIComponent(token)}` },
		})
	).json()

// --- Tests -------------------------------------------------------------------

describe('Gruppenlink am echten Sync-Server', () => {
	it('GET /auth/gruppe/:token öffentlich; unbekanntes Token 404', async () => {
		const ok = await fetch(`${BASE}/auth/gruppe/${link.token}`)
		expect(ok.status).toBe(200)
		expect(await ok.json()).toMatchObject({
			board: { modul: 'trail' },
			angemeldet: false,
			staff: false,
		})
		expect((await fetch(`${BASE}/auth/gruppe/${'z'.repeat(32)}`)).status).toBe(404)
		expect((await fetch(`${BASE}/auth/gruppe/kurz`)).status).toBe(404)
	})

	it('Gast schreibt im Arbeitsdokument seines Boards, der Trainer sieht es', async () => {
		const sitzung = await beitreten(link.token, 'Gina')
		const gast = verbinden(`${BOARD}/trail/arbeit@0`, sitzung)
		const trainer = verbinden(`${BOARD}/trail/arbeit@0`, fx.tokens.trainer)
		await synced(gast)
		await synced(trainer)
		expect(gast.state.scope).toBe('read-write')

		gast.doc.getMap('shapes').set('shape:gast', 'Notiz von Gina')
		await waitFor(() => trainer.doc.getMap('shapes').get('shape:gast') === 'Notiz von Gina', {
			label: 'Notiz beim Trainer',
		})
	})

	it('das Kurs-Dokument des Boards ist für den Gast nur lesend', async () => {
		const sitzung = await beitreten(link.token, 'Gina')
		const gast = verbinden(`${BOARD}/trail/kurs`, sitzung)
		const trainer = verbinden(`${BOARD}/trail/kurs`, fx.tokens.trainer)
		await synced(gast)
		await synced(trainer)
		expect(gast.state.scope).toBe('readonly')
		expect(trainer.state.scope).toBe('read-write')

		gast.doc.getMap('hidden').set('frame:gast', true)
		await new Promise((r) => setTimeout(r, 200))
		trainer.doc.getMap('hidden').set('frame:trainer', true)
		await waitFor(() => gast.doc.getMap('hidden').get('frame:trainer') === true, {
			label: 'Trainer-Änderung beim Gast',
		})
		expect(trainer.doc.getMap('hidden').has('frame:gast')).toBe(false)
	})

	it('anderes Kurs-Board, gewöhnlicher Raum, Vorlage und fremdes Modul werden abgewiesen', async () => {
		const sitzung = await beitreten(link.token, 'Gina')
		const abgewiesen: [string, string][] = [
			[`${ANDERES}/trail/arbeit@0`, 'foreign-room'],
			[`${ANDERES}/trail/kurs`, 'foreign-room'],
			['k1/arbeit@0', 'foreign-room'],
			['k1/trail/arbeit@0', 'foreign-room'],
			['vorlage/trail/kurs', 'foreign-room'],
			// derselbe Raum, aber ein Modul, das nicht das des Boards ist
			[`${BOARD}/arbeit@0`, 'foreign-module'],
			[`${BOARD}/intro/arbeit@0`, 'foreign-module'],
		]
		for (const [dok, grund] of abgewiesen) {
			const c = verbinden(dok, sitzung)
			await failed(c)
			expect(c.state.failed, dok).toBe(grund)
			expect(c.state.synced, dok).toBe(false)
		}
	})

	it('/auth/status am Server: Gast ohne E-Mail, mit Board', async () => {
		const sitzung = await beitreten(link.token, 'Gina')
		const st = await statusMit(sitzung)
		expect(st.authenticated).toBe(true)
		expect(st.user).toMatchObject({ gast: true, courseId: BOARD, kursBoard: { id: BOARD } })
		expect(JSON.stringify(st)).not.toContain('gast/')
	})

	it('nach „Link erneuern“ ist die alte Sitzung abgewiesen, der neue Link führt wieder hinein', async () => {
		const alt = await beitreten(link.token, 'Gina')
		const vorher = verbinden(`${BOARD}/trail/arbeit@0`, alt)
		await synced(vorher)
		vorher.destroy()

		// Der Server hält kurs-boards.json im Speicher: Datei im Test ändern, Server neu starten
		await stoppen()
		const { kursBoards } = await import('../../server/board/kurs-boards.js')
		const neu = kursBoards().linkErneuern(BOARD)!
		expect(neu.link.version).toBe(link.version + 1)
		await starten()

		// alter Link tot, alte Sitzung abgemeldet und am Sync abgewiesen
		expect((await fetch(`${BASE}/auth/gruppe/${link.token}`)).status).toBe(404)
		expect(await statusMit(alt)).toEqual({ authenticated: false })
		const nachher = verbinden(`${BOARD}/trail/arbeit@0`, alt)
		await failed(nachher)
		expect(nachher.state.failed).toBe('unknown-user')

		// anderes Board bleibt unberührt, neuer Link geht
		expect((await fetch(`${BASE}/auth/gruppe/${anderesLink.token}`)).status).toBe(200)
		const frisch = verbinden(`${BOARD}/trail/arbeit@0`, await beitreten(neu.link.token, 'Gina'))
		await synced(frisch)
		expect(frisch.state.scope).toBe('read-write')
	}, 60_000)
})
