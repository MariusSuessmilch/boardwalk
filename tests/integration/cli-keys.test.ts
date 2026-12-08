/**
 * `npm run auth:key -- create|list|revoke` (server/cli-keys.ts) as its own process with AUTH_DATA_DIR in a temp folder.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SECRET = 'k'.repeat(64)
const KEY = /bw_[0-9a-f]{8}_[A-Za-z0-9_-]{43}/

let TMP: string
let auth: typeof import('../../server/auth.js')

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'cli-keys-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = SECRET
	auth = await import('../../server/auth.js')
})
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
beforeEach(() => {
	rmSync(join(TMP, 'users.json'), { force: true })
	rmSync(join(TMP, 'api-keys.json'), { force: true })
	auth.createUser('tina@example.com', 'Tina', 'trainer', '001')
	auth.createUser('paul@example.com', 'Paul', 'teilnehmer', '001')
})

function cli(...args: string[]) {
	const res = spawnSync(
		join(ROOT, 'node_modules/.bin/tsx'),
		[join(ROOT, 'server/cli.ts'), 'key', ...args],
		{ env: { ...process.env, AUTH_DATA_DIR: TMP, AUTH_SECRET: SECRET }, encoding: 'utf-8' },
	)
	return { status: res.status, out: `${res.stdout}${res.stderr}`, stdout: res.stdout }
}

const stored = () => JSON.parse(readFileSync(join(TMP, 'api-keys.json'), 'utf-8')).keys

describe('auth:key', () => {
	it('create prints the key once and stores only its hash', () => {
		const res = cli(
			'create',
			'--email',
			'tina@example.com',
			'--name',
			'ci',
			'--scopes',
			'read,content:write',
			'--days',
			'30',
		)
		expect(res.status, res.out).toBe(0)
		const key = KEY.exec(res.stdout)?.[0]
		expect(key).toBeTruthy()
		const entries = Object.values(stored()) as {
			scopes: string[]
			expiresAt: string
			createdAt: string
		}[]
		expect(entries).toHaveLength(1)
		expect(entries[0].scopes).toEqual(['read', 'content:write'])
		const days = (Date.parse(entries[0].expiresAt) - Date.parse(entries[0].createdAt)) / 86_400_000
		expect(days).toBeCloseTo(30, 1)
		expect(readFileSync(join(TMP, 'api-keys.json'), 'utf-8')).not.toContain(key!.slice(12))
	})

	it('create refuses a missing, unknown or non-trainer account, bad scopes and bad days', () => {
		const base = ['--name', 'x', '--scopes', 'read']
		expect(cli('create', ...base).status).toBe(1)
		expect(cli('create', '--email', 'nobody@example.com', ...base).status).toBe(1)
		expect(cli('create', '--email', 'paul@example.com', ...base).status).toBe(1)
		expect(
			cli('create', '--email', 'tina@example.com', '--name', 'x', '--scopes', 'admin').status,
		).toBe(1)
		expect(cli('create', '--email', 'tina@example.com', '--name', 'x').status).toBe(1)
		expect(cli('create', '--email', 'tina@example.com', ...base, '--days', '400').status).toBe(1)
	})

	it('list shows keys without secret, revoke removes one', () => {
		const made = cli('create', '--email', 'tina@example.com', '--name', 'ci', '--scopes', 'read')
		const key = KEY.exec(made.stdout)![0]
		const id = key.split('_')[1]
		const list = cli('list')
		expect(list.status, list.out).toBe(0)
		expect(list.out).toContain(id)
		expect(list.out).toContain('ci')
		expect(list.out).not.toContain(key.slice(12))
		const revoke = cli('revoke', '--id', id)
		expect(revoke.status, revoke.out).toBe(0)
		expect(Object.keys(stored())).toEqual([])
		expect(cli('revoke', '--id', id).status).toBe(1)
		expect(cli('revoke').status).toBe(1)
	})
})
