/**
 * Safety of everything that iterates courses (snapshots, listing, backups, the scan for asset references and the
 * hourly cleanup). A course missing from an iteration means its documents stop counting as references and the cleanup
 * deletes the uploaded files of those boards 24 hours later. The fixture index has the courses `alpha` (root folder,
 * default) and `beta`; `gamma` exists only as a folder on disk.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Y from 'yjs'
import { createBoardPersistence } from '../persistence.js'
import {
	captureLogger,
	setupAuth,
	startBoardTestServer,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'

let fx: AuthFixture
let courseMod: typeof import('../courses.js')
let server: BoardTestServer

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const hex = (c: string) => c.repeat(64)
const now = new Date()

const ALPHA_BETA = {
	version: 1,
	courses: [
		{ id: 'alpha', name: 'Alpha', order: 1, guide: 'staff', rootFolder: true, default: true },
		{ id: 'beta', name: 'Beta', order: 2, guide: 'none' },
	],
}

beforeAll(async () => {
	fx = await setupAuth()
	courseMod = await import('../courses.js')
})
afterAll(() => fx.cleanup())
beforeEach(() => courseMod.setCourses(courseMod.registryFromIndex(ALPHA_BETA)))
afterEach(async () => {
	await server?.close()
	courseMod.setCourses(null)
})

function file(...parts: string[]) {
	return join(server.dataDir, ...parts)
}

function writeAged(path: string, ageMs: number) {
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, 'x')
	const t = new Date(now.getTime() - ageMs)
	utimesSync(path, t, t)
}

function writeDoc(path: string, fill: (doc: Y.Doc) => void) {
	const doc = new Y.Doc()
	fill(doc)
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, Y.encodeStateAsUpdate(doc))
}

/** A work document that points to one asset of the room. */
function boardWithAsset(room: string, folder: string[], assetChar: string) {
	writeDoc(file(room, ...folder, 'arbeit.bin'), (d) =>
		d.getMap('shapes').set('shape:img', { src: `/board/assets/${room}/${hex(assetChar)}.png` }),
	)
}

const persistence = () =>
	createBoardPersistence({ dataDir: server.dataDir, logger: captureLogger().logger })

const errors = () => server.lines.filter((l) => l.level >= 50)

