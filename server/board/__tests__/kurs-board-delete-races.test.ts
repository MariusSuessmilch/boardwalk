/**
 * Deleting a course board while other work is in flight: quiz writes, documents that are still loading, staff
 * connections, snapshots, and creating a board that shares the slide set. After a deletion that answered 200 with
 * `dateienEntfernt: true`, nothing of the board may come back (no folder, no quiz.json, no live document).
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
	tempDataDir,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'
import { dateiAblage, type QuizAblage } from '../quiz-ablage.js'
import type { KursBoardRoutesOptions } from '../kurs-board-routes.js'

let fx: AuthFixture
let server: BoardTestServer | null = null
let app: Express
const clients: { destroy: () => void }[] = []
const dirs: string[] = []

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	for (const c of clients.splice(0)) c.destroy()
	try {
		await server?.close()
	} catch {
		// a leftover document may keep the close waiting; irrelevant here
	}
	server = null
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const KEY = 'frame:lokal-quiz-n8n#1'
const LAUF = 'Xy3kP0aQ9bR_'
const steuerung = (phase: string, frage: number, lauf = LAUF) => ({
	lauf,
	hash: '0a1b2c3d4e5f',
	anzahl: 6,
	phase,
	frage,
})
const antwort = () =>
	JSON.stringify({
		type: 'quiz-antwort',
		quiz: KEY,
		lauf: LAUF,
		hash: '0a1b2c3d4e5f',
		frage: 0,
		antwort: 1,
		id: 1,
	})

interface Hooks {
	slowLoad: boolean
	slowSave: boolean
	loadStarted: boolean
	saveStarted: boolean
	/** calls of `speichern` that started after `afterDelete` was set */
	savesAfterDelete: number
	afterDelete: boolean
}
const newHooks = (): Hooks => ({
	slowLoad: false,
	slowSave: false,
	loadStarted: false,
	saveStarted: false,
	savesAfterDelete: 0,
	afterDelete: false,
})

async function start(
	hooks: Hooks,
	quizOpts: Record<string, number> = {},
	routeOpts: Partial<KursBoardRoutesOptions> = {},
) {
	const dataDir = tempDataDir()
	dirs.push(dataDir)
	const { logger } = captureLogger()
	const real = dateiAblage(dataDir, logger)
	const ablage: QuizAblage = {
		laden: async (b) => {
			if (hooks.slowLoad) {
				hooks.loadStarted = true
				await sleep(400)
			}
			return real.laden(b)
		},
		speichern: async (b, q) => {
			if (hooks.afterDelete) hooks.savesAfterDelete++
			if (hooks.slowSave) {
				hooks.saveStarted = true
				await sleep(400)
			}
			return real.speichern(b, q)
		},
		zuruecksetzen: (b) => real.zuruecksetzen!(b),
	}
	server = await startBoardTestServer({ dataDir, quiz: { ablage, ...quizOpts } })
	const inhalte = mkdtempSync(join(tmpdir(), 'inhalte-races-'))
	dirs.push(inhalte)
	const express = (await import('express')).default
	const { createKursBoardRoutes } = await import('../kurs-board-routes.js')
	app = express()
	app.use(express.json())
	app.use(
		createKursBoardRoutes({
			board: server.hocuspocus,
			dataDir,
			logger,
			friere: async () => 'trail@aaaaaaaaaaaa',
			inhalteDir: inhalte,
			...routeOpts,
		}),
	)
	return { dataDir, inhalte }
}

function connect(name: string, token: string) {
	const socket = new HocuspocusProviderWebsocket({ url: server!.url, WebSocketPolyfill: WebSocket })
	const doc = new Y.Doc()
	const state = { synced: false, closed: false, stateless: [] as string[] }
	const provider = new HocuspocusProvider({
		websocketProvider: socket,
		name,
		token,
		document: doc,
		onSynced: () => {
			state.synced = true
		},
		onClose: () => {
			state.closed = true
		},
		onStateless: ({ payload }) => state.stateless.push(payload),
	})
	provider.attach()
	const c = { provider, socket, doc, state, destroy: () => (provider.destroy(), socket.destroy()) }
	clients.push(c)
	return c
}

