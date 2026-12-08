/**
 * HTTP-Endpunkte der Kurs-Boards (kurs-board-routes.ts): Rollen, Anlegen mit echter Kopie, Eingaben, Liste,
 * Link erneuern samt Schließen der Gast-Verbindungen, Fehlerpfade (Einfrieren, Kopie, Eintrag) und die öffentliche
 * Auslieferung der eingefrorenen Folien im Aufbau von sync.ts.
 */

import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Express } from 'express'
import request from 'supertest'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
	captureLogger,
	gastToken,
	kursBoardAnlegen,
	setupAuth,
	startBoardTestServer,
	TEST_USERS,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'
import type { KursBoardRoutesOptions } from '../kurs-board-routes.js'

let fx: AuthFixture
let server: BoardTestServer
let app: Express
let schliesseCalls: string[]
const STAND = 'trail@aaaaaaaaaaaa'

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	for (const c of clients.splice(0)) c.destroy()
	await server?.close()
})

async function start(opts: Partial<KursBoardRoutesOptions> = {}) {
	server = await startBoardTestServer()
	schliesseCalls = []
	const express = (await import('express')).default
	const { createInhalteRouter } = await import('../inhalte.js')
	const { createKursBoardRoutes } = await import('../kurs-board-routes.js')
	app = express()
	app.use(express.json())
	// Aufbau wie in sync.ts: Inhalte ohne Anmeldung zuerst, dann die geschützten Kurs-Board-Routen
	app.use(createInhalteRouter({ dir: join(server.dataDir, '..', `inhalte-${process.pid}`) }))
	app.use(
		createKursBoardRoutes({
			board: server.hocuspocus,
			dataDir: server.dataDir,
			logger: captureLogger().logger,
			friere: async () => STAND,
			...opts,
		}),
	)
}

const as = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })
const gueltig = { modul: 'trail', datum: '2026-11-19', trainer: 'Mara', gruppe: '3' }
let zaehler = 0
const raeume = () => readdirSync(server.dataDir).filter((n) => n.startsWith('k-'))

describe('Rollen', () => {
	it.each([
		['GET', '/board/kurs-boards'],
		['POST', '/board/kurs-boards'],
		['POST', '/board/kurs-boards/k-2026-11-19-trail-aaaaaa/link'],
	] as const)('%s %s: ohne Sitzung 401, Teilnehmer 403, Gast 403', async (methode, pfad) => {
		await start()
		const r = (h?: Record<string, string>) => {
			const t = request(app)[methode === 'GET' ? 'get' : 'post'](pfad)
			return h ? t.set(h).send(gueltig) : t.send(gueltig)
		}
		expect((await r()).status).toBe(401)
		expect((await r(as('teilnehmer'))).status).toBe(403)
		const gast = await gastToken(
			(await kursBoardAnlegen(`k-2026-11-19-trail-a0000${zaehler++}`)).id,
		)
		expect((await r({ Authorization: `Bearer ${gast}` })).status).toBe(403)
	})

	it('gelöschter Nutzer: 401 (Rolle live, nicht aus dem Token)', async () => {
		await start()
		const auth = await import('../../auth.js')
		const token = auth.createSessionToken('weg@example.com', 'trainer', 'Weg')
		const res = await request(app)
			.get('/board/kurs-boards')
			.set({ Authorization: `Bearer ${token}` })
		expect(res.status).toBe(401)
	})
})

