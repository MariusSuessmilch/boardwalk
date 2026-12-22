/**
 * server/api-keys.ts: API keys for machines (a coding agent, a command line tool).
 *
 * A trainer creates a key with scopes and a lifetime. The key looks like `bw_<8 hex id>_<32 random bytes, base64url>`,
 * is shown once and stored only as the SHA-256 hash of the whole key. It acts as the creating account, which is
 * checked live on every request (server/api-key-auth.ts).
 *
 *   <AUTH_DATA_DIR>/api-keys.json   { version: 1, keys: { <id>: ApiKeyRecord }, revoked?: string[] }
 *
 * Written atomically (tmp + rename) next to users.json and kept in memory. The command line tool runs as a second
 * process on the same file, so the store reloads when the file's inode, mtime or size changed. An unreadable file is
 * never overwritten: reading throws until somebody repairs it. A leftover temporary file is ignored.
 */

import { t } from './language.js'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { API_SCOPES, isApiScope, type ApiScope } from './api-scopes.js'
import { textFeld } from './board/kurs-boards.js'

export interface ApiKeyRecord {
	/** 8 hex characters, also the second part of the key */
	id: string
	name: string
	/** E-mail of the creating account */
	user: string
	scopes: ApiScope[]
	/** SHA-256 (hex) of the whole key */
	sha256: string
	createdAt: string
	lastUsedAt: string | null
	expiresAt: string
}

interface ApiKeyFile {
	version: 1
	keys: Record<string, ApiKeyRecord>
	/** Ids of revoked keys, so a failed attempt can be logged as `revoked` (capped) */
	revoked?: string[]
}

export const KEY_FORMAT = /^bw_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/
export const MAX_LIVE_KEYS_PER_USER = 20
export const DEFAULT_DAYS = 90
export const MAX_DAYS = 365
/** `lastUsedAt` is written at most this often per key */
export const LAST_USED_INTERVAL_MS = 60_000
const REVOKED_KEEP = 1000
const DAY_MS = 86_400_000

/** Bad input from a caller (the message is safe to show). */
export class ApiKeyInputError extends Error {}
/** The account already has the maximum of live keys. */
export class ApiKeyLimitError extends Error {}

export class ApiKeyStore {
	private data: ApiKeyFile | null = null
	private signature = ''
	private readonly file: string

	constructor(file: string) {
		this.file = file
	}

	private fileSignature(): string | null {
		try {
			const s = statSync(this.file)
			return `${s.ino}:${s.mtimeMs}:${s.size}`
		} catch {
			return null
		}
	}

	/** Current content; re-read when another process changed the file. Throws when the file is unreadable. */
	private load(): ApiKeyFile {
		const sig = this.fileSignature()
		if (this.data && sig === (this.signature || null)) return this.data
		if (sig === null) {
			this.data = { version: 1, keys: {} }
			this.signature = ''
			return this.data
		}
		let parsed: ApiKeyFile
		try {
			parsed = JSON.parse(readFileSync(this.file, 'utf-8')) as ApiKeyFile
		} catch (err) {
			throw new Error(`API keys not readable (${this.file})`, { cause: err })
		}
		if (parsed?.version !== 1 || typeof parsed.keys !== 'object' || parsed.keys === null) {
			throw new Error(`API keys in unknown format (${this.file})`)
		}
		this.data = parsed
		this.signature = sig
		return parsed
	}

