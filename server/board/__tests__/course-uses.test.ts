/**
 * Every place that used to take the course list from constants (BOARD_MODULE, BOARD_NAMEN, DEFAULT_MODUL) now asks
 * the registry. These tests run with a fixture index whose courses are not part of the committed tree:
 *
 *   beta   order 1, the default course
 *   alpha  order 2, the root folder course (boards directly in the room folder)
 *
 * and, in the last block, an index without a root folder course (a fresh installation).
 */

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express, { type Express } from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
	captureLogger,
	setupAuth,
	startBoardTestServer,
	TEST_USERS,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'

let fx: AuthFixture
let courseMod: typeof import('../courses.js')
let server: BoardTestServer | undefined

const FIXTURE = {
	version: 1,
	courses: [
		{ id: 'alpha', name: 'Alpha course', order: 2, guide: 'staff', rootFolder: true },
		{ id: 'beta', name: 'Beta course', order: 1, guide: 'none', default: true },
	],
}
const FRESH = {
	version: 1,
	courses: [{ id: 'beta', name: 'Beta course', order: 1, guide: 'none' }],
}

beforeAll(async () => {
	fx = await setupAuth()
	courseMod = await import('../courses.js')
})
afterAll(() => fx.cleanup())
beforeEach(() => courseMod.setCourses(courseMod.registryFromIndex(FIXTURE)))
afterEach(async () => {
	await server?.close()
	server = undefined
	courseMod.setCourses(null)
})

const as = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })

describe('names and folders of boards (rooms.ts)', () => {
	it('the root folder course is two-part and lives in the room folder, others are three-part', async () => {
		const rooms = await import('../rooms.js')
		expect(rooms.boardPrefix({ courseId: '001', modul: 'alpha' })).toBe('001')
		expect(rooms.boardPrefix({ courseId: '001', modul: 'beta' })).toBe('001/beta')
		expect(rooms.boardDocName('001', 'kurs', 0, 'alpha')).toBe('001/kurs')
		expect(rooms.boardDocName('001', 'arbeit', 2, 'beta')).toBe('001/beta/arbeit@2')
		// without a course argument the default course of the index (beta, not the first nor the root folder one)
		expect(rooms.boardDocName('001', 'kurs')).toBe('001/beta/kurs')
		expect(rooms.parseBoardDocName('001/arbeit@3')).toEqual({
			courseId: '001',
			modul: 'alpha',
			kind: 'arbeit',
			generation: 3,
		})
		expect(rooms.parseBoardDocName('001/beta/kurs')).toMatchObject({ modul: 'beta' })
		// one name per document: the root folder course has no three-part name; unknown courses have none
		expect(rooms.parseBoardDocName('001/alpha/kurs')).toBeNull()
		expect(rooms.parseBoardDocName('001/primary/kurs')).toBeNull()
		expect(rooms.parseBoardDocName('001/gamma/kurs')).toBeNull()
	})

	it('without a root folder course every course is three-part and two-part names are refused', async () => {
		courseMod.setCourses(courseMod.registryFromIndex(FRESH))
		const rooms = await import('../rooms.js')
		expect(rooms.boardPrefix({ courseId: '001', modul: 'beta' })).toBe('001/beta')
		expect(rooms.parseBoardDocName('001/kurs')).toBeNull()
		expect(rooms.parseBoardDocName('001/beta/kurs')).toMatchObject({ modul: 'beta' })
	})

	it('persistence stores the root folder board in the room folder and the other in a subfolder', async () => {
		server = await startBoardTestServer()
		const { createBoardPersistence } = await import('../persistence.js')
		const p = createBoardPersistence({ dataDir: server.dataDir, logger: captureLogger().logger })
		await p.store('r1/kurs', new Y.Doc())
		await p.store('r1/beta/kurs', new Y.Doc())
		expect(readdirSync(join(server.dataDir, 'r1')).sort()).toEqual(['beta', 'kurs.bin'])
		expect(readdirSync(join(server.dataDir, 'r1', 'beta'))).toEqual(['kurs.bin'])
		await expect(p.loadInto('r1/primary/kurs', new Y.Doc())).rejects.toThrow(/Ungültiger/)
	})
})