describe('POST /board/kurs-boards', () => {
	it('legt Raumordner und Eintrag an; Name nach Schema, Stand gesetzt, Link in der Antwort', async () => {
		await start()
		const res = await request(app).post('/board/kurs-boards').set(as('freelancer')).send(gueltig)
		expect(res.status).toBe(201)
		const { board, link, hinweise } = res.body
		expect(board.name).toBe('2026-11-19 Trail Mara Gruppe 3')
		expect(board.stand).toBe(STAND)
		expect(board.id).toMatch(/^k-2026-11-19-trail-[0-9a-f]{6}$/)
		expect(board.eigenes).toBe(true)
		expect(board.erstelltVonName).toBe(TEST_USERS.freelancer.name)
		expect(JSON.stringify(res.body)).not.toContain(TEST_USERS.freelancer.email)
		expect(link.token).toMatch(/^[A-Za-z0-9_-]{32}$/)
		expect(link.version).toBe(1)
		expect(board.link).toEqual(link)
		expect(hinweise).toEqual([])
		expect(raeume()).toContain(board.id)
		expect(existsSync(join(server.dataDir, board.id, 'trail'))).toBe(true)
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().get(board.id)?.stand).toBe(STAND)
	})

	it('trimmt Trainer und Gruppe', async () => {
		await start()
		const res = await request(app)
			.post('/board/kurs-boards')
			.set(as('trainer'))
			.send({ ...gueltig, trainer: '  Tina  ', gruppe: ' A ' })
		expect(res.status).toBe(201)
		expect(res.body.board.name).toBe('2026-11-19 Trail Tina Gruppe A')
	})

	it('ein hochgeladener Kurs ohne aktuelle Fassung oder archiviert wird nicht für neue Boards angeboten', async () => {
		await start()
		const { courseStore, resetCourseStore } = await import('../course-store.js')
		courseStore().create({ id: 'upl', name: 'Upl', order: 3, guide: 'none' })
		try {
			const post = () =>
				request(app)
					.post('/board/kurs-boards')
					.set(as('trainer'))
					.send({ ...gueltig, modul: 'upl' })
			expect((await post()).status).toBe(400)
			courseStore().update('upl', (c) => {
				c.versions.push({ stand: 'upl@aaaaaaaaaaaa', at: 'x', by: 'a@b.c', draftRevision: 1 })
				c.current = 'upl@aaaaaaaaaaaa'
				c.archived = true
			})
			const archiviert = await post()
			expect(archiviert.status).toBe(400)
			expect(archiviert.body.feld).toBe('modul')
		} finally {
			resetCourseStore()
			rmSync(join(process.env.AUTH_DATA_DIR!, 'courses.json'), { force: true })
		}
	})

	it.each([
		['Modul', { modul: 'quatsch' }, 'modul'],
		['Modul fehlt', { modul: undefined }, 'modul'],
		['Datum 2026-02-30', { datum: '2026-02-30' }, 'datum'],
		['Datum Format', { datum: '19.11.2026' }, 'datum'],
		['Trainer leer', { trainer: '   ' }, 'trainer'],
		['Trainer zu lang', { trainer: 'x'.repeat(41) }, 'trainer'],
		['Trainer keine Zeichenkette', { trainer: 5 }, 'trainer'],
		['Gruppe mit Steuerzeichen', { gruppe: 'a\nb' }, 'gruppe'],
		['Gruppe mit Nullbyte', { gruppe: 'a\u0000b' }, 'gruppe'],
	])('400 bei ungültigem Feld: %s', async (_name, aenderung, feld) => {
		await start()
		const vorher = raeume().length
		const res = await request(app)
			.post('/board/kurs-boards')
			.set(as('trainer'))
			.send({ ...gueltig, ...aenderung })
		expect(res.status).toBe(400)
		expect(res.body.feld).toBe(feld)
		expect(res.body.error).toMatch(/\S{3}/)
		expect(raeume().length).toBe(vorher)
	})

	it('Fehler beim Einfrieren: 502, kein Eintrag, kein Raumordner, kein Stacktrace', async () => {
		await start({
			friere: async () => {
				throw new Error('geheim: /pfad/zum/server')
			},
		})
		const { kursBoards } = await import('../kurs-boards.js')
		const vorher = kursBoards().alle().length
		const res = await request(app).post('/board/kurs-boards').set(as('trainer')).send(gueltig)
		expect(res.status).toBe(502)
		expect(JSON.stringify(res.body)).not.toContain('geheim')
		expect(Object.keys(res.body)).toEqual(['error'])
		expect(kursBoards().alle().length).toBe(vorher)
		expect(raeume()).toEqual([])
	})

	it('Fehler bei der Kopie: 500, kein Eintrag', async () => {
		await start({
			kopiere: async () => {
				throw new Error('kaputt')
			},
		})
		const { kursBoards } = await import('../kurs-boards.js')
		const vorher = kursBoards().alle().length
		const res = await request(app).post('/board/kurs-boards').set(as('trainer')).send(gueltig)
		expect(res.status).toBe(500)
		expect(kursBoards().alle().length).toBe(vorher)
		expect(raeume()).toEqual([])
	})

	it('Fehler beim Anlegen nach der Kopie: Raumordner wird wieder entfernt', async () => {
		const { KursBoardStore } = await import('../kurs-boards.js')
		const kaputt = new KursBoardStore(join(tmpdir(), 'gibt-es-nicht', 'x.json'))
		kaputt.anlegen = () => {
			throw new Error('Platte voll')
		}
		await start({ store: kaputt })
		const res = await request(app).post('/board/kurs-boards').set(as('trainer')).send(gueltig)
		expect(res.status).toBe(500)
		expect(raeume()).toEqual([])
		expect(readdirSync(server.dataDir).filter((n) => n.startsWith('.kopie-'))).toEqual([])
	})

	it('fehlende Dateien der Vorlage kommen als hinweise zurück', async () => {
		const bild = 'a'.repeat(64) + '.png'
		await start({
			kopiere: async (o) => {
				mkdirSync(join(o.dataDir, o.zielRaum), { recursive: true })
				writeFileSync(join(o.dataDir, o.zielRaum, 'x'), '')
				return {
					zielRaum: o.zielRaum,
					modul: o.modul,
					vorlageGeneration: 0,
					kopierteAssets: [],
					fehlendeAssets: [bild],
					umgeschriebeneVerweise: 1,
				}
			},
		})
		const res = await request(app).post('/board/kurs-boards').set(as('trainer')).send(gueltig)
		expect(res.status).toBe(201)
		expect(res.body.hinweise).toHaveLength(1)
		expect(res.body.hinweise[0]).toContain(bild)
	})
})

