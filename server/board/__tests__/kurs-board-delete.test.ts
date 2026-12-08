/**
 * DELETE /board/kurs-boards/:id (kurs-board-routes.ts): permissions, name confirmation, what is removed and in which
 * order, shared slide sets, dead group link and guest sessions, open connections, failure handling, id reuse.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
	sleep,
	startBoardTestServer,
	TEST_USERS,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
	type LogLine,
} from './helpers.js'
import type { KursBoardRoutesOptions } from '../kurs-board-routes.js'

let fx: AuthFixture
let server: BoardTestServer
let app: Express
let inhalte: string
let lines: LogLine[]
let counter = 0
const clients: { destroy: () => void }[] = []

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	for (const c of clients.splice(0)) c.destroy()
	await server?.close()
	if (inhalte) rmSync(inhalte, { recursive: true, force: true })
})

async function start(
	opts: Partial<KursBoardRoutesOptions> = {},
	serverOpts: Parameters<typeof startBoardTestServer>[0] = {},
) {
	server = await startBoardTestServer(serverOpts)
	inhalte = mkdtempSync(join(tmpdir(), 'inhalte-delete-'))
	const captured = captureLogger()
	lines = captured.lines
	const express = (await import('express')).default
	const { createKursBoardRoutes } = await import('../kurs-board-routes.js')
	app = express()
	app.use(express.json())
	app.use(
		createKursBoardRoutes({
			board: server.hocuspocus,
			dataDir: server.dataDir,
			logger: captured.logger,
			friere: async () => 'trail@aaaaaaaaaaaa',
			inhalteDir: inhalte,
			...opts,
		}),
	)
}

const as = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })
const OTHER = { email: TEST_USERS.trainer.email, name: 'Tina' }

/** Registers a board, creates its room folder with files in it and (optionally) its frozen slide set. */
async function board(
	by: { email: string; name: string } | undefined = undefined,
	modul: 'trail' | 'intro' = 'trail',
	stand?: string,
) {
	const id = `k-2026-11-19-${modul}-d${String(counter++).padStart(5, '0')}`
	const { kursBoards } = await import('../kurs-boards.js')
	const b = kursBoards().anlegen({
		id,
		modul,
		datum: '2026-11-19',
		trainer: 'Tina',
		gruppe: '1',
		stand: stand ?? `${modul}@000000000000`,
		erstelltVon: by ?? { email: TEST_USERS.freelancer.email, name: TEST_USERS.freelancer.name },
	})
	const room = join(server.dataDir, id, modul)
	mkdirSync(join(room, 'snapshots'), { recursive: true })
	writeFileSync(join(room, 'notes.txt'), 'x')
	writeFileSync(join(room, 'quiz.json'), '{"names":"Anna"}')
	mkdirSync(join(server.dataDir, id, 'assets'), { recursive: true })
	writeFileSync(join(server.dataDir, id, 'assets', 'f.png'), 'x')
	return { ...b, name: b.name, room: join(server.dataDir, id) }
}

const del = (id: string, key: keyof AuthFixture['tokens'] | null, name?: unknown) => {
	const r = request(app).delete(`/board/kurs-boards/${id}`)
	return (key ? r.set(as(key)) : r).send(name === undefined ? {} : { name })
}

describe('permissions', () => {
	it('unauthenticated 401, participant 403, guest 403; nothing is removed', async () => {
		await start()
		const b = await board()
		expect((await del(b.id, null, b.name)).status).toBe(401)
		expect((await del(b.id, 'teilnehmer', b.name)).status).toBe(403)
		const gast = await gastToken(b.id)
		const res = await request(app)
			.delete(`/board/kurs-boards/${b.id}`)
			.set({ Authorization: `Bearer ${gast}` })
			.send({ name: b.name })
		expect(res.status).toBe(403)
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().get(b.id)).not.toBeNull()
		expect(existsSync(b.room)).toBe(true)
	})

	it('trainer may delete a board of someone else', async () => {
		await start()
		const b = await board()
		const res = await del(b.id, 'trainer', b.name)
		expect(res.status).toBe(200)
		expect(res.body).toEqual({ id: b.id, dateienEntfernt: true })
	})

	it('freelancer: own board yes (mail case does not matter), foreign board 403 and nothing removed', async () => {
		await start()
		const own = await board({ email: TEST_USERS.freelancer.email.toUpperCase(), name: 'Fritz' })
		const foreign = await board(OTHER)
		const no = await del(foreign.id, 'freelancer', foreign.name)
		expect(no.status).toBe(403)
		expect(existsSync(foreign.room)).toBe(true)
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().get(foreign.id)).not.toBeNull()
		expect((await del(own.id, 'freelancer', own.name)).status).toBe(200)
		expect(existsSync(own.room)).toBe(false)
	})

	it('the list tells who may delete', async () => {
		await start()
		const own = await board()
		const foreign = await board(OTHER)
		const res = await request(app).get('/board/kurs-boards').set(as('freelancer'))
		const byId = (id: string) => res.body.boards.find((x: { id: string }) => x.id === id)
		expect(byId(own.id).darfLoeschen).toBe(true)
		expect(byId(foreign.id).darfLoeschen).toBe(false)
		const t = await request(app).get('/board/kurs-boards').set(as('trainer'))
		expect(t.body.boards.find((x: { id: string }) => x.id === foreign.id).darfLoeschen).toBe(true)
	})
})

