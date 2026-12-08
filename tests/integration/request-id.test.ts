import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express, { type Express } from 'express'
import request from 'supertest'
import type { Logger } from 'pino'
import {
	REQUEST_ID_HEADER,
	requestIdMiddleware,
	sanitizeRequestId,
	newRequestId,
} from '../../server/request-id.js'
import { logger } from '../../server/logger.js'

let app: Express

beforeAll(() => {
	app = express()
	app.use(express.json())
	app.use(requestIdMiddleware)

	app.get('/ping', (req, res) => {
		res.json({ requestId: req.requestId })
	})

	// Wie GET /auth/check (nginx auth_request): 204 bei gültiger Sitzung, sonst 401
	app.get('/auth/check', (req, res) => {
		res.status(req.headers.cookie ? 204 : 401).end()
	})

	app.get('/boom', (req, res) => {
		// Confirm req.log is a pino child logger bound to this request.
		req.log!.error('intentional boom')
		res.status(500).json({ requestId: req.requestId })
	})
})

describe('X-Request-ID propagation', () => {
	it('generates a UUID when no header is supplied and echoes it on the response', async () => {
		const res = await request(app).get('/ping')
		expect(res.status).toBe(200)
		const header = res.headers['x-request-id']
		expect(header).toBeDefined()
		expect(header).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
		expect(res.body.requestId).toBe(header)
	})

	it('propagates a client-supplied ID through the request and back on the response', async () => {
		const clientId = 'client-abc-123_456.XYZ'
		const res = await request(app).get('/ping').set(REQUEST_ID_HEADER, clientId)
		expect(res.status).toBe(200)
		expect(res.headers['x-request-id']).toBe(clientId)
		expect(res.body.requestId).toBe(clientId)
	})

	it('generates distinct IDs for independent requests', async () => {
		const [a, b] = await Promise.all([request(app).get('/ping'), request(app).get('/ping')])
		expect(a.body.requestId).not.toBe(b.body.requestId)
	})

	it('ignores garbage client input and falls back to a generated ID', async () => {
		// HTTP disallows CR/LF in header values; those cases are covered in the unit
		// suite for sanitizeRequestId below. Here we test inputs that actually reach
		// the server: too-short, too-long, and inputs with disallowed characters.
		const cases = ['', 'short', 'x'.repeat(200), 'has spaces', 'has,comma', 'has/slash']
		for (const bad of cases) {
			const res = await request(app).get('/ping').set(REQUEST_ID_HEADER, bad)
			expect(res.status).toBe(200)
			expect(res.body.requestId).not.toBe(bad)
			expect(res.body.requestId).toMatch(
				/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
			)
		}
	})

	it('still sets X-Request-ID on error responses so failures remain traceable', async () => {
		const res = await request(app).get('/boom').set(REQUEST_ID_HEADER, 'trace-err-flow-001')
		expect(res.status).toBe(500)
		expect(res.headers['x-request-id']).toBe('trace-err-flow-001')
		expect(res.body.requestId).toBe('trace-err-flow-001')
	})
})

