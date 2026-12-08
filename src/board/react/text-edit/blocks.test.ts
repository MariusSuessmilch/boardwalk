// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { slideTextKey } from '../../../../server/board/slide-text'
import type { SlideTextOverride } from '../../sync/slide-texts'
import {
	EXCLUDED_SELECTOR,
	applySlideTexts,
	dropModel,
	findTextBlocks,
	getModel,
	hashTexts,
	peekModel,
} from './blocks'

const CONTENT = 'public/board-content'

function shadow(html: string): ShadowRoot {
	const host = document.createElement('div')
	document.body.append(host)
	const root = host.attachShadow({ mode: 'open' })
	root.innerHTML = html
	return root
}

const slide = (modul: string, name: string) =>
	readFileSync(`${CONTENT}/${modul}/slides/${name}.html`, 'utf-8')

const override = (index: number, original: string, texte: string[]): SlideTextOverride => ({
	index,
	key: slideTextKey('frame:t', index),
	entry: { original, texte, von: 'Anna', am: '2026-11-22T10:00:00.000Z' },
})

describe('text block rule', () => {
	it('finds elements with only text and inline formatting, outermost first', () => {
		const root = shadow(
			`<div id="a">Titel <b>fett</b> und <span>Rest<br>zwei</span></div>` +
				`<div id="b"><div id="b1">innen eins</div><div id="b2">innen <i>zwei</i></div></div>`,
		)
		expect(findTextBlocks(root).map((b) => b.el.id)).toEqual(['a', 'b1', 'b2'])
		expect(findTextBlocks(root)[0].nodes.map((n) => n.data)).toEqual([
			'Titel ',
			'fett',
			' und ',
			'Rest',
			'zwei',
		])
	})

	it('rejects mixed content and elements without visible text; the text of a link or image paragraph is only reachable as its own block', () => {
		const root = shadow(
			`<div id="mixed">Text <div id="inner">Block</div></div>` +
				`<p id="img">Bild <img src="x.png"> Text</p>` +
				`<p id="link">Mit <a id="a" href="x">Link</a></p>` +
				`<p id="empty">   <b> </b>\n</p>` +
				`<p id="hidden" hidden>Versteckt</p>`,
		)
		expect(findTextBlocks(root).map((b) => b.el.id)).toEqual(['inner', 'a'])
	})

	it('a tag outside the inline list does not belong to its parent block', () => {
		const root = shadow(
			`<p id="p">Mit <u id="u">Unterstrich</u></p><p id="ok">Mit <mark>Marke</mark> <q>Zitat</q></p>`,
		)
		expect(findTextBlocks(root).map((b) => b.el.id)).toEqual(['u', 'ok'])
	})

	it('excludes quiz areas, interactive areas, copy text fields, svg, style and script', () => {
		const root = shadow(
			`<style>.a{color:red}</style><script>var a = 1</script>` +
				`<section data-quiz="1"><p>Frage</p></section>` +
				`<div data-interaktiv="1"><p>Spiel</p><button data-interaktiv-start>Start</button></div>` +
				`<div data-kopiertext="1">Prompt</div>` +
				`<div>Mit <span data-kopiertext="2">Code</span></div>` +
				`<svg><text>Diagramm</text></svg>` +
				`<p id="ok">Normal</p>`,
		)
		expect(findTextBlocks(root).map((b) => b.el.id)).toEqual(['ok'])
	})

	it('skips blocks above the limits of an override (200 nodes, 2,000 characters)', () => {
		const many = Array.from({ length: 201 }, (_, i) => `<b>t${i}</b>`).join('')
		const root = shadow(
			`<p id="many">${many}</p><p id="long">${'x'.repeat(2001)}</p><p id="ok">ok</p>`,
		)
		expect(findTextBlocks(root).map((b) => b.el.id)).toEqual(['ok'])
	})

	it('demo slides: counts are stable (three named slides)', () => {
		const count = (name: string) => findTextBlocks(shadow(slide('demo', name))).length
		expect(count('tour-01-cover')).toBe(11)
		expect(count('tour-03-tools')).toBe(26)
		expect(count('tour-07-quiz')).toBe(6)
		expect(count('tour-05-copy-and-download')).toBe(8)
	})

	it('real slides of every course in the tree: no block is excluded, nested, empty or an inline-only leftover', () => {
		let slides = 0
		let blocks = 0
		for (const modul of readdirSync(CONTENT)) {
			let files: string[]
			try {
				files = readdirSync(`${CONTENT}/${modul}/slides`).filter((f) => f.endsWith('.html'))
			} catch {
				continue
			}
			for (const file of files) {
				const found = findTextBlocks(shadow(slide(modul, file.replace(/\.html$/, ''))))
				slides++
				blocks += found.length
				for (const { el, nodes } of found) {
					const where = `${modul}/${file}`
					expect(el.closest(`${EXCLUDED_SELECTOR}, svg, style`), where).toBeNull()
					expect(
						el.querySelector(`${EXCLUDED_SELECTOR}, svg, img, a, div, p, ul, li`),
						where,
					).toBeNull()
					expect(nodes.length, where).toBeGreaterThan(0)
					expect(
						found.some((other) => other.el !== el && other.el.contains(el)),
						where,
					).toBe(false)
				}
			}
		}
		expect(slides).toBeGreaterThan(10)
		expect(blocks).toBeGreaterThan(100)
	})

	it('demo slides with quiz, copy text and interactive areas: nothing inside those areas is a block', () => {
		for (const [name, area] of [
			['tour-07-quiz', 'data-quiz'],
			['tour-05-copy-and-download', 'data-kopiertext'],
			['tour-08-interactive', 'data-interaktiv'],
		] as const) {
			const root = shadow(slide('demo', name))
			const areaEls = root.querySelectorAll(`[${area}]`)
			expect(areaEls.length, name).toBeGreaterThan(0)
			for (const { el } of findTextBlocks(root)) {
				for (const a of areaEls) expect(a.contains(el), name).toBe(false)
			}
		}
	})
})

