import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')

/**
 * The licensed font of the company's installation must not appear in engine code. It lives in `overlay/` only.
 * Allow list: the fixtures of the import tests, which imitate the company's course source. (The company's own files live in `overlay/`;
 * its theme is checked in `overlay/tests/fonts/company-theme.test.ts`.)
 */
const ENGINE_PATHS = [
	'src',
	'server',
	'scripts',
	'index.html',
	'vite.config.ts',
	'Dockerfile',
	'nginx.conf',
	'docker-compose.yml',
	'Caddyfile',
	'.github/workflows',
	'package.json',
]
const ALLOWED = [/^tests\/board-content\/fixtures\//]
const FORBIDDEN = /'DIN'|"DIN"|fonts-schulung|DINNext|DIN Next Rounded|fonts\/DIN/

describe('engine code', () => {
	it("names no licensed font ('DIN', fonts-schulung, DINNext…) outside the allow list", () => {
		const files = execFileSync(
			'git',
			['ls-files', '--cached', '--others', '--exclude-standard', ...ENGINE_PATHS],
			{
				cwd: ROOT,
				encoding: 'utf8',
			},
		)
			.split('\n')
			.filter((f) => f && !ALLOWED.some((a) => a.test(f)) && !f.endsWith('.woff2'))
		expect(files.length).toBeGreaterThan(100)
		const hits: string[] = []
		for (const file of files) {
			// this test names the patterns itself
			if (file.endsWith('no-licensed-font.test.ts')) continue
			readFileSync(join(ROOT, file), 'utf8')
				.split('\n')
				.forEach((line, i) => {
					if (FORBIDDEN.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`)
				})
		}
		expect(hits).toEqual([])
	})
})
