/**
 * The API key store (server/api-keys.ts): persistence, atomic writes, reload when another process (the CLI) changed
 * the file, last-used interval.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiKeyStore } from '../../server/api-keys.js'

let TMP: string
let mod: typeof import('../../server/api-keys.js')
let file: string

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'api-keys-store-'))
	mod = await import('../../server/api-keys.js')
})
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
beforeEach(() => {
	file = join(TMP, `keys-${Math.random().toString(36).slice(2)}.json`)
})

const input = { user: 'tina@example.com', name: 'agent', scopes: ['read' as const] }

function make(store: ApiKeyStore, extra: Partial<typeof input> = {}) {
	return mod.createApiKey(store, { ...input, ...extra })
}

describe('ApiKeyStore', () => {
	it('survives a restart', () => {
		const a = new mod.ApiKeyStore(file)
		const { key, record } = make(a)
		const b = new mod.ApiKeyStore(file)
		expect(b.get(record.id)?.name).toBe('agent')
		expect(mod.verifyApiKey(b, key)).toMatchObject({ ok: true })
	})

	it('a leftover half-written temporary file does not lose existing keys', () => {
		const a = new mod.ApiKeyStore(file)
		const { record } = make(a)
		writeFileSync(`${file}.1234-abcd.tmp`, '{"version":1,"keys":{"x', 'utf-8')
		const b = new mod.ApiKeyStore(file)
		expect(b.get(record.id)).not.toBeNull()
		// and a later write still works
		make(b, { name: 'second' })
		expect(new mod.ApiKeyStore(file).list()).toHaveLength(2)
	})

	it('an unreadable main file is never overwritten', () => {
		writeFileSync(file, '{"version":1,"keys":{"broken', 'utf-8')
		const a = new mod.ApiKeyStore(file)
		expect(() => a.list()).toThrow()
		expect(() => make(a)).toThrow()
		expect(readFileSync(file, 'utf-8')).toBe('{"version":1,"keys":{"broken')
	})

	it('picks up a change made by another process (the CLI) and does not lose it on its own write', () => {
		const server = new mod.ApiKeyStore(file)
		make(server, { name: 'from server' })
		// the CLI is another process with its own store instance on the same file
		const cli = new mod.ApiKeyStore(file)
		const made = make(cli, { name: 'from cli' })
		expect(mod.verifyApiKey(server, made.key)).toMatchObject({ ok: true })
		// the server writes next (a new key): the CLI key is still there
		make(server, { name: 'from server 2' })
		expect(
			new mod.ApiKeyStore(file)
				.list()
				.map((k) => k.name)
				.sort(),
		).toEqual(['from cli', 'from server', 'from server 2'])
		// a revoke by the CLI takes effect in the server process at once
		cli.revoke(made.record.id)
		expect(mod.verifyApiKey(server, made.key)).toEqual({ ok: false, reason: 'revoked' })
	})

	it('touch writes at most once a minute', () => {
		const store = new mod.ApiKeyStore(file)
		const { record } = make(store)
		const t0 = Date.parse('2026-11-22T10:00:00Z')
		expect(store.touch(record.id, t0)).toBe(true)
		expect(store.touch(record.id, t0 + 59_000)).toBe(false)
		expect(store.touch(record.id, t0 + 60_000)).toBe(true)
		expect(new mod.ApiKeyStore(file).get(record.id)?.lastUsedAt).toBe(
			new Date(t0 + 60_000).toISOString(),
		)
	})

	it('verify names the reason', () => {
		const store = new mod.ApiKeyStore(file)
		const { key, record } = make(store)
		const now = Date.now()
		expect(mod.verifyApiKey(store, 'nonsense', now)).toEqual({ ok: false, reason: 'malformed' })
		expect(mod.verifyApiKey(store, `bw_${'0'.repeat(8)}_${'A'.repeat(43)}`, now)).toEqual({
			ok: false,
			reason: 'unknown-id',
		})
		expect(mod.verifyApiKey(store, `bw_${record.id}_${'A'.repeat(43)}`, now)).toEqual({
			ok: false,
			reason: 'wrong-secret',
		})
		expect(mod.verifyApiKey(store, key, Date.parse(record.expiresAt) + 1)).toEqual({
			ok: false,
			reason: 'expired',
		})
		expect(mod.verifyApiKey(store, key, now)).toMatchObject({ ok: true })
	})

	it('createApiKey checks input and the limit', () => {
		const store = new mod.ApiKeyStore(file)
		expect(() => make(store, { name: '' })).toThrow(mod.ApiKeyInputError)
		expect(() => mod.createApiKey(store, { ...input, scopes: [] })).toThrow(mod.ApiKeyInputError)
		expect(() => mod.createApiKey(store, { ...input, days: 366 })).toThrow(mod.ApiKeyInputError)
		for (let i = 0; i < mod.MAX_LIVE_KEYS_PER_USER; i++) make(store, { name: `k${i}` })
		expect(() => make(store)).toThrow(mod.ApiKeyLimitError)
	})
})