describe('hash', () => {
	it('is stable, hex, and depends on every string and on their number', () => {
		expect(hashTexts(['a', 'b'])).toBe(hashTexts(['a', 'b']))
		expect(hashTexts(['a', 'b'])).toMatch(/^[0-9a-f]{1,16}$/)
		expect(hashTexts(['a', 'b'])).not.toBe(hashTexts(['a', 'c']))
		expect(hashTexts(['ab'])).not.toBe(hashTexts(['a', 'b']))
		expect(hashTexts(['a', ''])).not.toBe(hashTexts(['a']))
	})
})

describe('applying overrides', () => {
	const html = `<h1 id="t">Titel <b>fett</b></h1><p id="p">Absatz</p>`

	it('block keys follow document order', () => {
		const model = getModel(shadow(html))
		expect(model.blocks.map((b) => [b.index, b.el.id, b.original])).toEqual([
			[0, 't', ['Titel ', 'fett']],
			[1, 'p', ['Absatz']],
		])
	})

	it('match: sets the text node data in order, the structure stays', () => {
		const root = shadow(html)
		const { hash } = getModel(root).blocks[0]
		const result = applySlideTexts(root, [override(0, hash, ['Neuer Titel ', 'sehr fett'])])
		expect(root.getElementById('t')!.innerHTML).toBe('Neuer Titel <b>sehr fett</b>')
		expect(result.applied).toEqual([0])
		expect(result.outdated).toEqual([])
	})

	it('mismatch: not applied, counted as outdated', () => {
		const root = shadow(html)
		const result = applySlideTexts(root, [override(0, 'ffff', ['Neu', 'x'])])
		expect(root.getElementById('t')!.innerHTML).toBe('Titel <b>fett</b>')
		expect(result.applied).toEqual([])
		expect(result.outdated.map((o) => o.index)).toEqual([0])
	})

	it('an override for a block that does not exist is outdated', () => {
		const root = shadow(html)
		expect(applySlideTexts(root, [override(7, 'abc', ['x'])]).outdated).toHaveLength(1)
	})

	it('removed node: an empty string removes that text, the element stays', () => {
		const root = shadow(html)
		const { hash } = getModel(root).blocks[0]
		applySlideTexts(root, [override(0, hash, ['Titel ', ''])])
		expect(root.getElementById('t')!.innerHTML).toBe('Titel <b></b>')
	})

	it('extra node: strings beyond the block are ignored, missing ones stay original', () => {
		const root = shadow(html)
		const { hash } = getModel(root).blocks[0]
		applySlideTexts(root, [override(0, hash, ['A ', 'B', 'C', 'D'])])
		expect(root.getElementById('t')!.innerHTML).toBe('A <b>B</b>')
		applySlideTexts(root, [override(0, hash, ['Nur eins'])])
		expect(root.getElementById('t')!.innerHTML).toBe('Nur eins<b>fett</b>')
	})

	it('removing an override brings the original back; another override keeps its text', () => {
		const root = shadow(html)
		const [a, b] = getModel(root).blocks
		applySlideTexts(root, [override(0, a.hash, ['X ', 'Y']), override(1, b.hash, ['Z'])])
		expect(root.getElementById('p')!.textContent).toBe('Z')
		const result = applySlideTexts(root, [override(1, b.hash, ['Z'])])
		expect(root.getElementById('t')!.innerHTML).toBe('Titel <b>fett</b>')
		expect(root.getElementById('p')!.textContent).toBe('Z')
		expect(result.applied).toEqual([1])
		applySlideTexts(root, [])
		expect(root.getElementById('p')!.textContent).toBe('Absatz')
	})

	it('does not touch a block that is being edited', () => {
		const root = shadow(html)
		const model = getModel(root)
		model.blocks[1].editing = true
		root.getElementById('p')!.firstChild!.textContent = 'halb getippt'
		applySlideTexts(root, [override(1, model.blocks[1].hash, ['Fremd'])])
		expect(root.getElementById('p')!.textContent).toBe('halb getippt')
	})

	it('without overrides and without a model nothing is scanned', () => {
		const root = shadow(html)
		expect(peekModel(root)).toBeUndefined()
		applySlideTexts(root, [])
		expect(peekModel(root)).toBeUndefined()
		getModel(root)
		dropModel(root)
		expect(peekModel(root)).toBeUndefined()
	})

	it('stored text never becomes markup (img onerror, style and script breakouts)', () => {
		const root = shadow(html + '<style>.x{}</style>')
		const before = root.querySelectorAll('*').length
		const { hash } = getModel(root).blocks[0]
		const attacks = [
			'<img src=x onerror="window.__pwned = 1">',
			'</style><script>window.__pwned = 2</script>',
		]
		;(window as unknown as Record<string, unknown>).__pwned = undefined
		applySlideTexts(root, [override(0, hash, attacks)])
		expect(root.querySelectorAll('*').length).toBe(before)
		expect(root.querySelector('img, script')).toBeNull()
		expect(root.getElementById('t')!.textContent).toBe(attacks.join(''))
		expect(root.getElementById('t')!.children).toHaveLength(1) // only the original <b>
		expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined()
	})
})