describe('confirmation and unknown ids', () => {
	it.each([
		['missing', undefined],
		['wrong', 'Etwas anderes'],
		['different case', 'X'],
		['not a string', 5],
	])('name %s: 400 with feld name, nothing removed', async (_label, name) => {
		await start()
		const b = await board()
		const sent = _label === 'different case' ? b.name.toLowerCase() : name
		const res = await del(b.id, 'trainer', sent)
		expect(res.status).toBe(400)
		expect(res.body.feld).toBe('name')
		expect(existsSync(b.room)).toBe(true)
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().get(b.id)).not.toBeNull()
	})

	it('unknown id: 404; id that is not a board id: 404', async () => {
		await start()
		expect((await del('k-2026-11-19-trail-ffffff', 'trainer', 'x')).status).toBe(404)
		expect((await del('001', 'trainer', 'x')).status).toBe(404)
		expect((await del('..%2F..', 'trainer', 'x')).status).toBe(404)
	})

	it('templates are refused (403) and stay', async () => {
		await start()
		mkdirSync(join(server.dataDir, 'vorlage'), { recursive: true })
		writeFileSync(join(server.dataDir, 'vorlage', 'x'), '')
		for (const id of ['vorlage', 'Vorlage']) {
			const res = await del(id, 'trainer', id)
			expect(res.status).toBe(403)
		}
		expect(existsSync(join(server.dataDir, 'vorlage', 'x'))).toBe(true)
	})
})

describe('what is removed', () => {
	it('entry, whole room folder (documents, snapshots, assets, quiz.json), group link and guest session', async () => {
		await start()
		const b = await board()
		const auth = await import('../../auth.js')
		const token = await gastToken(b.id, 1, 'Gina')
		expect(auth.kontoAusSitzung(auth.validateSessionToken(token)!)).not.toBeNull()
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().perToken(b.link.token)?.id).toBe(b.id)

		const res = await del(b.id, 'trainer', b.name)
		expect(res.status).toBe(200)

		expect(kursBoards().get(b.id)).toBeNull()
		expect(
			kursBoards()
				.alle()
				.map((x) => x.id),
		).not.toContain(b.id)
		expect(existsSync(b.room)).toBe(false)
		expect(kursBoards().perToken(b.link.token)).toBeNull()
		expect(auth.kontoAusSitzung(auth.validateSessionToken(token)!)).toBeNull()
		const { raumRecht } = await import('../auth.js')
		const staff = auth.kontoAusSitzung(auth.validateSessionToken(fx.tokens.trainer)!)!
		expect(raumRecht(staff, b.id)).toBeNull()
	})

	it('the entry is written to kurs-boards.json on disk before the files are touched', async () => {
		let onDisk: { boards: Record<string, unknown>; geloescht?: string[] } | null = null
		await start({
			entferneRaumordner: async () => {
				// read the file itself, not the in-memory store
				onDisk = JSON.parse(
					readFileSync(join(process.env.AUTH_DATA_DIR!, 'kurs-boards.json'), 'utf8'),
				)
			},
		})
		const b = await board()
		await del(b.id, 'trainer', b.name)
		expect(onDisk).not.toBeNull()
		expect(Object.keys(onDisk!.boards)).not.toContain(b.id)
		expect(onDisk!.geloescht).toContain(b.id)
	})

	it('second delete is a clean 404', async () => {
		await start()
		const b = await board()
		expect((await del(b.id, 'trainer', b.name)).status).toBe(200)
		const again = await del(b.id, 'trainer', b.name)
		expect(again.status).toBe(404)
		expect(Object.keys(again.body)).toEqual(['error'])
	})

	it('two parallel deletes: exactly one succeeds', async () => {
		await start()
		const b = await board()
		const [a, c] = await Promise.all([del(b.id, 'trainer', b.name), del(b.id, 'trainer', b.name)])
		expect([a.status, c.status].sort()).toEqual([200, 404])
	})

	it('logs one line with id, module and role but neither name nor token nor mail', async () => {
		await start()
		await board() // a foreign board next to it
		const own = await board({ email: TEST_USERS.freelancer.email, name: 'Fritz' })
		await del(own.id, 'freelancer', own.name)
		const line = lines.filter((l) => l.msg === 'Kurs-Board gelöscht')
		expect(line).toHaveLength(1)
		expect(line[0]).toMatchObject({ id: own.id, modul: 'trail', rolle: 'freelancer' })
		const all = JSON.stringify(lines)
		expect(all).not.toContain(own.link.token)
		expect(all).not.toContain(TEST_USERS.freelancer.email)
		expect(all).not.toContain(own.name)
	})
})

