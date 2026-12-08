/**
 * server/cli.ts als eigener Prozess (AUTH_DATA_DIR im Temp-Ordner): Gast-Form `gast/…` und die reservierten Räume
 * der Kurs-Boards (`vorlage`, `k-…`) lassen sich nicht als gewöhnliche Nutzer anlegen.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
let dir: string

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'cli-'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function cli(...args: string[]) {
	const res = spawnSync(
		join(ROOT, 'node_modules/.bin/tsx'),
		[join(ROOT, 'server/cli.ts'), ...args],
		{
			env: { ...process.env, AUTH_DATA_DIR: dir, AUTH_SECRET: 'd'.repeat(64) },
			encoding: 'utf-8',
		},
	)
	return { status: res.status, out: `${res.stdout}${res.stderr}` }
}

const users = () =>
	JSON.parse(readFileSync(join(dir, 'users.json'), 'utf-8')).users as Record<
		string,
		{ courseId: string }
	>

describe('CLI: Gast-Form und reservierte Räume', () => {
	it('add-user lehnt `gast/…` ab', () => {
		const res = cli(
			'add-user',
			'--email',
			'gast/k-1/1/0123456789abcdef',
			'--name',
			'G',
			'--role',
			'teilnehmer',
		)
		expect(res.status).toBe(1)
		expect(res.out).toMatch(/gast\//)
	}, 20_000)

	it('add-user und set-course lehnen die Räume `vorlage` und `k-…` ab', () => {
		for (const course of ['vorlage', 'k-2026-11-19-trail-3f9a1c']) {
			const res = cli(
				'add-user',
				'--email',
				'a@example.com',
				'--name',
				'A',
				'--role',
				'teilnehmer',
				'--course',
				course,
			)
			expect(res.status, course).toBe(1)
			expect(res.out, course).toMatch(/reserviert/)
		}
		expect(
			cli(
				'add-user',
				'--email',
				'a@example.com',
				'--name',
				'A',
				'--role',
				'teilnehmer',
				'--course',
				'001',
			).status,
		).toBe(0)
		const res = cli('set-course', '--email', 'a@example.com', '--course', 'Vorlage')
		expect(res.status).toBe(1)
		expect(res.out).toMatch(/reserviert/)
		expect(users()['a@example.com'].courseId).toBe('001')
	}, 30_000)
})