describe('users and the status (auth routes)', () => {
	let app: Express
	beforeAll(async () => {
		const { authRouter } = await import('../../auth-routes.js')
		app = express()
		app.use(express.json())
		app.use('/auth', authRouter)
	})

	it('creates a user for a course of the index and refuses one that is not in it', async () => {
		const ok = await request(app).post('/auth/users').set(as('trainer')).send({
			email: 'uli@example.com',
			name: 'Uli',
			role: 'teilnehmer',
			courseId: 'k1',
			modul: 'beta',
		})
		expect(ok.status).toBe(201)
		const bad = await request(app).post('/auth/users').set(as('trainer')).send({
			email: 'ute@example.com',
			name: 'Ute',
			role: 'teilnehmer',
			courseId: 'k1',
			modul: 'primary',
		})
		expect(bad.status).toBe(400)
		expect(bad.body.error).toMatch(/erlaubt: beta, alpha/)
	})

	it('changes the course of a user: course of the index yes, other no', async () => {
		const ok = await request(app)
			.patch(`/auth/users/${TEST_USERS.teilnehmer2.email}`)
			.set(as('trainer'))
			.send({ modul: 'alpha' })
		expect(ok.status).toBe(200)
		const bad = await request(app)
			.patch(`/auth/users/${TEST_USERS.teilnehmer2.email}`)
			.set(as('trainer'))
			.send({ modul: 'trail' })
		expect(bad.status).toBe(400)
	})

	it('a user without `modul` is in the default course; the status names root folder, default and boards', async () => {
		const status = await request(app).get('/auth/status').set(as('teilnehmer'))
		expect(status.body.rootFolder).toBe('alpha')
		expect(status.body.defaultModul).toBe('beta')
		expect(status.body.user.modul).toBe('beta')
		expect(status.body.user.boards).toBeUndefined()
		const staff = await request(app).get('/auth/status').set(as('trainer'))
		expect(staff.body.user.boards).toEqual([
			{ modul: 'beta', name: 'Beta course', manifestUrl: '/board-content/beta/manifest.json' },
			{ modul: 'alpha', name: 'Alpha course', manifestUrl: '/board-content/alpha/manifest.json' },
		])
	})

	it('a fresh installation reports no root folder course', async () => {
		courseMod.setCourses(courseMod.registryFromIndex(FRESH))
		const status = await request(app).get('/auth/status').set(as('teilnehmer'))
		expect(status.body.rootFolder).toBeNull()
		expect(status.body.defaultModul).toBe('beta')
	})
})

