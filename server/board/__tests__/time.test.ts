/**
 * GET /board/time (time.ts): Serverzeit für den Uhrversatz der Clients (src/board/sync/server-clock.ts).
 */

import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createBoardTimeRouter } from '../time.js'

describe('GET /board/time', () => {
	it('ohne Anmeldung, nur die Serverzeit, nie zwischengespeichert', async () => {
		const app = express().use(createBoardTimeRouter(() => 1_234_567))
		const res = await request(app).get('/board/time')
		expect(res.status).toBe(200)
		expect(res.body).toEqual({ now: 1_234_567 })
		expect(res.headers['cache-control']).toBe('no-store')
	})

	it('Standard: Date.now() des Servers zum Zeitpunkt der Anfrage', async () => {
		const app = express().use(createBoardTimeRouter())
		const before = Date.now()
		const res = await request(app).get('/board/time')
		expect(res.body.now).toBeGreaterThanOrEqual(before)
		expect(res.body.now).toBeLessThanOrEqual(Date.now())
	})

	it('nur GET', async () => {
		const app = express().use(createBoardTimeRouter(() => 1))
		expect((await request(app).post('/board/time')).status).toBe(404)
	})
})