let n = 0
const newId = () => `k-2026-11-19-trail-e${String(n++).padStart(5, '0')}`
const trainerAuth = () => ({ Authorization: `Bearer ${fx.tokens.trainer}` })
/** `.then` starts the request at once (supertest requests are lazy) */
const remove = (id: string, name: string) =>
	request(app)
		.delete(`/board/kurs-boards/${id}`)
		.set(trainerAuth())
		.send({ name })
		.then((r) => r)
const anlegen = (body: object) =>
	request(app)
		.post('/board/kurs-boards')
		.set(trainerAuth())
		.send(body)
		.then((r) => r)

describe('quiz storage after a deletion', () => {
	it('A: a quiz flush of an unloading document that is still running is waited for and leaves nothing', async () => {
		const hooks = newHooks()
		const { dataDir } = await start(hooks, {
			speicherVerzoegerungMs: 5000,
			speicherHoechstensMs: 10000,
		})
		const id = newId()
		const b = await kursBoardAnlegen(id, 'trail')
		const kursName = `${id}/trail/kurs`
		const room = join(dataDir, id)

		const trainer = connect(kursName, fx.tokens.trainer)
		const gast = connect(kursName, await gastToken(id, 1, 'Gina'))
		await waitFor(() => trainer.state.synced && gast.state.synced, { label: 'synced' })
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0))
		await waitFor(() => trainer.doc.getMap('quizStand').get(KEY) !== undefined, { label: 'stand' })
		await sleep(100)
		gast.provider.sendStateless(antwort())
		await waitFor(() => gast.state.stateless.some((s) => JSON.parse(s).type === 'quiz-ok'), {
			label: 'quiz-ok',
		})
		// everyone leaves: the document unloads and the quiz flush begins (slow write)
		hooks.slowSave = true
		trainer.destroy()
		gast.destroy()
		await waitFor(() => hooks.saveStarted, { label: 'flush started' })

		const res = await remove(id, b.name)
		expect(res.status).toBe(200)
		expect(res.body.dateienEntfernt).toBe(true)
		await sleep(700)
		expect(existsSync(room)).toBe(false)
	})

	it('C: a guest whose document is still loading when the board is deleted: no document, no connection, no quiz.json', async () => {
		const hooks = newHooks()
		const { dataDir } = await start(hooks, {
			speicherVerzoegerungMs: 50,
			speicherHoechstensMs: 100,
		})
		const id = newId()
		const b = await kursBoardAnlegen(id, 'trail')
		const kursName = `${id}/trail/kurs`
		const room = join(dataDir, id)

		const trainer = connect(kursName, fx.tokens.trainer)
		await waitFor(() => trainer.state.synced, { label: 'trainer synced' })
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0))
		await waitFor(() => trainer.doc.getMap('quizStand').get(KEY) !== undefined, { label: 'stand' })
		await sleep(200)
		trainer.destroy()
		await waitFor(() => server!.hocuspocus.getDocumentsCount() === 0, { label: 'unloaded' })
		await server!.hocuspocus.quiz.flush()

		hooks.slowLoad = true
		const gast = connect(kursName, await gastToken(id, 1, 'Gina'))
		await waitFor(() => hooks.loadStarted, { label: 'load started' })

		const res = await remove(id, b.name)
		expect(res.status).toBe(200)
		expect(res.body.dateienEntfernt).toBe(true)
		expect(existsSync(room)).toBe(false)

		await sleep(800)
		expect(server!.hocuspocus.documents.has(kursName)).toBe(false)
		expect(gast.state.synced).toBe(false)
		gast.provider.sendStateless(antwort())
		await sleep(500)
		expect(existsSync(room)).toBe(false)
		expect(server!.hocuspocus.getConnectionsCount()).toBe(0)
	})

	it('B: a staff quiz action during a slow quiz write while deleting causes no later write', async () => {
		const hooks = newHooks()
		const { dataDir } = await start(hooks, { speicherVerzoegerungMs: 30, speicherHoechstensMs: 60 })
		const id = newId()
		const b = await kursBoardAnlegen(id, 'trail')
		const kursName = `${id}/trail/kurs`
		const room = join(dataDir, id)

		const trainer = connect(kursName, fx.tokens.trainer)
		const gast = connect(kursName, await gastToken(id, 1, 'Gina'))
		await waitFor(() => trainer.state.synced && gast.state.synced, { label: 'synced' })
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0))
		await waitFor(() => trainer.doc.getMap('quizStand').get(KEY) !== undefined, { label: 'stand' })
		await sleep(100)
		gast.provider.sendStateless(antwort())
		await waitFor(() => gast.state.stateless.some((s) => JSON.parse(s).type === 'quiz-ok'), {
			label: 'quiz-ok',
		})
		await sleep(150) // the answer is stored
		hooks.slowSave = true
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0, 'Lauf2222222_'))
		await waitFor(() => hooks.saveStarted, { label: 'write in flight' })

		// the deletion starts while the write is running; the next staff action comes right behind it
		hooks.afterDelete = true
		const loeschen = remove(id, b.name)
		await sleep(60)
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0, 'Lauf3333333_'))
		const res = await loeschen
		expect(res.status).toBe(200)
		expect(res.body.dateienEntfernt).toBe(true)
		await sleep(1500)
		expect(existsSync(room)).toBe(false)
		expect(hooks.savesAfterDelete).toBe(0)
	})
})

