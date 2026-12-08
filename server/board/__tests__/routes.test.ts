/**
 * HTTP-Endpunkte des Boards (routes.ts): Rollen, Antwortformat, Reset über die Route, Trainer-Leitfaden.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished } from 'vitest'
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
let server: BoardTestServer
let app: Express

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	await server?.close()
})

/** `leitfadenDir`: Ordner mit <modul>/leitfaden.json; ohne Angabe server/board-content/ (im Engine-Baum liegt dort kein Leitfaden). */
async function start(leitfadenDir?: string) {
	server = await startBoardTestServer()
	const express = (await import('express')).default
	const { createBoardRoutes } = await import('../routes.js')
	const { LeitfadenStore } = await import('../leitfaden.js')
	app = express()
	app.use(express.json())
	app.use(
		createBoardRoutes({
			board: server.hocuspocus,
			logger: captureLogger().logger,
			leitfaden: new LeitfadenStore(leitfadenDir),
		}),
	)
}

const as = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })

function writeKurs(courseId: string) {
	mkdirSync(join(server.dataDir, courseId), { recursive: true })
	writeFileSync(join(server.dataDir, courseId, 'kurs.bin'), Y.encodeStateAsUpdate(new Y.Doc()))
}

describe('GET /board/time', () => {
	it('eingehängt und ohne Anmeldung erreichbar (Serverzeit für den Timer, time.ts)', async () => {
		await start()
		const res = await request(app).get('/board/time')
		expect(res.status).toBe(200)
		expect(typeof res.body.now).toBe('number')
	})
})

describe('GET /board/leitfaden/:modul', () => {
	it('nur Trainer/Freelancer: ohne Anmeldung 401, Teilnehmer 403, Staff bekommt die Datei; sonst 404', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'leitfaden-'))
		try {
			const datei = {
				version: 1,
				modul: 'primary',
				folien: [{ frameId: 'frame:1', titel: 'Check-In', html: '<p>Hallo</p>' }],
			}
			mkdirSync(join(dir, 'primary'))
			writeFileSync(join(dir, 'primary', 'leitfaden.json'), JSON.stringify(datei))
			await start(dir)
			const pfad = '/board/leitfaden/primary'
			expect((await request(app).get(pfad)).status).toBe(401)
			expect((await request(app).get(pfad).set(as('teilnehmer'))).status).toBe(403)
			expect((await request(app).get(pfad).set(as('fremd'))).status).toBe(403)
			for (const rolle of ['trainer', 'freelancer'] as const) {
				const res = await request(app).get(pfad).set(as(rolle))
				expect(res.status).toBe(200)
				expect(res.headers['content-type']).toMatch(/^application\/json/)
				expect(res.headers['cache-control']).toBe('private, no-cache')
				expect(res.body).toEqual(datei)
			}
			expect((await request(app).get('/board/leitfaden/tool').set(as('trainer'))).status).toBe(404)
			expect(
				(await request(app).get('/board/leitfaden/..%2F..%2Fdata').set(as('trainer'))).status,
			).toBe(404)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})

	it('intro hat keinen Leitfaden (Modus „keiner“): bekanntes Modul, aber 404 für Staff', async () => {
		await start()
		for (const rolle of ['trainer', 'freelancer'] as const) {
			expect((await request(app).get('/board/leitfaden/intro').set(as(rolle))).status).toBe(404)
		}
	})

	it('Kurs mit öffentlichem Leitfaden (demo): keine Datei unter server/, die Route antwortet wie ohne Leitfaden', async () => {
		await start()
		for (const rolle of ['trainer', 'freelancer'] as const) {
			expect((await request(app).get('/board/leitfaden/demo').set(as(rolle))).status).toBe(404)
		}
		expect((await request(app).get('/board/leitfaden/demo').set(as('teilnehmer'))).status).toBe(403)
	})
})