describe('Request-Log ohne Zugangsdaten', () => {
	const info = vi.fn()

	beforeEach(() => {
		info.mockReset()
		const childLogger = { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
		vi.spyOn(logger, 'child').mockReturnValue(childLogger as unknown as Logger)
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	/** Schickt die Anfrage ab und liefert die Felder der Zeile „request completed“. */
	async function logZeile(anfrage: PromiseLike<unknown>): Promise<Record<string, unknown>> {
		info.mockClear()
		await anfrage
		await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(1))
		const [felder, nachricht] = info.mock.calls[0] as [Record<string, unknown>, string]
		expect(nachricht).toBe('request completed')
		return felder
	}

	it('schreibt das Einladungstoken aus der Query nicht ins Log', async () => {
		const felder = await logZeile(
			request(app).get('/auth/invite?token=geheim-einladung-4711&next=/'),
		)
		expect(felder.url).toBe('/auth/invite')
		expect(JSON.stringify(felder)).not.toContain('geheim-einladung-4711')
	})

	it('lässt auch andere Query-Strings weg', async () => {
		const felder = await logZeile(request(app).get('/board/kurs-boards?raum=k1'))
		expect(felder.url).toBe('/board/kurs-boards')
	})

	it('maskiert die E-Mail-Adresse in /auth/users/:email', async () => {
		const anfragen = [
			request(app).patch('/auth/users/anna%40example.com'),
			request(app).delete('/auth/users/anna@example.com'),
			request(app).patch('/auth/users/ANNA%40Example.com?x=1'),
		]
		for (const anfrage of anfragen) {
			const felder = await logZeile(anfrage)
			expect(felder.url).toBe('/auth/users/:email')
			expect(JSON.stringify(felder).toLowerCase()).not.toContain('example.com')
		}
	})

	it('schreibt das Token eines Gruppenlinks nicht ins Log (/auth/gruppe/:token, /g/:token)', async () => {
		const token = 'Gruppe-Geheim_0123456789abcdefABCD'
		for (const [anfrage, pfad] of [
			[request(app).get(`/auth/gruppe/${token}`), '/auth/gruppe/:token'],
			[request(app).post(`/auth/gruppe/${token}`).send({ name: 'Ada' }), '/auth/gruppe/:token'],
			[request(app).get(`/g/${token}`), '/g/:token'],
		] as const) {
			const felder = await logZeile(anfrage)
			expect(felder.url).toBe(pfad)
			expect(JSON.stringify(felder)).not.toContain(token)
		}
	})

	it('maskiert E-Mail-Adressen auch in anderen Pfaden', async () => {
		const felder = await logZeile(request(app).get('/board/x/anna%40example.com/y'))
		expect(felder.url).toBe('/board/x/:email/y')
	})

	it('erfolgreiche Sitzungsprüfungen für nginx (/auth/check, 204) schreiben keine Zeile, abgewiesene schon', async () => {
		// Ein Board-Start löst rund 170 solcher Prüfungen aus; die Zeilen würden das begrenzte Log füllen.
		info.mockClear()
		const ok = await request(app).get('/auth/check').set('Cookie', 'session=x')
		expect(ok.status).toBe(204)
		expect(ok.headers[REQUEST_ID_HEADER.toLowerCase()]).toBeTruthy()
		await request(app).get('/ping')
		await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(1))
		expect((info.mock.calls[0] as [Record<string, unknown>])[0].url).toBe('/ping')

		const felder = await logZeile(request(app).get('/auth/check'))
		expect(felder).toMatchObject({ url: '/auth/check', status: 401 })
	})

	it('lässt normale Pfade unverändert', async () => {
		for (const pfad of ['/ping', '/auth/users', '/auth/status', '/board/assets/k1/abc123.webp']) {
			const felder = await logZeile(request(app).get(pfad))
			expect(felder.url).toBe(pfad)
		}
	})
})

describe('sanitizeRequestId', () => {
	it('accepts sane caller-supplied IDs', () => {
		expect(sanitizeRequestId('abc12345')).toBe('abc12345')
		expect(sanitizeRequestId('trace_id-v2.0~final')).toBe('trace_id-v2.0~final')
		const uuid = newRequestId()
		expect(sanitizeRequestId(uuid)).toBe(uuid)
	})

	it('rejects too-short, too-long, and special-char IDs', () => {
		expect(sanitizeRequestId(undefined)).toBeNull()
		expect(sanitizeRequestId(null)).toBeNull()
		expect(sanitizeRequestId('')).toBeNull()
		expect(sanitizeRequestId('short')).toBeNull()
		expect(sanitizeRequestId('x'.repeat(200))).toBeNull()
		expect(sanitizeRequestId('has spaces')).toBeNull()
		expect(sanitizeRequestId('has\nnewline')).toBeNull()
		expect(sanitizeRequestId(123 as unknown as string)).toBeNull()
	})
})