describe('shared slide sets', () => {
	const STAND = 'trail@bbbbbbbbbbbb'
	const standDir = () => join(inhalte, STAND)
	const makeStand = () => {
		mkdirSync(standDir(), { recursive: true })
		writeFileSync(join(standDir(), 'manifest.json'), '{}')
	}

	it('kept while another board uses it, removed with the last board', async () => {
		await start()
		makeStand()
		const a = await board(undefined, 'trail', STAND)
		const b = await board(undefined, 'trail', STAND)
		expect((await del(a.id, 'trainer', a.name)).status).toBe(200)
		expect(existsSync(standDir())).toBe(true)
		expect((await del(b.id, 'trainer', b.name)).status).toBe(200)
		expect(existsSync(standDir())).toBe(false)
	})

	it('a different set of another module is not touched', async () => {
		await start()
		makeStand()
		const other = join(inhalte, 'intro@cccccccccccc')
		mkdirSync(other, { recursive: true })
		const a = await board(undefined, 'trail', STAND)
		await del(a.id, 'trainer', a.name)
		expect(existsSync(other)).toBe(true)
		expect(existsSync(standDir())).toBe(false)
	})
})

describe('open connections', () => {
	function connect(name: string, token: string) {
		const socket = new HocuspocusProviderWebsocket({
			url: server.url,
			WebSocketPolyfill: WebSocket,
		})
		const state = { synced: false, closed: false }
		const provider = new HocuspocusProvider({
			websocketProvider: socket,
			name,
			token,
			document: new Y.Doc(),
			onSynced: () => {
				state.synced = true
			},
			onClose: () => {
				state.closed = true
			},
		})
		provider.attach()
		const c = { provider, socket, state, destroy: () => (provider.destroy(), socket.destroy()) }
		clients.push(c)
		return c
	}

	it('closes guest and staff connections, unloads the documents, never writes them back, guest cannot reconnect', async () => {
		// long debounce: the change below is still waiting for its write when the board is deleted
		await start({}, { debounce: 500, maxDebounce: 1000 })
		const b = await board()
		const doc = `${b.id}/trail/arbeit@0`
		const gast = connect(doc, await gastToken(b.id, 1, 'Gina'))
		const staff = connect(doc, fx.tokens.trainer)
		await waitFor(() => gast.state.synced && staff.state.synced, { label: 'synced' })
		// a change that is still waiting for its debounced write
		gast.provider.document.getMap('m').set('k', 'secret-note')
		await waitFor(
			() => server.hocuspocus.documents.get(doc)?.getMap('m').get('k') === 'secret-note',
			{
				label: 'change arrived',
			},
		)
		expect(server.hocuspocus.documents.has(doc)).toBe(true)

		const res = await del(b.id, 'trainer', b.name)
		expect(res.status).toBe(200)
		expect(server.hocuspocus.documents.has(doc)).toBe(false)
		await waitFor(() => gast.state.closed, { label: 'guest closed' })

		// give the debounced store and the quiz writer time to (not) run
		await sleep(1300)
		expect(existsSync(b.room)).toBe(false)
		expect(server.hocuspocus.getDocumentsCount()).toBe(0)
		// the pending write ran and was refused by the guard
		expect(server.lines.map((l) => l.msg)).toContain(
			'Raum gelöscht, Dokument wird nicht gespeichert',
		)

		// a new connection with the old guest token is refused
		const again = connect(doc, await gastToken(b.id, 1, 'Gina'))
		await sleep(300)
		expect(again.state.synced).toBe(false)
		expect(server.hocuspocus.documents.has(doc)).toBe(false)
		expect(existsSync(b.room)).toBe(false)
	})
})