describe('connections', () => {
	it('staff connections are closed too, and a staff reconnect to the deleted board is refused', async () => {
		const hooks = newHooks()
		const { dataDir } = await start(hooks)
		const id = newId()
		const b = await kursBoardAnlegen(id, 'trail')
		const kursName = `${id}/trail/kurs`
		const staff = connect(kursName, fx.tokens.trainer)
		const gast = connect(kursName, await gastToken(id, 1, 'Gina'))
		await waitFor(() => staff.state.synced && gast.state.synced, { label: 'synced' })
		staff.state.closed = false
		gast.state.closed = false

		expect((await remove(id, b.name)).status).toBe(200)
		await waitFor(() => staff.state.closed && gast.state.closed, { label: 'both closed' })
		expect(server!.hocuspocus.documents.has(kursName)).toBe(false)

		// the client reconnects by itself; the server must refuse and no document may come back
		await sleep(1500)
		expect(server!.hocuspocus.documents.has(kursName)).toBe(false)
		expect(server!.hocuspocus.getConnectionsCount()).toBe(0)
		const again = connect(kursName, fx.tokens.trainer)
		await sleep(500)
		expect(again.state.synced).toBe(false)
		expect(server!.hocuspocus.documents.has(kursName)).toBe(false)
		expect(existsSync(join(dataDir, id))).toBe(false)
	})
})

