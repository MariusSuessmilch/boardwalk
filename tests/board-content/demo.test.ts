/**
 * The demo module (content-quellen/demo/): its source is complete. The row "Build with your agent" is written for people
 * who do not read code: no slide shows code, file names or commands, except the starter prompt a person copies for
 * their agent. The example slide under examples/hello/ stays as a sample for agents and must build into a fragment.
 * The checks run against the source and, where the import has run, the imported pack.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { readBoard } from '../../scripts/board-content/board-source'
import { baueFragment, ladeFolie } from '../../scripts/board-content/fragment'
import type { BoardJson } from '../../scripts/board-content/frames'
import { leseKopf } from '../../scripts/board-content/marken'
import { AssetSammler } from '../../scripts/board-content/urls'
import type { BoardContentManifest } from '../../src/board/content/types'

const ROOT = resolve(__dirname, '../..')
const DEMO = join(ROOT, 'content-quellen', 'demo')
const board = JSON.parse(readFileSync(join(DEMO, 'board.json'), 'utf8')) as BoardJson

const manifest = () =>
	JSON.parse(
		readFileSync(join(ROOT, 'public', 'board-content', 'demo', 'manifest.json'), 'utf8'),
	) as BoardContentManifest

/** Visible text of a slide, without styles and without the text of copyable prompt boxes. */
function visibleText(folder: string): string {
	const doc = new JSDOM(readFileSync(join(DEMO, folder, 'folie.html'), 'utf8')).window.document
	doc.querySelectorAll('style, script, [data-miro="code"]').forEach((el) => el.remove())
	return doc.body.textContent ?? ''
}

