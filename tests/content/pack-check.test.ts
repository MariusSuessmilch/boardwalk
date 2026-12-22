/* eslint-disable @typescript-eslint/no-explicit-any -- tests tamper with parsed JSON */
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkPackFolder } from '../../server/content/check-pack'
import { checkPackFile, checkPackFiles } from '../../server/content/files-check'

const repo = join(__dirname, '..', '..')
const real = join(repo, 'tests/content/built/public/board-content/sample')
const guideFile = join(repo, 'tests/content/built/server/board-content/sample/leitfaden.json')
let work: string
let n = 0

/** A fresh copy of a real pack in a temp folder, tampered with by `edit`; returns the rules reported. */
function tampered(edit: (folder: string) => void, guide: string | null = null): string[] {
	const folder = join(work, `pack-${n++}`)
	cpSync(real, folder, { recursive: true })
	edit(folder)
	return [...new Set(checkPackFolder('sample', folder, guide).map((f) => f.rule))].sort()
}
const manifestOf = (folder: string) =>
	JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
const writeManifest = (folder: string, m: unknown) =>
	writeFileSync(join(folder, 'manifest.json'), JSON.stringify(m))
const firstSlide = (folder: string) =>
	join(folder, 'slides', manifestOf(folder).frames[0].slide.html.split('/').pop())

beforeAll(() => {
	work = mkdtempSync(join(tmpdir(), 'pack-check-'))
})
afterAll(() => rmSync(work, { recursive: true, force: true }))