describe('cleanup over the courses of the index', () => {
	it('keeps the files of every known course in a room, deletes only what nobody references', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r2', [], 'a') // alpha: root folder
		boardWithAsset('r2', ['beta'], 'b') // beta: subfolder
		for (const c of ['a', 'b', 'c']) writeAged(file('r2', 'assets', `${hex(c)}.png`), 30 * DAY)

		const refs = await server.hocuspocus.generations.referencedAssets('r2')
		expect([...refs].sort()).toEqual([`${hex('a')}.png`, `${hex('b')}.png`])

		await server.hocuspocus.cleanup.run(now)
		expect(readdirSync(file('r2', 'assets')).sort()).toEqual([`${hex('a')}.png`, `${hex('b')}.png`])
		expect(errors()).toEqual([])
	})

	it('prunes old backups of every known course, root folder and subfolder', async () => {
		server = await startBoardTestServer()
		const old = `arbeit-${new Date(now.getTime() - 91 * DAY).toISOString().replace(/[:.]/g, '-')}.bin`
		writeAged(file('r2', 'backups', old), 0)
		writeAged(file('r2', 'beta', 'backups', old), 0)
		const result = await server.hocuspocus.cleanup.run(now)
		expect(result.removedBackups).toBe(2)
	})

	it('skips the whole room when it has a board folder of a course that is not in the index', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		boardWithAsset('r1', ['beta'], 'b')
		boardWithAsset('r1', ['gamma'], 'c') // not in the index
		for (const c of ['a', 'b', 'c', 'd']) writeAged(file('r1', 'assets', `${hex(c)}.png`), 30 * DAY)
		writeAged(file('r1', 'assets', '.upload-1.tmp'), 30 * DAY)
		const old = `arbeit-${new Date(now.getTime() - 91 * DAY).toISOString().replace(/[:.]/g, '-')}.bin`
		writeAged(file('r1', 'gamma', 'backups', old), 0)
		// a second, clean room in the same run still gets cleaned
		writeAged(file('r2', 'assets', `${hex('d')}.png`), 30 * DAY)

		const result = await server.hocuspocus.cleanup.run(now)

		expect(readdirSync(file('r1', 'assets')).sort()).toEqual(
			['a', 'b', 'c', 'd']
				.map((c) => `${hex(c)}.png`)
				.concat('.upload-1.tmp')
				.sort(),
		)
		expect(existsSync(file('r1', 'gamma', 'backups', old))).toBe(true)
		expect(existsSync(file('r2', 'assets', `${hex('d')}.png`))).toBe(false)
		expect(result.removedAssets).toBe(1)
		const logged = errors().filter((l) => l.courseId === 'r1')
		expect(logged).toHaveLength(1)
		expect(logged[0]).toMatchObject({ courseId: 'r1', folders: ['gamma'] })
	})

	it('logs one error per run, again on the next run', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r1', ['gamma'], 'c')
		await server.hocuspocus.cleanup.run(now)
		await server.hocuspocus.cleanup.run(now)
		expect(errors().filter((l) => l.courseId === 'r1')).toHaveLength(2)
	})

	it('treats documents in the room folder as unknown when no course has the root folder flag', async () => {
		courseMod.setCourses(
			courseMod.registryFromIndex({
				version: 1,
				courses: [{ id: 'beta', name: 'Beta', order: 1, guide: 'none' }],
			}),
		)
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		writeAged(file('r1', 'assets', `${hex('a')}.png`), 30 * DAY)
		writeAged(file('r1', 'assets', `${hex('b')}.png`), 30 * DAY)
		await server.hocuspocus.cleanup.run(now)
		expect(readdirSync(file('r1', 'assets'))).toHaveLength(2)
		expect(errors().filter((l) => l.courseId === 'r1')).toHaveLength(1)
	})

	it('treats a folder named like the root folder course as unknown (its boards would not be read)', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r1', ['alpha'], 'c')
		writeAged(file('r1', 'assets', `${hex('c')}.png`), 30 * DAY)
		await server.hocuspocus.cleanup.run(now)
		expect(readdirSync(file('r1', 'assets'))).toHaveLength(1)
		expect(errors().filter((l) => l.courseId === 'r1')).toHaveLength(1)
	})

	it('ignores the reserved subfolders and files of a room', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		for (const dir of ['assets', 'backups', 'quarantine', 'snapshots']) {
			mkdirSync(file('r1', dir), { recursive: true })
		}
		writeAged(file('r1', 'assets', `${hex('b')}.png`), 30 * DAY)
		await server.hocuspocus.cleanup.run(now)
		expect(errors()).toEqual([])
		expect(readdirSync(file('r1', 'assets'))).toEqual([])
	})

	it('with a missing or invalid index every run skips every room and logs one error', async () => {
		courseMod.setCourses(courseMod.brokenRegistry('course index: file is missing'))
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		boardWithAsset('r2', ['beta'], 'b')
		for (const room of ['r1', 'r2']) {
			writeAged(file(room, 'assets', `${hex('z')}.png`), 30 * DAY)
			writeAged(file(room, 'assets', '.upload-1.tmp'), 30 * DAY)
		}
		const result = await server.hocuspocus.cleanup.run(now)
		expect(result).toEqual({ removedAssets: 0, removedUploads: 0, removedBackups: 0 })
		for (const room of ['r1', 'r2']) expect(readdirSync(file(room, 'assets'))).toHaveLength(2)
		expect(errors()).toHaveLength(1)
		await server.hocuspocus.cleanup.run(now)
		expect(errors()).toHaveLength(2)
	})
})