describe('GET /board/kurs-boards', () => {
	it('ohne E-Mail, eigene zuerst, dann Datum absteigend, dann Name', async () => {
		await start()
		const { kursBoards } = await import('../kurs-boards.js')
		const frei: { email: string; name: string } = {
			email: TEST_USERS.freelancer.email,
			name: TEST_USERS.freelancer.name,
		}
		const tina = { email: TEST_USERS.trainer.email, name: TEST_USERS.trainer.name }
		const neu = (id: string, datum: string, gruppe: string, von: typeof frei) =>
			kursBoards().anlegen({
				id,
				modul: 'trail',
				datum,
				trainer: 'T',
				gruppe,
				stand: STAND,
				erstelltVon: von,
			})
		neu('k-2026-01-01-trail-000001', '2026-01-01', 'B', frei)
		neu('k-2026-03-01-trail-000002', '2026-03-01', 'A', tina)
		neu('k-2026-03-01-trail-000003', '2026-03-01', 'B', tina)
		neu('k-2026-02-01-trail-000004', '2026-02-01', 'A', frei)
		const ids = [1, 2, 3, 4].map(
			(n) => `k-2026-0${n === 1 ? 1 : n === 4 ? 2 : 3}-01-trail-00000${n}`,
		)

		const res = await request(app).get('/board/kurs-boards').set(as('freelancer'))
		expect(res.status).toBe(200)
		expect(JSON.stringify(res.body)).not.toContain('@example.com')
		const reihe = (res.body.boards as { id: string }[])
			.map((b) => b.id)
			.filter((id) => ids.includes(id))
		expect(reihe).toEqual([
			'k-2026-02-01-trail-000004',
			'k-2026-01-01-trail-000001',
			'k-2026-03-01-trail-000002',
			'k-2026-03-01-trail-000003',
		])
		const b4 = res.body.boards.find((b: { id: string }) => b.id === ids[3])
		expect(b4).toMatchObject({ eigenes: true, darfLinkErneuern: true })
		expect(b4.link.token).toMatch(/^[A-Za-z0-9_-]{32}$/)
		expect(Object.keys(b4).sort()).toEqual(
			[
				'id',
				'modul',
				'datum',
				'trainer',
				'gruppe',
				'name',
				'stand',
				'erstelltVonName',
				'erstelltAm',
				'eigenes',
				'darfLinkErneuern',
				'darfLoeschen',
				'link',
			].sort(),
		)

		// Trainer: fremde Boards ohne „eigenes“, aber mit Recht zum Erneuern
		const t = await request(app).get('/board/kurs-boards').set(as('trainer'))
		const fremd = t.body.boards.find((b: { id: string }) => b.id === ids[0])
		expect(fremd).toMatchObject({ eigenes: false, darfLinkErneuern: true })
		// Freelancer: fremdes Board darf er nicht erneuern
		const f = res.body.boards.find((b: { id: string }) => b.id === ids[1])
		expect(f).toMatchObject({ eigenes: false, darfLinkErneuern: false })
	})
})