describe('check-pack on a tampered copy of a real pack', () => {
	it('is clean before tampering', () => {
		expect(tampered(() => {}, guideFile)).toEqual([])
	})

	it('finds a script added to a slide', () => {
		expect(
			tampered((f) =>
				writeFileSync(firstSlide(f), readFileSync(firstSlide(f), 'utf8') + '<script>1</script>'),
			),
		).toContain('element-script')
	})

	it('finds a missing slide file', () => {
		expect(tampered((f) => rmSync(firstSlide(f)))).toContain('reference-missing')
	})

	it('finds a missing image that a slide refers to', () => {
		const rules = tampered((f) => {
			const m = manifestOf(f)
			const html = readFileSync(firstSlide(f), 'utf8')
			writeFileSync(
				firstSlide(f),
				html + '<img src="/board-content/sample/assets/gibt-es-nicht.png" alt="">',
			)
			writeManifest(f, m)
		})
		expect(rules).toContain('reference-missing')
	})

	it('finds a manifest with a duplicate slug and id', () => {
		const rules = tampered((f) => {
			const m = manifestOf(f)
			m.frames[1].slug = m.frames[0].slug
			m.frames[1].id = m.frames[0].id
			writeManifest(f, m)
		})
		expect(rules).toEqual(
			expect.arrayContaining(['manifest-duplicate-slug', 'manifest-duplicate-id']),
		)
	})

	it('finds path traversal in every path field of the manifest', () => {
		const fields: [string, (m: any) => void][] = [
			['slide.html', (m) => (m.frames[0].slide.html = '/board-content/sample/../../auth/me')],
			[
				'slide.thumb',
				(m) => (m.frames[0].slide.thumb = '/board-content/sample/thumbs/../../x.webp'),
			],
			[
				'slide.thumbSmall',
				(m) => (m.frames[0].slide.thumbSmall = '/board-content/sample/%2e%2e/x.webp'),
			],
			['folie', (m) => (m.frames[0].folie = '../x')],
			[
				'kopiertexte.url',
				(m) =>
					m.frames[0].kopiertexte.push({
						titel: 'x',
						url: '/board-content/sample/docs/..\\x.txt',
						herkunft: 'quelle',
					}),
			],
			[
				'elemente.src',
				(m) =>
					m.frames[0].elemente.push({
						art: 'bild',
						box: { x: 0, y: 0, w: 1, h: 1 },
						src: '/board-content/sample/assets%2f..%2fx.png',
					}),
			],
			['foreign course', (m) => (m.frames[0].slide.html = '/board-content/other/slides/x.html')],
			['absolute url', (m) => (m.frames[0].slide.html = 'https://evil.example/x.html')],
		]
		for (const [name, edit] of fields) {
			const rules = tampered((f) => {
				const m = manifestOf(f)
				edit(m)
				writeManifest(f, m)
			})
			expect(rules.length, name).toBeGreaterThan(0)
			expect(
				rules.some((r) => r.startsWith('path-') || r.startsWith('url-')),
				name + ' ' + rules,
			).toBe(true)
		}
	})

	it.each([
		'javascript:alert(1)',
		'data:text/html,x',
		'ftp://example.org',
		'//evil.example',
		'/board-content/x',
		'file:///etc/passwd',
	])('rejects %s in links', (url) => {
		const rules = tampered((f) => {
			const m = manifestOf(f)
			m.frames[0].links.push({ url, label: 'x', lage: 'auf', herkunft: 'quelle' })
			writeManifest(f, m)
		})
		expect(rules).toContain('url-scheme-forbidden')
	})

	it('rejects wrong types and unknown keys in the manifest', () => {
		const cases: ((m: any) => void)[] = [
			(m) => (m.version = 2),
			(m) => (m.modul = 'andere'),
			(m) => (m.frames[0].x = 'zehn'),
			(m) => (m.frames[0].w = -5),
			(m) => (m.frames[0].w = null),
			(m) => (m.frames[0].slide.width = 1.5),
			(m) => (m.frames[0].gruppe = 7),
			(m) => (m.frames[0].boese = true),
			(m) => (m.frames = 'x'),
			(m) => (m.frames[0].slug = 'Gro\u00dfer'),
			(m) => (m.frames[0].id = 'x'),
		]
		for (const [i, edit] of cases.entries()) {
			const rules = tampered((f) => {
				const m = manifestOf(f)
				edit(m)
				writeManifest(f, m)
			})
			expect(rules, `case ${i}`).toContain('manifest-schema')
		}
	})

	it('rejects a frame whose aspect ratio differs from its slide', () => {
		expect(
			tampered((f) => {
				const m = manifestOf(f)
				m.frames[0].h = m.frames[0].h * 2
				writeManifest(f, m)
			}),
		).toContain('manifest-aspect-mismatch')
	})

	it('rejects a group that is not listed in gruppen', () => {
		expect(
			tampered((f) => {
				const m = manifestOf(f)
				m.gruppen = [{ id: 'nur-diese', name: 'x' }]
				writeManifest(f, m)
			}),
		).toContain('manifest-unknown-group')
	})

	it('rejects markers that disagree with the manifest, in both directions', () => {
		const more = tampered((f) => {
			writeFileSync(
				firstSlide(f),
				readFileSync(firstSlide(f), 'utf8') + '<pre data-kopiertext="1">x</pre>',
			)
		})
		expect(more).toContain('marker-mismatch')
		const fewer = tampered((f) => {
			const m = manifestOf(f)
			m.frames[0].quiz = [
				{
					nr: 1,
					titel: 'x',
					url: '/board-content/sample/slides/' + m.frames[0].slug + '.html',
					hash: 'abcdef012345',
					anzahl: 1,
					box: { x: 0, y: 0, w: 1, h: 1 },
				},
			]
			writeManifest(f, m)
		})
		expect(fewer).toContain('marker-mismatch')
	})

	it('rejects a file with no place in the pack and an executable disguised as an image', () => {
		const rules = tampered((f) => {
			writeFileSync(join(f, 'evil.html'), '<script>1</script>')
			writeFileSync(join(f, 'assets', 'x.png'), '<html>')
			writeFileSync(join(f, 'assets', 'y.js'), '1')
		})
		expect(rules).toEqual(expect.arrayContaining(['file-not-allowed', 'file-content-mismatch']))
	})

	it('rejects an svg asset with a script, an event handler and an entity', () => {
		const rules = tampered((f) => {
			writeFileSync(
				join(f, 'assets', 'a.svg'),
				'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>1</script></svg>',
			)
			writeFileSync(
				join(f, 'assets', 'b.svg'),
				'<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>',
			)
			writeFileSync(
				join(f, 'assets', 'c.svg'),
				'<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>',
			)
			writeFileSync(join(f, 'assets', 'd.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/><svg/>')
		})
		expect(rules).toEqual(
			expect.arrayContaining([
				'attribute-event-handler',
				'element-script',
				'svg-file-xml-construct',
				'svg-file-structure',
			]),
		)
	})

	it('rejects a symlink and a leading dot', () => {
		const rules = tampered((f) => {
			symlinkSync('/etc/passwd', join(f, 'assets', 'link.png'))
			writeFileSync(
				join(f, 'assets', '.versteckt.png'),
				Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
			)
		})
		expect(rules).toEqual(expect.arrayContaining(['file-not-regular', 'path-leading-dot']))
	})

	it('rejects an invalid quiz file, an interactive page that includes something, and an oversized file', () => {
		const rules = tampered((f) => {
			mkdirSync(join(f, 'quiz'), { recursive: true })
			writeFileSync(join(f, 'quiz', 'x.json'), '{"titel":"x","fragen":[]}')
			mkdirSync(join(f, 'interaktiv'), { recursive: true })
			writeFileSync(
				join(f, 'interaktiv', 'x.html'),
				'<script src="https://evil.example/x.js"></script>',
			)
			writeFileSync(join(f, 'slides', 'gross.html'), 'x'.repeat(600 * 1024))
		})
		expect(rules).toEqual(
			expect.arrayContaining(['quiz-invalid', 'interactive-url', 'file-too-large']),
		)
	})

	it('rejects names that collide in case (listed in memory, the volume of this machine is case-insensitive)', () => {
		const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
		const file = (path: string) => ({ path, size: png.length, read: () => png })
		const rules = checkPackFiles(
			[file('assets/Zwei.png'), file('assets/zwei.png')],
			'x',
		).findings.map((f) => f.rule)
		expect(rules).toContain('path-case-collision')
	})

	it('rejects a missing manifest and malformed JSON', () => {
		expect(tampered((f) => rmSync(join(f, 'manifest.json')))).toContain('manifest-missing')
		expect(tampered((f) => writeFileSync(join(f, 'manifest.json'), '{'))).toContain('json-invalid')
	})

	it('rejects guide html outside the allowlist and a guide of another course', () => {
		const guide = JSON.parse(readFileSync(guideFile, 'utf8'))
		guide.folien[0].html += '<img src=x onerror=alert(1)>'
		const bad = join(work, 'guide-bad.json')
		writeFileSync(bad, JSON.stringify(guide))
		expect(tampered(() => {}, bad)).toContain('guide-html-not-allowed')
		guide.modul = 'andere'
		writeFileSync(bad, JSON.stringify(guide))
		expect(tampered(() => {}, bad)).toContain('guide-schema')
	})

	it('the real guide file exists for this test', () => {
		expect(existsSync(guideFile)).toBe(true)
	})
})

describe('the demo pack: the engine script of an interactive area and the public trainer guide', () => {
	const demo = join(repo, 'public/board-content/demo')
	/** The demo has an interactive area without large files; the tests name an engine script for it, as Doom has one. */
	const ENGINE = 'interaktiv/tour-08-interactive-1'
	const GUIDE = 'leitfaden-oeffentlich.json'
	const JS = Buffer.from('var createEngine = () => 1\n')

	/** A copy of the demo pack, tampered with by `edit`; returns the findings as `rule file`. */
	function demoCopy(edit: (folder: string) => void = () => {}): string[] {
		const folder = join(work, `demo-${n++}`)
		cpSync(demo, folder, { recursive: true })
		const m = manifestOf(folder)
		areaOf(m).dateien = [{ name: 'engine.js', url: `/board-content/demo/${ENGINE}/engine.js` }]
		writeManifest(folder, m)
		edit(folder)
		return checkPackFolder('demo', folder, null).map((f) => `${f.rule} ${f.file}`)
	}
	const put = (folder: string, path: string, content: Buffer | string) => {
		mkdirSync(join(folder, path, '..'), { recursive: true })
		writeFileSync(join(folder, path), content)
	}
	const areaOf = (m: any) =>
		m.frames.find((f: any) => f.id === 'frame:demo-08-interactive').interaktiv[0]
	const guideOf = (folder: string) => JSON.parse(readFileSync(join(folder, GUIDE), 'utf8'))

	it('is clean, also when an engine file that the manifest names is not there', () => {
		expect(checkPackFolder('demo', demo, null)).toEqual([])
		expect(demoCopy()).toEqual([])
	})

	it('allows a .js file in the folder of its area because the manifest names it there', () => {
		expect(demoCopy((f) => put(f, `${ENGINE}/engine.js`, JS))).toEqual([])
	})

	it('refuses a .js file in an area folder that the manifest does not name', () => {
		expect(demoCopy((f) => put(f, `${ENGINE}/extra.js`, JS))).toEqual([
			`file-not-allowed ${ENGINE}/extra.js`,
		])
	})

	it("refuses a .js file named by one area but lying in another area's folder", () => {
		const other = 'interaktiv/tour-09-other-1/engine.js'
		const findings = demoCopy((f) => {
			const m = manifestOf(f)
			areaOf(m).dateien.push({ name: 'engine.js', url: `/board-content/demo/${other}` })
			writeManifest(f, m)
			put(f, other, JS)
		})
		expect(findings).toEqual([`file-not-allowed ${other}`])
	})

	it('refuses a .js file at the level of the pages, and a named one that is not text', () => {
		expect(demoCopy((f) => put(f, 'interaktiv/engine.js', JS))).toEqual([
			'file-not-allowed interaktiv/engine.js',
		])
		expect(
			demoCopy((f) => put(f, `${ENGINE}/engine.js`, Buffer.from([0x76, 0x61, 0x00, 0x72]))),
		).toEqual([`file-encoding ${ENGINE}/engine.js`])
	})

	it('keeps the size limit of the large files for a named .js file', () => {
		const allow = { interactiveScripts: new Set([`${ENGINE}/engine.js`]), publicGuide: false }
		const huge = { path: `${ENGINE}/engine.js`, size: 50 * 1024 * 1024 + 1, read: () => JS }
		expect(checkPackFile(huge, 'demo', allow).findings.map((f) => f.rule)).toEqual([
			'file-too-large',
		])
		const named = { path: `${ENGINE}/engine.js`, size: JS.length, read: () => JS }
		expect(checkPackFile(named, 'demo', allow).findings).toEqual([])
		expect(checkPackFile(named, 'demo').findings.map((f) => f.rule)).toEqual(['file-not-allowed'])
	})

	it('refuses the public guide file when the manifest declares no public guide', () => {
		const findings = demoCopy((f) => {
			const m = manifestOf(f)
			delete m.leitfaden
			writeManifest(f, m)
		})
		expect(findings).toEqual([`file-not-allowed ${GUIDE}`])
	})

	it('accepts the public guide only at the pack root under exactly that name', () => {
		const findings = demoCopy((f) => {
			const m = manifestOf(f)
			m.leitfaden.url = '/board-content/demo/docs/leitfaden-oeffentlich.json'
			writeManifest(f, m)
			put(f, 'docs/leitfaden-oeffentlich.json', readFileSync(join(f, GUIDE)))
		})
		expect(findings).toEqual(
			expect.arrayContaining([
				'manifest-public-guide-path manifest.json',
				`file-not-allowed ${GUIDE}`,
			]),
		)
		expect(demoCopy((f) => put(f, 'interaktiv/leitfaden-oeffentlich.json', '{}'))).toEqual([
			'file-not-allowed interaktiv/leitfaden-oeffentlich.json',
		])
	})

	it('checks the content of the public guide like a staff guide', () => {
		const html = demoCopy((f) => {
			const g = guideOf(f)
			g.folien[0].html += '<img src=x onerror=alert(1)>'
			writeFileSync(join(f, GUIDE), JSON.stringify(g))
		})
		expect(html).toEqual(expect.arrayContaining([`guide-html-not-allowed ${GUIDE}`]))
		const course = demoCopy((f) => {
			const g = guideOf(f)
			g.modul = 'andere'
			writeFileSync(join(f, GUIDE), JSON.stringify(g))
		})
		expect(course).toEqual([`guide-schema ${GUIDE}`])
		const frame = demoCopy((f) => {
			const g = guideOf(f)
			g.folien[0].frameId = 'frame:gibt-es-nicht'
			writeFileSync(join(f, GUIDE), JSON.stringify(g))
		})
		expect(frame).toEqual([`guide-unknown-frame ${GUIDE}`])
		expect(demoCopy((f) => writeFileSync(join(f, GUIDE), '{'))).toEqual([`json-invalid ${GUIDE}`])
	})
})