describe('failure handling', () => {
	it('files cannot be removed: entry stays gone, 200 with hinweis, logged with the id only', async () => {
		await start({
			entferneRaumordner: async () => {
				throw new Error('EBUSY /pfad/geheim')
			},
		})
		const b = await board()
		const res = await del(b.id, 'trainer', b.name)
		expect(res.status).toBe(200)
		expect(res.body.dateienEntfernt).toBe(false)
		expect(res.body.hinweis).toMatch(/Administration/)
		expect(JSON.stringify(res.body)).not.toContain('geheim')
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().get(b.id)).toBeNull()
		expect(kursBoards().perToken(b.link.token)).toBeNull()
		const err = lines.find((l) => l.msg === 'Kurs-Board: Dateien nach dem Löschen nicht entfernt')
		expect(err).toMatchObject({ id: b.id })
		expect(JSON.stringify(err)).not.toContain(b.name)
		expect(JSON.stringify(err)).not.toContain(b.link.token)
		expect(lines.find((l) => l.msg === 'Kurs-Board gelöscht')).toMatchObject({
			ergebnis: 'gelöscht, Dateien verbleiben',
		})
		// a second try finds nothing
		expect((await del(b.id, 'trainer', b.name)).status).toBe(404)
	})

	it('the entry cannot be written: 500, board stays as it was', async () => {
		const { kursBoards } = await import('../kurs-boards.js')
		const real = kursBoards()
		const broken = Object.create(real) as typeof real
		broken.loeschen = () => {
			throw new Error('disk full')
		}
		await start({ store: broken })
		const b = await board()
		const res = await del(b.id, 'trainer', b.name)
		expect(res.status).toBe(500)
		expect(existsSync(b.room)).toBe(true)
		expect(real.get(b.id)).not.toBeNull()
	})
})

describe('ids of deleted boards', () => {
	it('the store never hands out a deleted id again', async () => {
		await start()
		const b = await board()
		await del(b.id, 'trainer', b.name)
		const { kursBoards } = await import('../kurs-boards.js')
		expect(kursBoards().warGeloescht(b.id)).toBe(true)
		await expect(kursBoardAnlegen(b.id)).rejects.toThrow()
		expect(kursBoards().get(b.id)).toBeNull()
	})

	it('the tombstone survives a restart (kurs-boards.json) and old entries without it still load', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'kb-store-'))
		try {
			const { KursBoardStore } = await import('../kurs-boards.js')
			const file = join(dir, 'kurs-boards.json')
			const first = new KursBoardStore(file)
			first.anlegen({
				id: 'k-2026-11-19-trail-aa0001',
				modul: 'trail',
				datum: '2026-11-19',
				trainer: 'T',
				gruppe: '1',
				stand: 'trail@aaaaaaaaaaaa',
				erstelltVon: OTHER,
			})
			expect(first.loeschen('k-2026-11-19-trail-aa0001')).not.toBeNull()
			const second = new KursBoardStore(file)
			expect(second.warGeloescht('k-2026-11-19-trail-aa0001')).toBe(true)
			expect(second.alle()).toEqual([])
			// a file written before this feature has no list
			writeFileSync(join(dir, 'old.json'), JSON.stringify({ version: 1, boards: {} }))
			expect(new KursBoardStore(join(dir, 'old.json')).warGeloescht('x')).toBe(false)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})

	it('creating skips an id that was deleted', async () => {
		const { kursBoards } = await import('../kurs-boards.js')
		const kb = await import('../kurs-boards.js')
		await start({
			friere: async () => 'trail@aaaaaaaaaaaa',
			kopiere: async (o) => {
				mkdirSync(join(o.dataDir, o.zielRaum), { recursive: true })
				writeFileSync(join(o.dataDir, o.zielRaum, 'x'), '')
				return {
					zielRaum: o.zielRaum,
					modul: o.modul,
					vorlageGeneration: 0,
					kopierteAssets: [],
					fehlendeAssets: [],
					umgeschriebeneVerweise: 0,
				}
			},
		})
		// every new id collides with a deleted one for the first two draws
		let draws = 0
		const store = kursBoards()
		const original = store.warGeloescht.bind(store)
		store.warGeloescht = (id: string) => (draws++ < 2 ? true : original(id))
		try {
			const res = await request(app)
				.post('/board/kurs-boards')
				.set(as('trainer'))
				.send({ modul: 'trail', datum: '2026-11-19', trainer: 'M', gruppe: '9' })
			expect(res.status).toBe(201)
			expect(kb.kursBoards().get(res.body.board.id)).not.toBeNull()
		} finally {
			store.warGeloescht = original
		}
	})
})
