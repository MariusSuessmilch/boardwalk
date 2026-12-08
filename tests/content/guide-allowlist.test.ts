/**
 * The allowlist of the trainer guide HTML, on the parse5 tree. The guide is put into the app's own origin with
 * `dangerouslySetInnerHTML`, so this is the check that matters most. The payloads are the red team's (2026-11) plus
 * cases that a regular expression over the text cannot see but a parser does.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { allowlistVerstoesse } from '../../server/content/guide-allowlist'

const H = "window.__hit('g')"
const EVIL = 'https://evil.test/g'

const accepted: [string, string][] = [
	[
		'link with target and rel',
		`<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>`,
	],
	['heading, paragraph, strong', `<h2>Title</h2><p>Hello <strong>bold</strong></p>`],
	['external link by design', `<a href="${EVIL}">x</a>`],
	[
		'lists with em, code and the two span classes',
		`<ul><li><em>a</em> <code>b</code> <span class="lf-marke">m</span> <span class="lf-leise">l</span></li></ul><ol start="3"><li>x</li></ol>`,
	],
	[
		'the five entities in text and in a href',
		`<p>a &amp; b &lt; c &gt; d &quot;e&quot; &#39;f&#39;</p><a href="https://x.test/?a=1&amp;b=2">x</a>`,
	],
	['unclosed list items', `<ul><li>a<li>b</ul>`],
]

const rejected: [string, string][] = [
	['img unquoted handler', `<img src=x onerror=${H}>`],
	['img quoted handler', `<img src="x" onerror="${H}">`],
	['img single-quoted handler', `<img src='x' onerror='${H}'>`],
	['a onclick', `<a href="https://x.test" onclick="${H}">x</a>`],
	['a javascript url', `<a href="javascript:${H}">x</a>`],
	['a unquoted handler', `<a href="https://x.test" onmouseover=${H}>x</a>`],
	['svg onload', `<svg onload="${H}"></svg>`],
	['iframe', `<iframe src="${EVIL}"></iframe>`],
	['p onclick', `<p onclick="${H}">x</p>`],
	['comment before img', `<!----><img src=x onerror=${H}>`],
	['style import', `<style>@import "${EVIL}"</style>`],
	['no space between attributes', `<a href="https://x.test"onmouseover="${H}">x</a>`],
	['link then img', `<a href="https://x.test">x</a><img src=x onerror=${H}>`],
	['gt in a title value', `<a href="https://x.test" title="a>b">x</a>`],
	['upper case img', `<IMG SRC=x ONERROR=${H}>`],
	['tab in tag', `<img\tsrc=x\tonerror=${H}>`],
	['newline between attributes', `<a\nhref="https://x.test"\nonmouseover="${H}">x</a>`],
	['backtick handler', `<a href="https://x.test" onclick=${H}>x</a>`],
	['cdata', `<![CDATA[<img src=x onerror=${H}>]]>`],
	['math', `<math><mi>x</mi></math>`],
	// What only a parser sees.
	['single-quoted href', `<a href='https://x.test'>x</a>`],
	['unquoted href', `<a href=https://x.test>x</a>`],
	[
		'duplicate attribute (first wins in the browser)',
		`<a href="https://ok.test" href="javascript:${H}">x</a>`,
	],
	['end tag with attributes', `<p>x</p onclick="${H}">`],
	['end tag with a slash', `<p>x</p/>`],
	['self-closing tag', `<p/>x`],
	['entity-hidden scheme', `<a href="&#104;ttps://x.test">x</a>`],
	['double-encoded entity', `<a href="https://x.test/?a=&amp;lt;">x</a>`],
	['comment', `<p>x</p><!-- c -->`],
	['bare less-than in text', `<p>a < b</p>`],
	['bare greater-than in text', `<p>a > b</p>`],
	['template', `<template><p>x</p></template>`],
	[
		'noscript with a payload',
		`<noscript><p title="</noscript><img src=x onerror=${H}>"></noscript>`,
	],
	['mutation: svg style comment', `<svg><style><!--</style><img src=x onerror="${H}">-->`],
	[
		'mutation: math annotation-xml',
		`<math><annotation-xml encoding="text/html"><img src=x onerror="${H}"></annotation-xml></math>`,
	],
	[
		'mutation: select and table foster parenting',
		`<table><img src=x onerror="${H}"><tr><td>x</table>`,
	],
	['mutation: form reparenting', `<table><form><input><tr><td><button formaction="${EVIL}">x`],
	[
		'mutation: xmp, noembed, plaintext',
		`<xmp><img src=x onerror="${H}"></xmp><noembed><img src=x onerror="${H}"></noembed><plaintext>`,
	],
	['class other than the two', `<span class="x">x</span>`],
	['id attribute', `<p id="x">x</p>`],
	['style attribute', `<p style="position:fixed">x</p>`],
	['href with spaces', `<a href="https://x.test/a b">x</a>`],
	['rel other than noopener noreferrer', `<a href="https://x.test" rel="opener">x</a>`],
	['target other than _blank', `<a href="https://x.test" target="_top">x</a>`],
	['ol start not a number', `<ol start="x"><li>a</li></ol>`],
	['attribute flood', `<p${Array.from({ length: 70 }, (_, i) => ` a${i}="v"`).join('')}>x</p>`],
]

describe('guide allowlist on the parse5 tree', () => {
	it.each(accepted)('accepts %s', (_name, html) => {
		expect(allowlistVerstoesse(html)).toEqual([])
	})
	it.each(rejected)('rejects %s', (_name, html) => {
		expect(allowlistVerstoesse(html).length).toBeGreaterThan(0)
	})
	it('names the offending tag', () => {
		expect(allowlistVerstoesse('<p><img src="x"></p>')).toContain('Tag <img>')
		expect(allowlistVerstoesse('<p onclick="x">a</p>')[0]).toMatch(/<p onclick="x">/)
	})
	it('is fast on input that makes a regular expression or the parser slow', () => {
		const inputs = [
			'<a '.repeat(50_000),
			'<a b="x" '.repeat(30_000),
			`<p${Array.from({ length: 30_000 }, (_, i) => ` a${i}="v"`).join('')}>x</p>`,
			'<p>'.repeat(100_000),
			'<!--'.repeat(100_000),
			'<a href="' + 'x'.repeat(400_000) + '">x</a>',
		]
		for (const html of inputs) {
			const start = performance.now()
			allowlistVerstoesse(html)
			expect(performance.now() - start).toBeLessThan(1500)
		}
	})
})

describe('existing guide files still pass', () => {
	const roots = [
		resolve(import.meta.dirname, '../content/built/server/board-content'),
		resolve(import.meta.dirname, '../../public/board-content'),
	]
	const files: string[] = []
	const find = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name)
			if (statSync(path).isDirectory()) find(path)
			else if (name === 'leitfaden.json' || name === 'leitfaden-oeffentlich.json') files.push(path)
		}
	}
	for (const root of roots) find(root)
	it('found guide files', () => {
		expect(files.length).toBeGreaterThan(0)
	})
	it.each(files.map((f) => [f.slice(f.indexOf('board-content')), f]))('%s', (_name, file) => {
		const guide = JSON.parse(readFileSync(file, 'utf8')) as {
			folien: { frameId: string; html: string }[]
		}
		for (const chapter of guide.folien) {
			expect(allowlistVerstoesse(chapter.html), chapter.frameId).toEqual([])
		}
	})
})
