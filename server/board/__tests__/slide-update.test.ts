/** Current slides for an existing course board (slide-update.ts, POST /board/kurs-boards/:id/slides). */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Express } from 'express'
import request from 'supertest'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
	captureLogger,
	setupAuth,
	startBoardTestServer,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'
import type { SlideBox } from '../slide-update.js'

const box = (id: string, x: number, y = 0): SlideBox => ({ id, x, y, w: 1000, h: 600 })
const before = [box('a', 0), box('b', 1200), box('c', 2400)]
/** `new` in front of `b`, `c` is gone */
const after = [box('a', 0), box('new', 1200), box('b', 2400)]

function addShape(doc: Y.Doc, id: string, x: number, y: number, parentId: string | null = null) {
	const shape = doc.getMap('shapes').set(id, new Y.Map()) as Y.Map<unknown>
	shape.set('pos', { parentId, x, y })
	const props = shape.set('props', new Y.Map<unknown>()) as Y.Map<unknown>
	props.set('w', 100)
	props.set('h', 100)
}
const position = (doc: Y.Doc, id: string) => {
	const { x, y } = (doc.getMap('shapes').get(id) as Y.Map<unknown>).get('pos') as {
		x: number
		y: number
	}
	return [x, y]
}

describe('moveShapes', () => {
	it('keeps every shape at its slide, puts those of a removed slide below the board', async () => {
		const { moveShapes } = await import('../slide-update.js')
		const doc = new Y.Doc()
		addShape(doc, 'on-a', 100, 100)
		addShape(doc, 'on-b', 1300, 100)
		addShape(doc, 'under-b', 1300, 900)
		addShape(doc, 'inside', 10, 10, 'on-b')
		addShape(doc, 'on-c', 2500, 50)
		expect(moveShapes(doc, before, after)).toBe(3)
		expect(position(doc, 'on-a')).toEqual([100, 100])
		expect(position(doc, 'on-b')).toEqual([2500, 100])
		expect(position(doc, 'under-b')).toEqual([2500, 900])
		expect(position(doc, 'inside')).toEqual([10, 10])
		expect(position(doc, 'on-c')).toEqual([100, 600 + 600 + 50])
	})
})

describe('POST /board/kurs-boards/:id/slides', () => {
	let fx: AuthFixture
	let server: BoardTestServer
	let app: Express
	let slides: string
	let dir: string
	const OLD = 'trail@aaaaaaaaaaaa'
	const NEW = 'trail@bbbbbbbbbbbb'
	const providers: { destroy(): void }[] = []

	beforeAll(async () => {
		fx = await setupAuth()
	})
	afterAll(() => fx.cleanup())
	beforeEach(async () => {
		server = await startBoardTestServer()
		slides = OLD
		dir = join(server.dataDir, '..', `slides-${process.pid}-${Date.now()}`)
		for (const [stand, frames] of [
			[OLD, before],
			[NEW, after],
		] as const) {
			mkdirSync(join(dir, stand), { recursive: true })
			writeFileSync(join(dir, stand, 'manifest.json'), JSON.stringify({ frames }))
		}
		const { createKursBoardRoutes } = await import('../kurs-board-routes.js')
		app = express()
		app.use(express.json())
		app.use(
			createKursBoardRoutes({
				board: server.hocuspocus,
				dataDir: server.dataDir,
				logger: captureLogger().logger,
				friere: async () => slides,
				inhalteDir: dir,
				alterStandMs: 50,
			}),
		)
	})
	afterEach(async () => {
		for (const p of providers.splice(0)) p.destroy()
		await server.close()
	})

	const as = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })
	const create = async (key: keyof AuthFixture['tokens'] = 'trainer') =>
		(
			await request(app)
				.post('/board/kurs-boards')
				.set(as(key))
				.send({ modul: 'trail', datum: '2026-12-22', trainer: 'Mara', gruppe: '3' })
		).body.board as { id: string; link: { token: string } }
	const update = (id: string, key: keyof AuthFixture['tokens'] = 'trainer') =>
		request(app).post(`/board/kurs-boards/${id}/slides`).set(as(key))

	/** Opens a document of the board as the trainer; collects the messages about slides. */
	async function open(name: string) {
		const socket = new HocuspocusProviderWebsocket({
			url: server.url,
			WebSocketPolyfill: WebSocket,
		})
		const seen: string[] = []
		const provider = new HocuspocusProvider({
			websocketProvider: socket,
			name,
			document: new Y.Doc(),
			token: fx.tokens.trainer,
			onStateless: ({ payload }) => {
				const msg = JSON.parse(payload) as { type: string; stand: string }
				if (msg.type === 'slides') seen.push(msg.stand)
			},
		})
		provider.attach()
		providers.push(provider, socket)
		await waitFor(() => provider.isSynced)
		return { doc: provider.document, seen }
	}

	it('keeps link and notes, moves the notes with their slide and tells open boards', async () => {
		const board = await create()
		const work = await open(`${board.id}/trail/arbeit@0`)
		const course = await open(`${board.id}/trail/kurs`)
		await waitFor(() => course.seen.length === 1)
		work.doc.transact(() => addShape(work.doc, 'n', 1300, 100))
		await waitFor(() =>
			Boolean(
				server.hocuspocus.documents.get(`${board.id}/trail/arbeit@0`)?.getMap('shapes').has('n'),
			),
		)

		slides = NEW
		// twice at the same time (two trainers, or a double click): the notes move once
		const [first, second] = await Promise.all([update(board.id), update(board.id)])
		expect([first.status, second.status]).toEqual([200, 200])
		expect(first.body.board).toMatchObject({ id: board.id, stand: NEW, link: board.link })
		await waitFor(() => position(work.doc, 'n')[0] !== 1300)
		expect(position(work.doc, 'n')).toEqual([2500, 100])
		await waitFor(() => course.seen.length === 2)
		expect(course.seen).toEqual([OLD, NEW])
		await waitFor(() => !existsSync(join(dir, OLD)))
		expect(existsSync(join(dir, NEW))).toBe(true)
	})

	it('changes nothing when the board already shows the current slides', async () => {
		const board = await create()
		const res = await update(board.id)
		expect(res.body).toMatchObject({ updated: false, board: { stand: OLD } })
	})

	it('needs the right to the board', async () => {
		const board = await create()
		expect((await update(board.id, 'teilnehmer')).status).toBe(403)
		expect((await update(board.id, 'freelancer')).status).toBe(403)
		expect((await update('k-2026-01-01-trail-ffffff')).status).toBe(404)
		const own = await create('freelancer')
		expect((await update(own.id, 'freelancer')).status).toBe(200)
	})
})