describe('slide set shared with a board that is being created', () => {
	const STAND = 'trail@bbbbbbbbbbbb'
	async function setup(opts: Partial<KursBoardRoutesOptions>, stand = STAND) {
		const hooks = newHooks()
		const ctx = await start(hooks, {}, { friere: async () => stand, ...opts })
		mkdirSync(join(ctx.inhalte, stand), { recursive: true })
		writeFileSync(join(ctx.inhalte, stand, 'manifest.json'), '{"ok":true}')
		const { kursBoards } = await import('../kurs-boards.js')
		const id = newId()
		const old = kursBoards().anlegen({
			id,
			modul: 'trail',
			datum: '2026-11-19',
			trainer: 'T',
			gruppe: '1',
			stand: stand,
			erstelltVon: { email: 'x@example.com', name: 'X' },
		})
		return { ...ctx, old }
	}
	const gueltig = { modul: 'trail', datum: '2026-11-19', trainer: 'M', gruppe: '2' }
	const kopieSlow =
		(ms: number): KursBoardRoutesOptions['kopiere'] =>
		async (o) => {
			await sleep(ms)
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
		}

	it('the set survives when a create has frozen it but not yet written its entry', async () => {
		const { inhalte, old } = await setup({ kopiere: kopieSlow(500) })
		const create = anlegen(gueltig)
		await sleep(150) // the create has its stand and is copying the template
		const res = await remove(old.id, old.name)
		expect(res.status).toBe(200)
		const created = await create
		expect(created.status).toBe(201)
		expect(existsSync(join(inhalte, STAND, 'manifest.json'))).toBe(true)
		expect(created.body.board.stand).toBe(STAND)
	})

	it('a create that gets its stand while the set is being removed freezes it again', async () => {
		const frozen: string[] = []
		const { inhalte, old } = await setup({
			kopiere: kopieSlow(0),
			friere: async () => {
				frozen.push('x')
				mkdirSync(join(inhalte, STAND), { recursive: true })
				writeFileSync(join(inhalte, STAND, 'manifest.json'), '{"ok":true}')
				return STAND
			},
			entferneStand: async (stand, benutzt, dir) => {
				await sleep(300)
				const { entferneStandWennUnbenutzt } = await import('../inhalte.js')
				return entferneStandWennUnbenutzt(stand, benutzt, dir)
			},
		})
		const del = remove(old.id, old.name)
		await sleep(50)
		const created = await anlegen(gueltig)
		expect((await del).status).toBe(200)
		expect(created.status).toBe(201)
		expect(frozen.length).toBeGreaterThanOrEqual(2)
		expect(existsSync(join(inhalte, STAND, 'manifest.json'))).toBe(true)
	})

	it('two deletions of boards sharing a set: a create in between still sees the removal in progress', async () => {
		const X = 'trail@dddddddddddd'
		const calls: number[] = []
		const { inhalte, old } = await setup(
			{
				kopiere: kopieSlow(600),
				// a removal that was decided at its start and finishes later (first 100 ms, a second one would take 500 ms)
				entferneStand: async (stand, _benutzt, dir) => {
					calls.push(Date.now())
					await sleep(calls.length === 1 ? 100 : 500)
					rmSync(join(dir!, stand), { recursive: true, force: true })
					return true
				},
				friere: async () => {
					mkdirSync(join(inhalte, X), { recursive: true })
					writeFileSync(join(inhalte, X, 'manifest.json'), '{"ok":true}')
					return X
				},
			},
			X,
		)
		const { kursBoards } = await import('../kurs-boards.js')
		const second = kursBoards().anlegen({
			id: newId(),
			modul: 'trail',
			datum: '2026-11-19',
			trainer: 'T',
			gruppe: '3',
			stand: X,
			erstelltVon: { email: 'x@example.com', name: 'X' },
		})
		const a = remove(old.id, old.name)
		const b = remove(second.id, second.name)
		await sleep(250) // the first removal is done, the second (if there is one) is still running
		const created = await anlegen(gueltig)
		expect((await a).status).toBe(200)
		expect((await b).status).toBe(200)
		expect(created.status).toBe(201)
		await sleep(700)
		expect(existsSync(join(inhalte, X, 'manifest.json'))).toBe(true)
	})

	it('a create that fails after reserving a set that was skipped by a deletion removes the unused set', async () => {
		const X = 'trail@cccccccccccc'
		const { inhalte, old } = await setup(
			{
				kopiere: async () => {
					await sleep(400)
					throw new Error('copy failed')
				},
			},
			X,
		)
		const create = anlegen(gueltig)
		await sleep(100) // reserved
		expect((await remove(old.id, old.name)).status).toBe(200)
		expect(existsSync(join(inhalte, X))).toBe(true) // skipped: the create still reserves it
		expect((await create).status).toBe(500)
		await waitFor(() => !existsSync(join(inhalte, X)), { label: 'unused set removed' })
	})

	it('the deletion does not wait for a create that hangs while fetching the slides', async () => {
		let release: () => void = () => {}
		const hang = new Promise<void>((r) => (release = r))
		const { dataDir, old } = await setup({
			friere: async () => {
				await hang
				return STAND
			},
		})
		const create = anlegen(gueltig)
		await sleep(100)
		const t0 = Date.now()
		mkdirSync(join(dataDir, old.id), { recursive: true })
		const res = await remove(old.id, old.name)
		expect(res.status).toBe(200)
		expect(Date.now() - t0).toBeLessThan(1500)
		release()
		await create
	})
})

