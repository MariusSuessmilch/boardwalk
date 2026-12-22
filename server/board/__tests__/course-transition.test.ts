/**
 * Transition: data shaped like production (users without `modul`, a course board of `lab`, a room folder
 * with an `primary` board at the root and a board of another course in a subfolder) loads with the committed course
 * index and resolves to the same files as before the index existed. No fixture index here: the real one is used.
 */

import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
	kursBoardAnlegen,
	setupAuth,
	startBoardTestServer,
	TEST_USERS,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'

let fx: AuthFixture
let server: BoardTestServer | undefined

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	await server?.close()
	server = undefined
})

const hex = (c: string) => c.repeat(64)
const DAY = 24 * 60 * 60 * 1000

function writeDoc(path: string, fill: (doc: Y.Doc) => void) {
	const doc = new Y.Doc()
	fill(doc)
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, Y.encodeStateAsUpdate(doc))
}

describe('production-shaped data with the committed index', () => {
	it('users without modul are in primary, the stored course of a user stays', async () => {
		const auth = await import('../../auth.js')
		expect(auth.userModul({})).toBe('primary')
		expect(auth.userModul({ modul: 'trail' })).toBe('trail')
		const user = auth.loadUsers().users[TEST_USERS.teilnehmer.email]
		expect(user.modul).toBeUndefined()
		expect(auth.userModul(user)).toBe('primary')
		expect(auth.userModul(auth.loadUsers().users[TEST_USERS.aae.email])).toBe('second')
	})

	it('a course board of lab loads and keeps its name and stand', async () => {
		const K = 'k-2026-11-19-lab-abcdef'
		await kursBoardAnlegen(K, 'lab')
		const { kursBoards, KURS_BOARD_ID } = await import('../kurs-boards.js')
		expect(KURS_BOARD_ID.test(K)).toBe(true)
		const board = kursBoards().get(K)
		expect(board).toMatchObject({ modul: 'lab', stand: 'lab@000000000000' })
		expect(board?.name).toBe('2026-11-19 Lab Tina Gruppe 1')
		const { STAND_MUSTER } = await import('../inhalte.js')
		expect(board?.stand).toMatch(STAND_MUSTER)
	})

	it('document names, files and the boards of a room resolve as before', async () => {
		server = await startBoardTestServer()
		const rooms = await import('../rooms.js')
		const { createBoardPersistence } = await import('../persistence.js')
		const { captureLogger } = await import('./helpers.js')
		// the names that production data has
		expect(rooms.parseBoardDocName('001/kurs')).toMatchObject({ modul: 'primary' })
		expect(rooms.parseBoardDocName('001/arbeit@4')).toMatchObject({
			modul: 'primary',
			generation: 4,
		})
		expect(rooms.parseBoardDocName('001/trail/kurs')).toMatchObject({ modul: 'trail' })
		expect(rooms.parseBoardDocName('001/primary/kurs')).toBeNull()
		expect(rooms.boardDocName('001', 'kurs')).toBe('001/kurs')
		expect(rooms.boardPrefix({ courseId: '001', modul: 'primary' })).toBe('001')
		expect(rooms.boardPrefix({ courseId: '001', modul: 'lab' })).toBe('001/lab')

		// files on disk: the primary board in the room folder, trail in a subfolder
		writeDoc(join(server.dataDir, '001', 'kurs.bin'), (d) =>
			d.getMap('session').set('arbeitGeneration', 4),
		)
		writeDoc(join(server.dataDir, '001', 'arbeit@4.bin'), (d) =>
			d.getMap('shapes').set('shape:a', { src: `/board/assets/001/${hex('a')}.png` }),
		)
		writeDoc(join(server.dataDir, '001', 'trail', 'kurs.bin'), () => {})
		writeDoc(join(server.dataDir, '001', 'trail', 'arbeit.bin'), (d) =>
			d.getMap('shapes').set('shape:k', { src: `/board/assets/001/${hex('b')}.png` }),
		)
		const p = createBoardPersistence({ dataDir: server.dataDir, logger: captureLogger().logger })
		const doc = new Y.Doc()
		expect(await p.loadInto('001/arbeit@4', doc)).toBeGreaterThan(0)
		expect(await p.loadInto('001/trail/arbeit@0', new Y.Doc())).toBeGreaterThan(0)
		expect(await p.listBoards()).toEqual([
			{ courseId: '001', modul: 'primary' },
			{ courseId: '001', modul: 'trail' },
		])
		expect(await p.unknownBoardFolders('001')).toEqual([])
		expect(await server.hocuspocus.generations.current('001', 'primary')).toBe(4)
	})

	it('the hourly cleanup keeps what both boards refer to and removes only the unreferenced old file', async () => {
		server = await startBoardTestServer()
		writeDoc(join(server.dataDir, '001', 'kurs.bin'), () => {})
		writeDoc(join(server.dataDir, '001', 'arbeit.bin'), (d) =>
			d.getMap('shapes').set('shape:a', { src: `/board/assets/001/${hex('a')}.png` }),
		)
		writeDoc(join(server.dataDir, '001', 'trail', 'arbeit.bin'), (d) =>
			d.getMap('shapes').set('shape:k', { src: `/board/assets/001/${hex('b')}.png` }),
		)
		const old = new Date(Date.now() - 30 * DAY)
		for (const c of ['a', 'b', 'c']) {
			const f = join(server.dataDir, '001', 'assets', `${hex(c)}.png`)
			mkdirSync(join(f, '..'), { recursive: true })
			writeFileSync(f, 'x')
			utimesSync(f, old, old)
		}
		await server.hocuspocus.cleanup.run()
		expect(readdirSync(join(server.dataDir, '001', 'assets')).sort()).toEqual([
			`${hex('a')}.png`,
			`${hex('b')}.png`,
		])
		expect(server.lines.filter((l) => l.level >= 50)).toEqual([])
	})
})