describe('POST /board/rooms/:courseId/reset', () => {
	it('nur Trainer; 404 ohne Daten, 400 bei ungültiger courseId, sonst neue Generation', async () => {
		await start()
		expect((await request(app).post('/board/rooms/k1/reset')).status).toBe(401)
		expect((await request(app).post('/board/rooms/k1/reset').set(as('teilnehmer'))).status).toBe(
			403,
		)
		expect((await request(app).post('/board/rooms/k1/reset').set(as('freelancer'))).status).toBe(
			403,
		)
		expect((await request(app).post('/board/rooms/k1/reset').set(as('trainer'))).status).toBe(404)
		expect((await request(app).post('/board/rooms/a.b/reset').set(as('trainer'))).status).toBe(400)

		writeKurs('k1')
		const res = await request(app).post('/board/rooms/k1/reset').set(as('trainer'))
		expect(res.status).toBe(200)
		expect(res.body).toEqual({
			success: true,
			courseId: 'k1',
			modul: 'primary',
			previousGeneration: 0,
			generation: 1,
			archiveFile: null,
			closedConnections: 0,
			removedAssets: 0,
		})
	})

	it('?modul= setzt das Board dieses Moduls zurück; ungültiges Modul 400', async () => {
		await start()
		const AAE = 'second'
		writeKurs('k1')
		const reset = (query: string) =>
			request(app).post(`/board/rooms/k1/reset${query}`).set(as('trainer'))
		expect((await reset(`?modul=${AAE}`)).status).toBe(404)
		expect((await reset('?modul=gibt-es-nicht')).status).toBe(400)
		expect((await reset('?modul=assets')).status).toBe(400)
		expect((await reset('?modul=a&modul=b')).status).toBe(400)

		mkdirSync(join(server.dataDir, 'k1', AAE), { recursive: true })
		writeFileSync(join(server.dataDir, 'k1', AAE, 'kurs.bin'), Y.encodeStateAsUpdate(new Y.Doc()))
		const res = await reset(`?modul=${AAE}`)
		expect(res.status).toBe(200)
		expect(res.body).toMatchObject({ courseId: 'k1', modul: AAE, generation: 1 })
		expect(await server.hocuspocus.generations.current('k1')).toBe(0)
		// ohne Angabe Primary
		expect((await reset('')).body).toMatchObject({ modul: 'primary', generation: 1 })
	})
})

describe('Rolle und Existenz aus users.json, nicht aus dem Token', () => {
	function editUsers(edit: (users: Record<string, { role: string }>) => void): () => void {
		const file = join(fx.authDir, 'users.json')
		const original = readFileSync(file, 'utf-8')
		const store = JSON.parse(original)
		edit(store.users)
		writeFileSync(file, JSON.stringify(store), 'utf-8')
		return () => writeFileSync(file, original, 'utf-8')
	}

	it('herabgestufter Trainer (Token sagt noch trainer) → 403, gelöschter Nutzer → 401', async () => {
		const guides = mkdtempSync(join(tmpdir(), 'leitfaden-'))
		mkdirSync(join(guides, 'primary'))
		writeFileSync(
			join(guides, 'primary', 'leitfaden.json'),
			JSON.stringify({ version: 1, modul: 'primary', folien: [] }),
		)
		onTestFinished(() => rmSync(guides, { recursive: true, force: true }))
		await start(guides)
		writeKurs('k1')
		let restore = editUsers((users) => {
			users[TEST_USERS.trainer.email].role = 'teilnehmer'
			users[TEST_USERS.freelancer.email].role = 'teilnehmer'
		})
		try {
			expect((await request(app).post('/board/rooms/k1/reset').set(as('trainer'))).status).toBe(403)
			expect((await request(app).post('/board/rooms/reset-all').set(as('trainer'))).status).toBe(
				403,
			)
			expect(
				(await request(app).get('/board/leitfaden/primary').set(as('freelancer'))).status,
			).toBe(403)
			expect((await request(app).get('/board/leitfaden/primary').set(as('trainer'))).status).toBe(
				403,
			)
		} finally {
			restore()
		}
		restore = editUsers((users) => {
			delete users[TEST_USERS.trainer.email]
		})
		try {
			expect((await request(app).post('/board/rooms/k1/reset').set(as('trainer'))).status).toBe(401)
			expect((await request(app).get('/board/leitfaden/primary').set(as('trainer'))).status).toBe(
				401,
			)
		} finally {
			restore()
		}
		// hochgestufter Teilnehmer darf sofort, ohne neues Token
		restore = editUsers((users) => {
			users[TEST_USERS.teilnehmer.email].role = 'trainer'
		})
		try {
			expect((await request(app).post('/board/rooms/k1/reset').set(as('teilnehmer'))).status).toBe(
				200,
			)
			expect(
				(await request(app).get('/board/leitfaden/primary').set(as('teilnehmer'))).status,
			).toBe(200)
		} finally {
			restore()
		}
	})
})

