/** What `/board/inhalt/<stand>/…` sends: restricting headers on every response and no active content types (F1). */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startHarness, type Harness } from './upload-harness.js'

let h: Harness
const STAND = 'served@0123456789ab'

const FILES: Record<string, string> = {
	'manifest.json': '{"frames":[]}',
	'slides/a.html': '<script>fetch("/auth/status")</script>',
	'slides/b.htm': '<script>1</script>',
	'interaktiv/x.html': '<script>fetch("/api/v1/keys",{method:"POST"})</script>',
	'interaktiv/x/engine.js': 'alert(1)',
	'interaktiv/x/engine.mjs': 'export {}',
	'docs/a.css': 'body{}',
	'docs/a.txt': 'text',
	'docs/a.md': '# md',
	'docs/a.csv': 'a,b',
	'docs/a.vtt': 'WEBVTT',
	'images/evil.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
	'images/p.png': 'png',
	'fonts/f.woff2': 'font',
}

beforeAll(async () => {
	h = await startHarness()
	for (const [p, text] of Object.entries(FILES)) {
		const target = join(h.dir, 'inhalte', STAND, ...p.split('/'))
		mkdirSync(join(target, '..'), { recursive: true })
		writeFileSync(target, text)
	}
})
afterAll(() => h.close())

const get = (p: string) =>
	request(h.url).get(`/board/inhalt/${STAND}/${p}`).set('Cookie', h.cookie('paul@example.com'))

describe('served versions', () => {
	it.each(Object.keys(FILES))('%s carries the three restricting headers', async (p) => {
		const res = await get(p)
		expect(res.status).toBe(200)
		expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'")
		expect(res.headers['x-content-type-options']).toBe('nosniff')
		expect(res.headers['cross-origin-resource-policy']).toBe('same-origin')
	})

	it.each([
		'slides/a.html',
		'slides/b.htm',
		'interaktiv/x.html',
		'interaktiv/x/engine.js',
		'interaktiv/x/engine.mjs',
		'docs/a.css',
		'docs/a.txt',
		'docs/a.md',
		'docs/a.csv',
	])('%s is plain text, never html or a script type', async (p) => {
		const res = await get(p)
		expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
	})

	it('subtitles keep their own type, a <track> needs it', async () => {
		const res = await get('docs/a.vtt')
		expect(res.headers['content-type']).toBe('text/vtt; charset=utf-8')
	})

	it('json stays json; images, svg and fonts keep their types', async () => {
		expect((await get('manifest.json')).headers['content-type']).toBe(
			'application/json; charset=utf-8',
		)
		expect((await get('images/p.png')).headers['content-type']).toBe('image/png')
		expect((await get('images/evil.svg')).headers['content-type']).toBe('image/svg+xml')
		expect((await get('fonts/f.woff2')).headers['content-type']).toBe('font/woff2')
	})
})