describe('snapshot job', () => {
	it('a snapshot run that races a deletion leaves no folder behind', async () => {
		const { createBoardPersistence } = await import('../persistence.js')
		const dataDir = tempDataDir()
		dirs.push(dataDir)
		const id = newId()
		const room = join(dataDir, id)
		mkdirSync(join(room, 'trail'), { recursive: true })
		writeFileSync(join(room, 'trail', 'kurs.bin'), 'current document')
		// the deletion lands exactly between reading the document and creating the snapshot folder
		const p = createBoardPersistence({
			dataDir,
			logger: captureLogger().logger,
			beforeCreateSnapshotDir: async () => {
				rmSync(room, { recursive: true, force: true })
			},
		})
		await p.snapshot()
		expect(existsSync(room)).toBe(false)
	})

	it('a room marked as deleted gets no snapshot', async () => {
		const { createBoardPersistence } = await import('../persistence.js')
		const { markiereRaumVerworfen } = await import('../verworfene-raeume.js')
		const dataDir = tempDataDir()
		dirs.push(dataDir)
		const id = newId()
		const room = join(dataDir, id)
		mkdirSync(join(room, 'trail'), { recursive: true })
		writeFileSync(join(room, 'trail', 'kurs.bin'), 'doc')
		markiereRaumVerworfen(id)
		const result = await createBoardPersistence({
			dataDir,
			logger: captureLogger().logger,
		}).snapshot()
		expect(result.created).toEqual([])
		expect(existsSync(join(room, 'trail', 'snapshots'))).toBe(false)
		expect(readFileSync(join(room, 'trail', 'kurs.bin'), 'utf8')).toBe('doc')
	})
})

describe('the deleted-room mark itself', () => {
	it('every write path refuses a marked room and creates no folder', async () => {
		const { markiereRaumVerworfen } = await import('../verworfene-raeume.js')
		const hooks = newHooks()
		const { dataDir } = await start(hooks, { speicherVerzoegerungMs: 30, speicherHoechstensMs: 60 })
		const id = newId()
		await kursBoardAnlegen(id, 'trail')
		const room = join(dataDir, id)

		// a live connection that nobody closes (the mark has to hold on its own)
		const trainer = connect(`${id}/trail/kurs`, fx.tokens.trainer)
		await waitFor(() => trainer.state.synced, { label: 'synced' })

		// 1. quiz storage, called directly
		const { logger } = captureLogger()
		await dateiAblage(dataDir, logger).speichern({ courseId: id, modul: 'trail' }, {
			[KEY]: { lauf: LAUF, hash: '0a1b2c3d4e5f', antworten: {} },
		} as never)
		expect(existsSync(room)).toBe(true) // not marked yet: the write works
		rmSync(room, { recursive: true, force: true })
		markiereRaumVerworfen(id)
		await dateiAblage(dataDir, logger).speichern({ courseId: id, modul: 'trail' }, {
			[KEY]: { lauf: LAUF, hash: '0a1b2c3d4e5f', antworten: {} },
		} as never)
		expect(existsSync(room)).toBe(false)

		// 2. the quiz state and 3. the document store
		hooks.afterDelete = true
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0))
		trainer.doc.getMap('notiz').set('k', 'vertraulich')
		await sleep(600)
		expect(hooks.savesAfterDelete).toBe(0)
		expect(existsSync(room)).toBe(false)
	})
})