describe('course boards, guide, reset, freezing', () => {
	let app: Express
	let dir: string

	async function start(leitfadenDir?: string) {
		server = await startBoardTestServer()
		const { createKursBoardRoutes } = await import('../kurs-board-routes.js')
		const { createBoardRoutes } = await import('../routes.js')
		const { LeitfadenStore } = await import('../leitfaden.js')
		const logger = captureLogger().logger
		app = express()
		app.use(express.json())
		app.use(
			createKursBoardRoutes({
				board: server.hocuspocus,
				dataDir: server.dataDir,
				logger,
				friere: async (modul) => `${modul}@000000000000`,
			}),
		)
		app.use(
			createBoardRoutes({
				board: server.hocuspocus,
				logger,
				leitfaden: new LeitfadenStore(leitfadenDir),
			}),
		)
	}

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'course-uses-'))
	})
	afterAll(() => rmSync(dir, { recursive: true, force: true }))

	const make = { datum: '2026-11-19', trainer: 'Tina', gruppe: '1' }

	it('creates a course board for a course of the index, named with the display name', async () => {
		await start()
		const res = await request(app)
			.post('/board/kurs-boards')
			.set(as('trainer'))
			.send({ ...make, modul: 'alpha' })
		expect(res.status).toBe(201)
		expect(res.body.board.name).toBe('2026-11-19 Alpha course Tina Gruppe 1')
		expect(res.body.board.id).toMatch(/^k-2026-11-19-alpha-[0-9a-f]{6}$/)
		const rooms = readdirSync(server!.dataDir).filter((n) => n.startsWith('k-'))
		expect(rooms).toHaveLength(1)
	})

	it('refuses a course that is not in the index', async () => {
		await start()
		for (const modul of ['trail', 'second', undefined]) {
			const res = await request(app)
				.post('/board/kurs-boards')
				.set(as('trainer'))
				.send({ ...make, modul })
			expect(res.status, String(modul)).toBe(400)
			expect(res.body.feld).toBe('modul')
		}
	})

	it('refuses to create boards when the index is missing or invalid, and creates nothing', async () => {
		courseMod.setCourses(courseMod.brokenRegistry('course index: file is missing'))
		await start()
		const res = await request(app)
			.post('/board/kurs-boards')
			.set(as('trainer'))
			.send({ ...make, modul: 'alpha' })
		expect(res.status).toBe(503)
		expect(readdirSync(server!.dataDir).filter((n) => n.startsWith('k-'))).toEqual([])
	})

	it('the trainer guide of a course of the index is served to staff', async () => {
		mkdirSync(join(dir, 'alpha'), { recursive: true })
		writeFileSync(
			join(dir, 'alpha', 'leitfaden.json'),
			JSON.stringify({ version: 2, modul: 'alpha', folien: [] }),
		)
		await start(dir)
		expect((await request(app).get('/board/leitfaden/alpha').set(as('trainer'))).status).toBe(200)
		expect((await request(app).get('/board/leitfaden/alpha').set(as('teilnehmer'))).status).toBe(
			403,
		)
		expect((await request(app).get('/board/leitfaden/beta').set(as('trainer'))).status).toBe(404)
	})

	it('reset without ?modul= is the default course, ?modul= of another tree is refused', async () => {
		await start()
		// a board of the default course (beta, subfolder) and of the root folder course (alpha, room folder)
		for (const sub of [['beta'], []]) {
			mkdirSync(join(server!.dataDir, 'r1', ...sub), { recursive: true })
			writeFileSync(
				join(server!.dataDir, 'r1', ...sub, 'kurs.bin'),
				Y.encodeStateAsUpdate(new Y.Doc()),
			)
		}
		const bad = await request(app).post('/board/rooms/r1/reset?modul=primary').set(as('trainer'))
		expect(bad.status).toBe(400)
		const def = await request(app).post('/board/rooms/r1/reset').set(as('trainer'))
		expect(def.status).toBe(200)
		expect(def.body).toMatchObject({ courseId: 'r1', modul: 'beta' })
		const root = await request(app).post('/board/rooms/r1/reset?modul=alpha').set(as('trainer'))
		expect(root.body).toMatchObject({ modul: 'alpha' })
		const none = await request(app).post('/board/rooms/r9/reset').set(as('trainer'))
		expect(none.status).toBe(404)
		expect(none.body.error).toBe('Raum "r9" hat keine Board-Daten')
		const noneOther = await request(app)
			.post('/board/rooms/r9/reset?modul=alpha')
			.set(as('trainer'))
		expect(noneOther.body.error).toBe('Raum "r9" hat keine Board-Daten für alpha')
	})

	it('freezing: a course of the index gets a stand named after it, any other course is refused', async () => {
		const { friereInhalteEin, STAND_MUSTER, verzeichnisQuelle } = await import('../inhalte.js')
		const quelle = join(dir, 'quelle')
		mkdirSync(join(quelle, 'alpha'), { recursive: true })
		writeFileSync(
			join(quelle, 'alpha', 'manifest.json'),
			JSON.stringify({ version: 1, modul: 'alpha', frames: [] }),
		)
		const out = join(dir, 'inhalte')
		const stand = await friereInhalteEin('alpha', { quelle: verzeichnisQuelle(quelle), dir: out })
		expect(stand).toMatch(STAND_MUSTER)
		expect(stand.startsWith('alpha@')).toBe(true)
		await expect(
			friereInhalteEin('primary', { quelle: verzeichnisQuelle(quelle), dir: out }),
		).rejects.toThrow(/Unbekanntes Modul/)
	})
})