	private save(data: ApiKeyFile): void {
		mkdirSync(path.dirname(this.file), { recursive: true })
		const tmp = `${this.file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
		writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 })
		renameSync(tmp, this.file)
		this.data = data
		this.signature = this.fileSignature() ?? ''
	}

	list(): ApiKeyRecord[] {
		return Object.values(this.load().keys).map((k) => structuredClone(k))
	}

	get(id: string): ApiKeyRecord | null {
		const keys = this.load().keys
		return Object.hasOwn(keys, id) ? structuredClone(keys[id]) : null
	}

	wasRevoked(id: string): boolean {
		return this.load().revoked?.includes(id) ?? false
	}

	/** Number of keys of this account that have not expired. */
	countLive(user: string, now = Date.now()): number {
		return this.list().filter((k) => k.user === user && Date.parse(k.expiresAt) > now).length
	}

	idTaken(id: string): boolean {
		return this.get(id) !== null || this.wasRevoked(id)
	}

	add(record: ApiKeyRecord): void {
		const data = this.load()
		this.save({ ...data, keys: { ...data.keys, [record.id]: record } })
	}

	/** Remove the key and remember its id as revoked; `false` when there is no such key. */
	revoke(id: string): boolean {
		const data = this.load()
		if (!Object.hasOwn(data.keys, id)) return false
		const keys = Object.fromEntries(Object.entries(data.keys).filter(([k]) => k !== id))
		const revoked = [...(data.revoked ?? []), id].slice(-REVOKED_KEEP)
		this.save({ ...data, keys, revoked })
		return true
	}

	/** Set `lastUsedAt`, but write at most once per interval. Returns whether it wrote. */
	touch(id: string, now = Date.now()): boolean {
		const data = this.load()
		if (!Object.hasOwn(data.keys, id)) return false
		const last = data.keys[id].lastUsedAt
		if (last !== null && now - Date.parse(last) < LAST_USED_INTERVAL_MS) return false
		const updated = { ...data.keys[id], lastUsedAt: new Date(now).toISOString() }
		this.save({ ...data, keys: { ...data.keys, [id]: updated } })
		return true
	}
}

let standard: ApiKeyStore | null = null

/** Store of the server: `api-keys.json` next to users.json (AUTH_DATA_DIR, else server/data/). */
export function apiKeys(): ApiKeyStore {
	if (!standard) {
		const dir = process.env.AUTH_DATA_DIR ?? fileURLToPath(new URL('./data/', import.meta.url))
		standard = new ApiKeyStore(path.join(dir, 'api-keys.json'))
	}
	return standard
}

export interface NewApiKey {
	/** E-mail of the creating account (the caller has checked it is a trainer) */
	user: string
	name: unknown
	scopes: unknown
	/** Lifetime in days; omitted = 90, an integer from 1 to 365, never unlimited */
	days?: unknown
}

export function hashKey(key: string): string {
	return createHash('sha256').update(key).digest('hex')
}

/** Check the input, create and store a key. Returns the key (the only time it exists in clear) and its record. */
export function createApiKey(
	store: ApiKeyStore,
	input: NewApiKey,
	now = Date.now(),
): { key: string; record: ApiKeyRecord } {
	const name = textFeld(input.name)
	if (name === null)
		throw new ApiKeyInputError(
			t(
				'Name: 1 to 40 characters, no control characters',
				'Name: 1 bis 40 Zeichen, ohne Steuerzeichen',
			),
		)
	const raw = input.scopes
	if (!Array.isArray(raw) || raw.length === 0 || !raw.every(isApiScope)) {
		throw new ApiKeyInputError(
			t(
				`Permissions: at least one of ${API_SCOPES.join(', ')}`,
				`Rechte: mindestens eines von ${API_SCOPES.join(', ')}`,
			),
		)
	}
	const scopes = [...new Set(raw as ApiScope[])]
	const days = input.days === undefined ? DEFAULT_DAYS : input.days
	if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
		throw new ApiKeyInputError(
			t(
				`Lifetime: whole days from 1 to ${MAX_DAYS}, never unlimited`,
				`Laufzeit: ganze Tage von 1 bis ${MAX_DAYS}, nie unbegrenzt`,
			),
		)
	}
	if (store.countLive(input.user, now) >= MAX_LIVE_KEYS_PER_USER) {
		throw new ApiKeyLimitError(
			t(
				`At most ${MAX_LIVE_KEYS_PER_USER} active keys per account`,
				`Höchstens ${MAX_LIVE_KEYS_PER_USER} gültige Schlüssel je Konto`,
			),
		)
	}
	let id = randomBytes(4).toString('hex')
	while (store.idTaken(id)) id = randomBytes(4).toString('hex')
	const key = `bw_${id}_${randomBytes(32).toString('base64url')}`
	const record: ApiKeyRecord = {
		id,
		name,
		user: input.user,
		scopes,
		sha256: hashKey(key),
		createdAt: new Date(now).toISOString(),
		lastUsedAt: null,
		expiresAt: new Date(now + days * DAY_MS).toISOString(),
	}
	store.add(record)
	return { key, record }
}

export type VerifyResult =
	| { ok: true; record: ApiKeyRecord }
	| { ok: false; reason: 'malformed' | 'unknown-id' | 'revoked' | 'wrong-secret' | 'expired' }

/**
 * Look the key up by its id, then compare the hash in constant time. Checks only the key itself (existence, secret,
 * expiry); the creating account and the scope are checked by the caller.
 */
export function verifyApiKey(store: ApiKeyStore, key: string, now = Date.now()): VerifyResult {
	const m = KEY_FORMAT.exec(key)
	if (!m) return { ok: false, reason: 'malformed' }
	const record = store.get(m[1])
	if (!record) return { ok: false, reason: store.wasRevoked(m[1]) ? 'revoked' : 'unknown-id' }
	const given = Buffer.from(hashKey(key), 'hex')
	const stored = Buffer.from(record.sha256, 'hex')
	if (given.length !== stored.length || !timingSafeEqual(given, stored)) {
		return { ok: false, reason: 'wrong-secret' }
	}
	if (now >= Date.parse(record.expiresAt)) return { ok: false, reason: 'expired' }
	return { ok: true, record }
}