describe('POST /board/rooms/reset-all', () => {
	it('nur Trainer; setzt alle Boards mit Dokumenten zurück (jeder Raum, jedes Modul)', async () => {
		await start()
		expect((await request(app).post('/board/rooms/reset-all').set(as('freelancer'))).status).toBe(
			403,
		)
		writeKurs('k1')
		writeKurs('k2')
		writeKurs('k2/second')
		const res = await request(app).post('/board/rooms/reset-all').set(as('trainer'))
		expect(res.status).toBe(200)
		expect(res.body.success).toBe(true)
		expect(res.body.errors).toEqual([])
		expect(
			res.body.results.map((r: { courseId: string; modul: string }) => `${r.courseId}:${r.modul}`),
		).toEqual(['k1:primary', 'k2:primary', 'k2:second'])
	})
})

describe('Vorlage und Kurs-Boards werden nie zurückgesetzt', () => {
	const K = 'k-2026-11-19-trail-a8a8a8'

	it('Reset-Knopf: 409 für vorlage (jedes Modul, jede Schreibweise) und Kurs-Boards; die Daten bleiben', async () => {
		await start()
		writeKurs('vorlage')
		writeKurs('vorlage/trail')
		writeKurs(`${K}/trail`)
		for (const pfad of [
			'/board/rooms/vorlage/reset',
			'/board/rooms/vorlage/reset?modul=trail',
			'/board/rooms/Vorlage/reset',
			`/board/rooms/${K}/reset?modul=trail`,
			`/board/rooms/${K}/reset`,
			'/board/rooms/k-gibt-es-nicht/reset',
		]) {
			const res = await request(app).post(pfad).set(as('trainer'))
			expect(res.status, pfad).toBe(409)
			expect(res.body.error, pfad).toMatch(/Vorlage und Kurs-Boards/)
		}
		expect(await server.hocuspocus.generations.current('vorlage')).toBe(0)
		expect(await server.hocuspocus.generations.current('vorlage', 'trail')).toBe(0)
		expect(await server.hocuspocus.generations.current(K, 'trail')).toBe(0)
		// Rollen zuerst: Freelancer und Teilnehmer weiter 403
		expect(
			(await request(app).post('/board/rooms/vorlage/reset').set(as('freelancer'))).status,
		).toBe(403)
	})

	it('reset-all (wie der Cron) lässt Vorlage und Kurs-Boards aus', async () => {
		await start()
		writeKurs('k1')
		writeKurs('vorlage')
		writeKurs('vorlage/trail')
		writeKurs(`${K}/trail`)
		const res = await request(app).post('/board/rooms/reset-all').set(as('trainer'))
		expect(res.status).toBe(200)
		expect(res.body.results.map((r: { courseId: string }) => r.courseId)).toEqual(['k1'])
		const direkt = await server.hocuspocus.generations.resetAll()
		expect(direkt.results.map((r) => `${r.courseId}:${r.modul}`)).toEqual(['k1:primary'])
		expect(await server.hocuspocus.generations.current(K, 'trail')).toBe(0)
		expect(await server.hocuspocus.generations.current('vorlage', 'trail')).toBe(0)
	})
})