describe('POST /board/kurs-boards/:id/link', () => {
	it('Trainer erneuert ein fremdes Board: Version + 1, altes Token unbekannt', async () => {
		await start({ schliesseGaeste: (raum) => (schliesseCalls.push(raum), 0) })
		const { kursBoards } = await import('../kurs-boards.js')
		const b = await kursBoardAnlegen('k-2026-11-19-trail-b00001')
		const res = await request(app).post(`/board/kurs-boards/${b.id}/link`).set(as('trainer'))
		expect(res.status).toBe(200)
		expect(res.body.link.version).toBe(b.link.version + 1)
		expect(res.body.link.token).not.toBe(b.link.token)
		expect(res.body.link.erneuertAm).not.toBeNull()
		expect(kursBoards().perToken(b.link.token)).toBeNull()
		expect(kursBoards().perToken(res.body.link.token)?.id).toBe(b.id)
		expect(schliesseCalls).toEqual([b.id])
	})

	it('Freelancer: fremdes Board 403 (Link bleibt), eigenes Board ja (Groß-/Kleinschreibung der Mail egal)', async () => {
		await start({ schliesseGaeste: () => 0 })
		const { kursBoards } = await import('../kurs-boards.js')
		const fremd = await kursBoardAnlegen('k-2026-11-19-trail-b00002', 'trail', {
			email: TEST_USERS.trainer.email,
			name: 'Tina',
		})
		const r1 = await request(app).post(`/board/kurs-boards/${fremd.id}/link`).set(as('freelancer'))
		expect(r1.status).toBe(403)
		expect(kursBoards().get(fremd.id)?.link.token).toBe(fremd.link.token)

		const eigen = await kursBoardAnlegen('k-2026-11-19-trail-b00003', 'trail', {
			email: TEST_USERS.freelancer.email.toUpperCase(),
			name: 'Fritz',
		})
		const r2 = await request(app).post(`/board/kurs-boards/${eigen.id}/link`).set(as('freelancer'))
		expect(r2.status).toBe(200)
		expect(r2.body.link.version).toBe(2)
	})

	it('unbekanntes Board: 404', async () => {
		await start()
		const res = await request(app)
			.post('/board/kurs-boards/k-2026-11-19-trail-ffffff/link')
			.set(as('trainer'))
		expect(res.status).toBe(404)
	})
})

