/**
 * The engine knows no course by name: courses come from the index the import writes (server/board-content/courses.json,
 * server/board/courses.ts). This test fails when engine code (src/ and server/, without tests, fixtures and the content
 * folder) contains one of the course ids of the company installation (or the demo) as a string literal, or the removed constant BOARD_MODULE.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const COURSE_IDS = [
	'einstieg',
	'automation',
	'automation-engineer',
	'karriere',
	'tool-praxistag',
	'demo',
]

/**
 * Allowed hits, each with the reason. Key: `<path>:<literal>`. Everything else is a failure.
 */
const ALLOWED: Record<string, string> = {
	"server/openapi/schemas.ts:'demo'":
		'OpenAPI example value (documentation only); `demo` is the course this repository ships',
	"server/openapi/registry.ts:'demo'":
		'OpenAPI example values (documentation only); `demo` is the course this repository ships',
}

function walk(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = join(dir, e.name)
		if (e.isDirectory()) {
			// tests, fixtures and the content (the index and guides live in server/board-content/)
			if (['__tests__', 'fixtures', 'node_modules', 'board-content'].includes(e.name)) return []
			return walk(path)
		}
		return /\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [path] : []
	})
}

const LITERAL = new RegExp(`(['"\`])(${COURSE_IDS.join('|')})\\1`, 'g')

describe('engine code without course names', () => {
	it('has no course id as a string literal and no BOARD_MODULE, except the allow list', () => {
		const hits: string[] = []
		for (const file of [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'server'))]) {
			const rel = relative(ROOT, file)
			const text = readFileSync(file, 'utf8')
			for (const m of text.matchAll(LITERAL))
				hits.push(`${rel}:${m[1]}${m[2]}${m[1]}`.replace(/"/g, "'"))
			if (text.includes('BOARD_MODULE')) hits.push(`${rel}:BOARD_MODULE`)
		}
		const unexpected = [...new Set(hits)].filter((h) => !(h in ALLOWED))
		expect(unexpected).toEqual([])
	})

	it('every allow list entry still matches something (no stale entries)', () => {
		const present = new Set<string>()
		for (const file of [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'server'))]) {
			const rel = relative(ROOT, file)
			for (const m of readFileSync(file, 'utf8').matchAll(LITERAL)) {
				present.add(`${rel}:'${m[2]}'`)
			}
		}
		expect(Object.keys(ALLOWED).filter((k) => !present.has(k))).toEqual([])
	})
})
