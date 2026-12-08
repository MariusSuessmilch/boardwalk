/**
 * Härtung der Datei-Uploads nach dem Review: Abbruch vor dem Lesen, atomares Raum-Kontingent, Limit je Raum,
 * Sicherheitskopfzeilen auf Fehlerantworten, Fehler von send.
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	captureLogger,
	gastToken,
	kursBoardAnlegen,
	setupAuth,
	tempDataDir,
	type AuthFixture,
} from './helpers.js'

let fx: AuthFixture
const dirs: string[] = []
const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('rest')])
const png = (n: number | string) => Buffer.concat([PNG, Buffer.from(`bild-${n}`)])
const auth = (key: keyof AuthFixture['tokens']) => ({ Authorization: `Bearer ${fx.tokens[key]}` })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function appMit(
	options: Record<string, unknown> = {},
): Promise<{ app: Express; dir: string }> {
	const express = (await import('express')).default
	const { createBoardAssetsRouter } = await import('../assets.js')
	const dir = tempDataDir()
	dirs.push(dir)
	const app = express()
	app.use(
		createBoardAssetsRouter({
			dataDir: dir,
			logger: captureLogger().logger,
			uploadLimit: { max: 10_000, windowMs: 60_000 },
			...options,
		}),
	)
	return { app, dir }
}

beforeAll(async () => {
	fx = await setupAuth()
})
afterAll(() => {
	fx.cleanup()
	for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const hochPng = (app: Express, body: Buffer, token = fx.tokens.teilnehmer) =>
	request(app)
		.post('/board/assets?endung=png')
		.set({ Authorization: `Bearer ${token}` })
		.set('Content-Type', 'application/octet-stream')
		.send(body)

describe('Abbruch vor dem Lesen des Rumpfs', () => {
	it('Verbindung direkt nach den Kopfzeilen weg: keine tmp-Datei, Handler beendet', async () => {
		const { app, dir } = await appMit()
		const server = app.listen(0, '127.0.0.1')
		await new Promise((r) => server.once('listening', r))
		const { port } = server.address() as AddressInfo
		try {
			for (let i = 0; i < 5; i++) {
				const sock = net.connect(port, '127.0.0.1')
				await new Promise((r) => sock.once('connect', r))
				sock.on('error', () => {})
				sock.write(
					`POST /board/assets?endung=txt HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${fx.tokens.teilnehmer}\r\nContent-Type: application/octet-stream\r\nContent-Length: 1000\r\n\r\n`,
				)
				sock.destroy()
			}
			await sleep(800)
			const assets = join(dir, 'k1', 'assets')
			const reste = existsSync(assets)
				? readdirSync(assets).filter((n) => n.startsWith('.upload-'))
				: []
			expect(reste).toEqual([])
		} finally {
			server.closeAllConnections()
			await new Promise((r) => server.close(r))
		}
	})
})

describe('Raum-Kontingent bei parallelen Uploads', () => {
	it('die abgelegte Summe bleibt im Kontingent, danach ist nichts mehr reserviert', async () => {
		const groesse = png('a').length
		const { app, dir } = await appMit({ roomQuotaBytes: 4 * groesse })
		const antworten = await Promise.all(
			Array.from({ length: 12 }, (_, i) => hochPng(app, png(String.fromCharCode(97 + i)))),
		)
		const ok = antworten.filter((r) => r.status === 201).length
		const voll = antworten.filter((r) => r.status === 413)
		expect(ok + voll.length).toBe(12)
		const assets = join(dir, 'k1', 'assets')
		const dateien = readdirSync(assets)
		expect(dateien.every((n) => !n.startsWith('.upload-'))).toBe(true)
		const summe = dateien.reduce((s, n) => s + statSync(join(assets, n)).size, 0)
		expect(summe).toBeLessThanOrEqual(4 * groesse)
		expect(ok).toBe(4)
		// Reservierung frei: nach dem Löschen einer Datei passt wieder ein Upload
		rmSync(join(assets, dateien[0]))
		expect((await hochPng(app, png('y'))).status).toBe(201)
		expect((await hochPng(app, png('z'))).status).toBe(413)
	})

	it('viele gleichzeitige Uploads hinterlassen keine Reservierung: danach passt wieder das ganze Kontingent', async () => {
		// Fehler vorher: Die Prüfung las die Reservierungen, wartete auf die Ordnergröße und schrieb dann ihren alten
		// Stand zurück. Gab ein anderer Upload in der Zwischenzeit seine Reservierung frei, lebte sie wieder auf.
		const groesse = png('00').length
		const n = 40
		const { app, dir } = await appMit({ roomQuotaBytes: n * groesse })
		const name = (i: number) => String(i).padStart(2, '0')
		const erste = await Promise.all(Array.from({ length: n }, (_, i) => hochPng(app, png(name(i)))))
		// gleichzeitig darf der Server vorsichtig ablehnen (doppelt gezählt), aber nie über das Kontingent gehen
		expect(erste.every((r) => r.status === 201 || r.status === 413)).toBe(true)
		const assets = join(dir, 'k1', 'assets')
		for (const datei of readdirSync(assets)) rmSync(join(assets, datei))
		// Ordner leer, nichts läuft mehr: Jetzt muss das ganze Kontingent wieder frei sein
		for (let i = 0; i < n; i++) {
			expect((await hochPng(app, png(name(i + 50)))).status, `Upload ${i + 1} von ${n}`).toBe(201)
		}
		expect((await hochPng(app, png('99'))).status).toBe(413)
	})
})

describe('Rate-Limit je Raum', () => {
	it('mehrere Gast-Identitäten im selben Raum laufen ins Raum-Limit (zu-viele)', async () => {
		const K = 'k-2026-11-19-trail-d4d4d4'
		await kursBoardAnlegen(K)
		const { app } = await appMit({ uploadLimit: { max: 1, windowMs: 60_000 } })
		const status: number[] = []
		let letzte: request.Response | undefined
		for (let i = 0; i < 12; i++) {
			letzte = await hochPng(app, png(`g${i}`), await gastToken(K))
			status.push(letzte.status)
		}
		expect(status.slice(0, 10).every((s) => s === 201)).toBe(true)
		expect(status[10]).toBe(429)
		expect(letzte?.body.grund).toBe('zu-viele')
		expect(Number(letzte?.headers['retry-after'])).toBeGreaterThanOrEqual(1)
	})

	it('abgelaufene Einträge verschwinden aus der Map', async () => {
		const { createRateLimiter } = await import('../assets.js')
		const limiter = createRateLimiter({ max: 2, windowMs: 1000 })
		limiter.take('a', 0)
		limiter.take('b', 10)
		expect(limiter.size()).toBe(2)
		limiter.take('c', 5000)
		expect(limiter.size()).toBe(1)
		limiter.raeumen(10_000)
		expect(limiter.size()).toBe(0)
	})
})

describe('GET: Sicherheitskopfzeilen auf jeder Antwort', () => {
	it('400, 401, 403 und 404 tragen nosniff und CSP', async () => {
		const { app } = await appMit()
		const up = await hochPng(app, png('kopf'))
		expect(up.status).toBe(201)
		const faelle: Array<[number, string, Record<string, string>]> = [
			[400, '/board/assets/k1/kaputt.png', auth('teilnehmer')],
			[401, up.body.url, {}],
			[403, up.body.url, auth('fremd')],
			[404, `/board/assets/k1/${'b'.repeat(64)}.png`, auth('teilnehmer')],
		]
		for (const [status, url, kopf] of faelle) {
			const res = await request(app).get(url).set(kopf)
			expect(res.status).toBe(status)
			expect(res.headers['x-content-type-options']).toBe('nosniff')
			expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
		}
	})
})

describe('GET: Fehler von send', () => {
	it('Range außerhalb ergibt 416 mit no-store, ohne Bildtyp und immutable', async () => {
		const { app } = await appMit()
		const up = await hochPng(app, png('range'))
		const res = await request(app)
			.get(up.body.url)
			.set(auth('teilnehmer'))
			.set('Range', 'bytes=9999-')
		expect(res.status).toBe(416)
		expect(res.headers['cache-control']).toBe('no-store')
		expect(res.headers['content-type']).not.toMatch(/image/)
		expect(res.headers['content-range']).toBeUndefined()
		expect(res.headers['x-content-type-options']).toBe('nosniff')
	})

	it('If-Match, das nicht passt, ergibt 412 mit no-store', async () => {
		const { app } = await appMit()
		const up = await hochPng(app, png('match'))
		const res = await request(app)
			.get(up.body.url)
			.set(auth('teilnehmer'))
			.set('If-Match', '"nope"')
		expect(res.status).toBe(412)
		expect(res.headers['cache-control']).toBe('no-store')
	})
})