describe('Gast-Verbindungen schließen', () => {
	interface Client {
		provider: HocuspocusProvider
		socket: HocuspocusProviderWebsocket
		state: { synced: boolean }
	}
	function verbinde(name: string, token: string): Client {
		const socket = new HocuspocusProviderWebsocket({
			url: server.url,
			WebSocketPolyfill: WebSocket,
		})
		const state = { synced: false }
		const provider = new HocuspocusProvider({
			websocketProvider: socket,
			name,
			token,
			document: new Y.Doc(),
			onSynced: () => {
				state.synced = true
			},
		})
		provider.attach()
		const c = { provider, socket, state, destroy: () => (provider.destroy(), socket.destroy()) }
		clients.push(c)
		return c
	}

	it('schließt Gäste dieses Raums, Staff und Gäste anderer Räume bleiben', async () => {
		await start()
		const a = await kursBoardAnlegen('k-2026-11-19-trail-c00001', 'trail', {
			email: TEST_USERS.trainer.email,
			name: 'Tina',
		})
		const b = await kursBoardAnlegen('k-2026-11-19-trail-c00002')
		const dokA = `${a.id}/trail/arbeit@0`
		const dokB = `${b.id}/trail/arbeit@0`
		const staff = verbinde(dokA, fx.tokens.trainer)
		const gast = verbinde(dokA, await gastToken(a.id, 1, 'Gina'))
		const gastB = verbinde(dokB, await gastToken(b.id, 1, 'Gabi'))
		await waitFor(() => [staff, gast, gastB].every((c) => c.state.synced), { label: 'synced' })
		const zaehle = (dok: string) => server.hocuspocus.documents.get(dok)?.getConnectionsCount() ?? 0
		expect(zaehle(dokA)).toBe(2)

		const res = await request(app).post(`/board/kurs-boards/${a.id}/link`).set(as('freelancer'))
		expect(res.status).toBe(403) // fremdes Board
		const ok = await request(app).post(`/board/kurs-boards/${a.id}/link`).set(as('trainer'))
		expect(ok.status).toBe(200)

		await waitFor(() => zaehle(dokA) === 1, { label: 'Gast getrennt' })
		expect(zaehle(dokB)).toBe(1)
		const verbleibend = server.hocuspocus.documents
			.get(dokA)!
			.getConnections()
			.map((c) => (c.context as { gast?: boolean }).gast === true)
		expect(verbleibend).toEqual([false])
	})
})

describe('Eingefrorene Inhalte im Aufbau von sync.ts', () => {
	it('GET /board/inhalt/... nur mit gültiger Sitzung (Nutzer oder Gast); Kurs-Board-Routen nur für Staff', async () => {
		const inhalte = join(tmpdir(), `inhalte-test-${process.pid}-${Date.now()}`)
		mkdirSync(join(inhalte, STAND), { recursive: true })
		writeFileSync(join(inhalte, STAND, 'manifest.json'), '{"ok":true}')
		server = await startBoardTestServer()
		const express = (await import('express')).default
		const { createInhalteRouter } = await import('../inhalte.js')
		const { createKursBoardRoutes } = await import('../kurs-board-routes.js')
		const { authMiddleware } = await import('../../auth-middleware.js')
		const logger = captureLogger().logger
		app = express()
		app.use(express.json())
		app.use('/board/inhalt', authMiddleware)
		app.use(createInhalteRouter({ dir: inhalte, logger }))
		app.use(createKursBoardRoutes({ board: server.hocuspocus, dataDir: server.dataDir, logger }))
		try {
			const url = `/board/inhalt/${STAND}/manifest.json`
			expect((await request(app).get(url)).status).toBe(401)
			const res = await request(app).get(url).set(as('teilnehmer'))
			expect(res.status).toBe(200)
			expect(res.body).toEqual({ ok: true })
			const K = 'k-2026-11-19-trail-f6f6f6'
			await kursBoardAnlegen(K, 'trail')
			const gast = await gastToken(K)
			expect((await request(app).get(url).set('Cookie', `session=${gast}`)).status).toBe(200)
			const { kursBoards } = await import('../kurs-boards.js')
			kursBoards().linkErneuern(K)
			expect((await request(app).get(url).set('Cookie', `session=${gast}`)).status).toBe(401)
			expect((await request(app).get('/board/kurs-boards')).status).toBe(401)
		} finally {
			rmSync(inhalte, { recursive: true, force: true })
		}
	})
})

const clients: { destroy: () => void }[] = []
