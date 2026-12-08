/**
 * CLI-Befehle zur Nutzerverwaltung (server/cli.ts) als eigener Prozess, mit AUTH_DATA_DIR in einem Temp-Ordner.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SECRET = 'k'.repeat(64)

let TMP: string
let auth: typeof import('../../server/auth.js')

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'cli-auth-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = SECRET
	auth = await import('../../server/auth.js')
})

afterAll(() => {
	rmSync(TMP, { recursive: true, force: true })
})

beforeEach(() => {
	rmSync(join(TMP, 'users.json'), { force: true })
	auth.createUser('anna@example.com', 'Anna', 'teilnehmer', 'k1')
})

function cli(...args: string[]) {
	const res = spawnSync(
		join(ROOT, 'node_modules/.bin/tsx'),
		[join(ROOT, 'server/cli.ts'), ...args],
		{
			env: {
				...process.env,
				AUTH_DATA_DIR: TMP,
				AUTH_SECRET: SECRET,
				BASE_URL: 'http://board.test',
			},
			encoding: 'utf-8',
		},
	)
	return { status: res.status, out: `${res.stdout}${res.stderr}` }
}

function stored(email: string) {
	return JSON.parse(readFileSync(join(TMP, 'users.json'), 'utf-8')).users[email]
}

describe('end-sessions', () => {
	it('zählt die sessionVersion hoch; alte Tokens gelten nicht mehr', () => {
		const token = auth.createSessionToken('anna@example.com', 'teilnehmer', 'Anna')
		expect(auth.kontoAusToken(token)?.email).toBe('anna@example.com')

		const res = cli('end-sessions', '--email', 'anna@example.com')
		expect(res.status, res.out).toBe(0)
		expect(stored('anna@example.com').sessionVersion).toBe(1)
		expect(auth.kontoAusToken(token)).toBeNull()
	})

	it('unbekannte E-Mail oder fehlendes --email: Exit 1', () => {
		expect(cli('end-sessions', '--email', 'nie@example.com').status).toBe(1)
		expect(cli('end-sessions').status).toBe(1)
	})
})

describe('reissue-invite', () => {
	it('neuer Link, alter sofort ungültig, Sitzungen beendet', () => {
		const alt = stored('anna@example.com').inviteToken
		const session = auth.createSessionToken('anna@example.com', 'teilnehmer', 'Anna')

		const res = cli('reissue-invite', '--email', 'anna@example.com')
		expect(res.status, res.out).toBe(0)
		const neu = stored('anna@example.com').inviteToken
		expect(neu).not.toBe(alt)
		expect(res.out).toContain(`http://board.test/auth/invite?token=${neu}`)
		expect(res.out).toContain('Gültig bis')
		expect(stored('anna@example.com').sessionVersion).toBe(1)
		expect(auth.validateInviteToken(alt)).toEqual({ error: 'invalid' })
		expect(auth.kontoAusToken(session)).toBeNull()
	})

	it('unbekannte E-Mail oder fehlendes --email: Exit 1', () => {
		expect(cli('reissue-invite', '--email', 'nie@example.com').status).toBe(1)
		expect(cli('reissue-invite').status).toBe(1)
	})
})

describe('add-user', () => {
	it('nennt das Ablaufdatum; bestehender Nutzer bricht ab statt einen neuen Link zu liefern', () => {
		const res = cli(
			'add-user',
			'--email',
			'ben@example.com',
			'--name',
			'Ben',
			'--role',
			'teilnehmer',
		)
		expect(res.status, res.out).toBe(0)
		expect(res.out).toContain('Gültig bis')

		const doppelt = cli(
			'add-user',
			'--email',
			'anna@example.com',
			'--name',
			'Anna',
			'--role',
			'teilnehmer',
		)
		expect(doppelt.status).toBe(1)
		expect(doppelt.out).toContain('existiert bereits')
	})
})