describe('demo module source', () => {
	it('has two rows with names, 17 slides and the optional Doom slide, each with folie.html and leitfaden.md', () => {
		expect(board.gruppen).toEqual(['tour', 'create'])
		expect(board.gruppenNamen).toEqual({ tour: 'Tour', create: 'Build with your agent' })
		expect(board.leitfadenOeffentlich).toBe(true)
		expect(board.schriften).toBe('schriften.css')
		expect(board.frames).toHaveLength(18)
		expect(board.frames.filter((f) => f.optional).map((f) => f.folie)).toEqual(['tour/09-doom'])
		const read = readBoard(DEMO)
		expect(read.frames.filter((f) => f.gruppe === 'tour' && !f.optional)).toHaveLength(11)
		for (const f of board.frames) {
			expect(existsSync(join(DEMO, f.folie, 'folie.html')), f.folie).toBe(true)
			expect(existsSync(join(DEMO, f.folie, 'leitfaden.md')), f.folie).toBe(true)
		}
	})

	it('every entry of board.json is minimal', () => {
		for (const f of board.frames) {
			const fields = Object.keys(f).filter((k) => k !== 'optional')
			expect(fields, f.folie).toEqual(['frame', 'titel', 'folie'])
		}
	})

	it('the quiz area is empty, the import draws it in English', () => {
		const html = readFileSync(join(DEMO, 'tour/07-quiz/folie.html'), 'utf8')
		expect(html).toContain('<section data-quiz="quiz.json"></section>')
	})

	it('no text uses German quotation marks around interface names', () => {
		for (const f of board.frames) {
			for (const file of ['folie.html', 'leitfaden.md']) {
				expect(readFileSync(join(DEMO, f.folie, file), 'utf8'), f.folie).not.toContain('„')
			}
		}
	})

	it('the example slide builds into a fragment with the theme of the demo', () => {
		const path = join(DEMO, 'examples', 'hello', 'folie.html')
		const folie = ladeFolie(path)
		expect(folie.mass).toEqual({ breite: 1600, hoehe: 900 })
		expect(leseKopf(folie.doc, path).titel).toBe('Hello, group')
		const assets = new AssetSammler({
			modul: DEMO,
			praefix: '/board-content/demo/assets/',
		})
		const fragment = baueFragment(folie, assets)
		expect(fragment).toMatch(/^<style>/)
		expect(fragment).toContain('<div class="folie bw-slide" lang="en">')
		expect(fragment).toContain('.bw-slide__titlebar')
		expect(fragment).not.toContain('@font-face {')
		expect([...assets.dateien.values()]).toEqual(['theme/icon.svg', 'theme/logo.svg'])
	})

	it('every slide counts to 17', () => {
		for (const f of board.frames) {
			const html = readFileSync(join(DEMO, f.folie, 'folie.html'), 'utf8')
			expect(html, f.folie).not.toMatch(/\d+ \/ 19/)
			if (f.optional) expect(html, f.folie).toContain('<span class="bw-slide__meta">Extra</span>')
			else if (f.folie !== 'tour/01-cover') expect(html, f.folie).toMatch(/\d+ \/ 17/)
			else expect(html).toContain('slides 12 to 17')
		}
	})

	it('the row "Build with your agent" shows no code, no file names and no commands', () => {
		const rows = readBoard(DEMO).frames.filter((f) => f.gruppe === 'create')
		expect(rows).toHaveLength(6)
		for (const f of rows) {
			const html = readFileSync(join(DEMO, f.folie, 'folie.html'), 'utf8')
			const doc = new JSDOM(html).window.document
			expect(doc.querySelectorAll('code, kbd, table'), f.folie).toHaveLength(0)
			// the only preformatted text is a plain-language prompt with a copy button
			for (const pre of doc.querySelectorAll('pre')) {
				expect(pre.getAttribute('data-miro'), f.folie).toBe('code')
			}
			const text = visibleText(f.folie)
			expect(text, f.folie).not.toMatch(/\.(html|json|css|md|csv|ts|js)\b/i)
			expect(text, f.folie).not.toMatch(/--|\.\/|[{}<>]|data-|tsx|npm|git\b/i)
		}
	})

	it('trainer notes: two sections each and about 30 minutes in all', () => {
		let minutes = 0
		for (const f of board.frames.filter((f) => !f.optional)) {
			const notes = readFileSync(join(DEMO, f.folie, 'leitfaden.md'), 'utf8')
			expect(notes, f.folie).toMatch(/^# Show$/m)
			expect(notes, f.folie).toMatch(/^# Ask or try$/m)
			minutes += Number(/^duration: (\d+)min$/m.exec(notes)?.[1])
		}
		expect(minutes).toBeGreaterThanOrEqual(28)
		expect(minutes).toBeLessThanOrEqual(32)
	})
})

describe('demo module import', () => {
	const frame = (folder: string) => manifest().frames.find((f) => f.folie === folder)
	// The committed build has no Doom files; a local build with them has one slide more
	const withDoom = () => frame('tour/09-doom') !== undefined

	it('lists the 17 slides in two rows', () => {
		const m = manifest()
		expect(m.frames).toHaveLength(withDoom() ? 18 : 17)
		expect(m.frames.filter((f) => f.gruppe === 'create')).toHaveLength(6)
	})

	it('the copy buttons and the download of the new slides are in the manifest', () => {
		const seeIt = frame('create/14-see-it')!
		expect(seeIt.kopiertexte.filter((d) => d.anker === 2)).toHaveLength(1)
		const file = seeIt.kopiertexte.find((d) => d.art === 'datei')
		expect(file?.dateiname).toBe('retro-questions.csv')
		expect(existsSync(join(ROOT, 'public', file!.url))).toBe(true)
		const start = frame('create/17-start-here')!
		const prompt = start.kopiertexte.find((d) => d.anker === 1)
		expect(readFileSync(join(ROOT, 'public', prompt!.url), 'utf8')).toContain(
			'Ask me before you invent any content.',
		)
	})

	it('the video slide has its player and the video file', () => {
		const video = frame('tour/09-video')!.slideVideos![0]!
		expect(video.title).toBe('Boardwalk in half a minute')
		expect(existsSync(join(ROOT, 'public', video.url!))).toBe(true)
	})

	it('the Doom slide, if it was built, offers source and licences as a download and keeps its three engine files', (context) => {
		if (!withDoom()) context.skip()
		const doom = frame('tour/09-doom')!
		const file = doom.kopiertexte.find((d) => d.art === 'datei')
		expect(file?.dateiname).toBe('source-and-licences.md')
		const text = readFileSync(join(ROOT, 'public', file!.url), 'utf8')
		expect(text).toContain('65e0d3ae2ffa604155eebd96ed40da6567bd08f4')
		expect(text).toContain('GNU GENERAL PUBLIC LICENSE')
		expect(text).toContain('Contributors to the Freedoom project')
		expect(doom.interaktiv?.[0]?.dateien?.map((d) => d.bytes)).toEqual([164153, 2150272, 28795076])
		const html = visibleText('tour/09-doom').replace(/\s+/g, ' ')
		expect(html).toContain('Not affiliated with id Software. The game shown is Freedoom.')
		expect(html).toContain('Source and licences are in the file below the slide.')
	})
})
