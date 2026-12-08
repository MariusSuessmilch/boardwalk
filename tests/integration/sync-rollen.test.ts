/**
 * Rollen-Check der Leitfaden-Routen am echten server/sync.ts (eigener Prozess, eigener
 * Port, Arbeitsordner und AUTH_DATA_DIR in Temp-Ordnern). Schließt die Altlücke aus der Spec: diese Routen waren
 * für jede angemeldete Person offen.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { writeTestContentDir } from '../course-index-fixture'
import { setupAuth, type AuthFixture } from '../../server/board/__tests__/helpers'

const ROOT = resolve(import.meta.dirname, '../..')

/** Test index and guides for the spawned server (the engine tree ships only the demo course). */
const content = writeTestContentDir(['primary'])
const PORT = 31_000 + Math.floor(Math.random() * 2000)
const BASE = `http://127.0.0.1:${PORT}`

let fx: AuthFixture
let cwd: string
let proc: ChildProcess
let output = ''

beforeAll(async () => {
	fx = await setupAuth()
	cwd = mkdtempSync(join(tmpdir(), 'sync-rollen-'))
	proc = spawn(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, 'server/sync.ts')], {
		cwd,
		env: {
			...process.env,
			// not 'production': the server reads BOARD_CONTENT_DIR only outside production (server/board/content-dir.ts)
			NODE_ENV: 'test',
			BOARD_CONTENT_DIR: content,
			SYNC_PORT: String(PORT),
			AUTH_DATA_DIR: fx.authDir,
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	proc.stdout?.on('data', (d) => (output += d))
	proc.stderr?.on('data', (d) => (output += d))
	for (let i = 0; i < 150; i++) {
		if (proc.exitCode !== null) throw new Error(`sync.ts beendet:\n${output.slice(-2000)}`)
		try {
			if ((await fetch(`${BASE}/auth/status`)).ok) return
		} catch {
			// noch nicht oben
		}
		await new Promise((r) => setTimeout(r, 100))
	}
	throw new Error(`sync.ts nicht erreichbar:\n${output.slice(-2000)}`)
}, 30_000)

afterAll(async () => {
	if (proc && proc.exitCode === null) {
		proc.kill('SIGTERM')
		for (let i = 0; i < 50 && proc.exitCode === null; i++)
			await new Promise((r) => setTimeout(r, 100))
		if (proc.exitCode === null) proc.kill('SIGKILL')
	}
	rmSync(cwd, { recursive: true, force: true })
	rmSync(content, { recursive: true, force: true })
	fx.cleanup()
})

async function call(method: 'GET' | 'POST', path: string, user?: keyof AuthFixture['tokens']) {
	const headers: Record<string, string> = user ? { Authorization: `Bearer ${fx.tokens[user]}` } : {}
	return (await fetch(`${BASE}${path}`, { method, headers })).status
}

const STAFF_ROUTES: [method: 'GET' | 'POST', path: string, trainerStatus: number][] = [
	['GET', '/board/leitfaden/primary', 200],
]

describe('Altrouten nur noch für Trainer/Freelancer', () => {
	it.each(STAFF_ROUTES)('%s %s', async (method, path, trainerStatus) => {
		expect(await call(method, path)).toBe(401)
		expect(await call(method, path, 'teilnehmer')).toBe(403)
		expect(await call(method, path, 'trainer')).toBe(trainerStatus)
		expect(await call(method, path, 'freelancer')).toBe(trainerStatus)
	})

	it('Board-Reset nur Trainer', async () => {
		expect(await call('POST', '/board/rooms/k1/reset', 'freelancer')).toBe(403)
		expect(await call('POST', '/board/rooms/k1/reset', 'trainer')).toBe(404)
		expect(await call('POST', '/board/rooms/reset-all', 'teilnehmer')).toBe(403)
		expect(await call('POST', '/board/rooms/reset-all', 'trainer')).toBe(200)
	})
})

describe('Kurs-Boards am echten Aufbau', () => {
	it('GET /board/inhalt/... nur mit gültiger Sitzung, die Kurs-Board-Routen nur für Staff', async () => {
		const stand = 'trail@abcdef012345'
		mkdirSync(join(fx.authDir, 'inhalte', stand), { recursive: true })
		writeFileSync(join(fx.authDir, 'inhalte', stand, 'manifest.json'), '{"ok":true}')
		expect((await fetch(`${BASE}/board/inhalt/${stand}/manifest.json`)).status).toBe(401)
		const res = await fetch(`${BASE}/board/inhalt/${stand}/manifest.json`, {
			headers: { Authorization: `Bearer ${fx.tokens.teilnehmer}` },
		})
		expect(res.status).toBe(200)
		expect(await res.json()).toEqual({ ok: true })
		expect(await call('GET', '/board/kurs-boards')).toBe(401)
		expect(await call('GET', '/board/kurs-boards', 'teilnehmer')).toBe(403)
		expect(await call('GET', '/board/kurs-boards', 'trainer')).toBe(200)
	})
})

// Rechte aus dem gespeicherten Nutzer (Rollen-Matrix, Teil sync.ts): Tokens, die bei Ausstellung Trainerrechte hatten.
// Der Server liest users.json bei jeder Anfrage; der Test ändert die Datei über server/auth.ts.
describe('gelöscht, herabgestuft, Sitzungen beendet', () => {
	const tokens = {} as Record<'deleted' | 'demoted' | 'ended', string>

	beforeAll(async () => {
		const auth = await import('../../server/auth.js')
		const users = {
			deleted: 'ex@example.com',
			demoted: 'herab@example.com',
			ended: 'aus@example.com',
		}
		for (const [key, email] of Object.entries(users) as [keyof typeof tokens, string][]) {
			auth.createUser(email, key, 'trainer', 'k1')
			tokens[key] = auth.createSessionToken(email, 'trainer', key)
		}
		auth.removeUser(users.deleted)
		auth.setRole(users.demoted, 'teilnehmer')
		auth.endSessions(users.ended)
	})

	async function callAs(method: 'GET' | 'POST', path: string, token: string) {
		return (
			await fetch(`${BASE}${path}`, { method, headers: { Authorization: `Bearer ${token}` } })
		).status
	}

	it.each([
		...STAFF_ROUTES.map(([method, path]) => [method, path] as const),
		['POST', '/board/rooms/k1/reset'] as const,
		['POST', '/board/rooms/reset-all'] as const,
	])('%s %s', async (method, path) => {
		expect(await callAs(method, path, tokens.deleted), 'gelöscht').toBe(401)
		expect(await callAs(method, path, tokens.demoted), 'herabgestuft').toBe(403)
		expect(await callAs(method, path, tokens.ended), 'Sitzungen beendet').toBe(401)
	})
})