describe('guards that only a broken index triggers', () => {
	// A room with nothing but assets has no board folder at all, so every folder in it "looks known" even without an
	// index. Only the broken-index guards stand between its files and the cleanup.
	it('the reference scan refuses when the index is broken, even for a room with no board folders', async () => {
		courseMod.setCourses(courseMod.brokenRegistry('course index: file is missing'))
		server = await startBoardTestServer()
		writeAged(file('r1', 'assets', `${hex('a')}.png`), 30 * DAY)
		await expect(server.hocuspocus.generations.referencedAssets('r1')).rejects.toThrow(/Kursindex/)
	})

	it('the cleanup deletes nothing when the index is broken, even in a room with no board folders', async () => {
		courseMod.setCourses(courseMod.brokenRegistry('course index: file is missing'))
		server = await startBoardTestServer()
		writeAged(file('r1', 'assets', '.upload-1.tmp'), 30 * DAY) // would be removed as a stale upload
		const result = await server.hocuspocus.cleanup.run(now)
		expect(result).toEqual({ removedAssets: 0, removedUploads: 0, removedBackups: 0 })
		expect(existsSync(file('r1', 'assets', '.upload-1.tmp'))).toBe(true)
	})
})

describe('reference scan and reset', () => {
	it('refuses to compute references for a room with an unknown board folder, so a reset keeps its assets', async () => {
		server = await startBoardTestServer()
		writeDoc(file('r1', 'kurs.bin'), () => {})
		boardWithAsset('r1', [], 'a')
		boardWithAsset('r1', ['gamma'], 'c')
		writeAged(file('r1', 'assets', `${hex('c')}.png`), 30 * DAY)
		await expect(server.hocuspocus.generations.referencedAssets('r1')).rejects.toThrow(/gamma/)

		const result = await server.hocuspocus.generations.reset('r1', 'alpha')
		expect(result?.removedAssets).toBe(0)
		expect(existsSync(file('r1', 'assets', `${hex('c')}.png`))).toBe(true)
	})

	it('resetAll leaves boards of unknown courses alone', async () => {
		server = await startBoardTestServer()
		writeDoc(file('r1', 'kurs.bin'), () => {})
		boardWithAsset('r1', [], 'a')
		writeDoc(file('r1', 'gamma', 'kurs.bin'), () => {})
		boardWithAsset('r1', ['gamma'], 'c')
		const out = await server.hocuspocus.generations.resetAll()
		expect(out.results.map((r) => r.modul)).toEqual(['alpha'])
		expect(existsSync(file('r1', 'gamma', 'arbeit.bin'))).toBe(true)
	})
})

describe('listing and snapshots', () => {
	it('lists the boards of every course in the index and every course folder on disk', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		boardWithAsset('r1', ['beta'], 'b')
		boardWithAsset('r1', ['gamma'], 'c')
		const boards = await persistence().listBoards()
		expect(boards).toEqual([
			{ courseId: 'r1', modul: 'alpha' },
			{ courseId: 'r1', modul: 'beta' },
			{ courseId: 'r1', modul: 'gamma' },
		])
	})

	it('snapshots the root folder board, a known and an unknown course folder', async () => {
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		boardWithAsset('r1', ['beta'], 'b')
		boardWithAsset('r1', ['gamma'], 'c')
		const { created } = await persistence().snapshot(now)
		expect(created).toHaveLength(3)
		for (const dir of [[], ['beta'], ['gamma']]) {
			expect(readdirSync(file('r1', ...dir, 'snapshots'))).toHaveLength(1)
		}
	})

	it('snapshots root folder documents even when the index is broken', async () => {
		courseMod.setCourses(courseMod.brokenRegistry('course index: file is missing'))
		server = await startBoardTestServer()
		boardWithAsset('r1', [], 'a')
		boardWithAsset('r1', ['beta'], 'b')
		const { created } = await persistence().snapshot(now)
		expect(created).toHaveLength(2)
	})
})
