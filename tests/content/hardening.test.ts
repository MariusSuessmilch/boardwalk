/**
 * Content check hardening (red team findings): a slide must not style the shadow host or leave its box, links may not
 * carry credentials or download from outside the pack, one element may not carry a flood of attributes, a file may not
 * produce an unbounded report, and a check has a time budget.
 */
import { describe, expect, it } from 'vitest'
import { checkCss } from '../../server/content/css-check'
import { checkFragment } from '../../server/content/fragment-check'

const PACK = '/board-content/demo/'
const css = (text: string, kind: 'stylesheet' | 'declarations' = 'stylesheet') =>
	[...new Set(checkCss(text, { file: 't.css', kind, packPrefix: PACK }).map((f) => f.rule))].sort()
const frag = (html: string, extra: { maxMs?: number } = {}) =>
	checkFragment(html, { file: 'slides/x.html', course: 'demo', ...extra })
const fragRules = (html: string) => [...new Set(frag(html).findings.map((f) => f.rule))].sort()

describe('shadow host and box escape in CSS', () => {
	const hostVectors: [string, string, string][] = [
		[
			':host important override',
			':host{overflow:visible!important;pointer-events:auto!important}',
			'css-host-selector',
		],
		[':host with function', ':host(.a){color:red}', 'css-host-selector'],
		[':host-context', ':host-context(body){color:red}', 'css-host-selector'],
		[':host in a selector list', 'a,:host{color:red}', 'css-host-selector'],
		[':host with upper case', ':HOST{color:red}', 'css-host-selector'],
		[':host with an escape', ':\\68 ost{color:red}', 'css-host-selector'],
		[':host with a comment inside the name', ':ho/**/st{color:red}', 'css-host-selector'],
		[':host inside @media', '@media (min-width:0){:host{overflow:visible}}', 'css-host-selector'],
		['::part()', '::part(x){color:red}', 'css-part-selector'],
		['::part() with a comment', '::pa/**/rt(x){color:red}', 'css-part-selector'],
		['::slotted()', '::slotted(a){color:red}', 'css-slotted-selector'],
		['position fixed', 'a{position:fixed;inset:0}', 'css-position-fixed'],
		['position fixed important', 'a{position:fixed!important}', 'css-position-fixed'],
		['position fixed upper case', 'a{POSITION: FIXED}', 'css-position-fixed'],
		['position fixed with an escape', 'a{position:\\66 ixed}', 'css-position-fixed'],
		['position fixed in keyframes', '@keyframes k{to{position:fixed}}', 'css-position-fixed'],
		['position from var()', 'a{position:var(--p)}', 'css-position-fixed'],
		['position sticky', 'a{position:sticky;top:0}', 'css-position-sticky'],
		['position -webkit-sticky', 'a{position:-webkit-sticky}', 'css-position-sticky'],
	]
	it.each(hostVectors)('rejects %s', (_name, text, rule) => {
		expect(css(text)).toContain(rule)
	})
	it('rejects position fixed and sticky in a style attribute', () => {
		expect(css('position:fixed;top:0', 'declarations')).toContain('css-position-fixed')
		expect(css('position:sticky', 'declarations')).toContain('css-position-sticky')
	})
	it.each([
		[':host{--brand:#123;--gap:4px}'],
		[':host { --a: calc(1px + 2px); /* c */ --b: "x;y" }'],
		['@media (min-width:0){:host{--a:1}}'],
		[':host,:host{--a:1}'],
		[':host{}'],
	])('accepts what the import writes for :root: %s', (text) => {
		expect(css(text)).toEqual([])
	})
	it.each([
		[':host{--a:1;overflow:visible}'],
		[':host{--a:1;color:red}'],
		[':host{color:red;--a:1}'],
		[':host{--a:1;;position:absolute}'],
		[':host,a{--a:1;width:5px}'],
		[':host{--a:1;a{color:red}}'],
		[':host .x{--a:1}'],
		['a:host{--a:1}'],
		['a>:host{--a:1}'],
		[':not(:host){--a:1}'],
		['::host{--a:1}'],
	])('rejects :host with more than custom properties: %s', (text) => {
		expect(css(text)).toContain('css-host-selector')
	})
	it('keeps what slides legitimately use', () => {
		expect(
			css(
				'.a{position:absolute;inset:0;overflow:hidden;pointer-events:none} .b{position:relative} ' +
					'.host{color:red} .c::before{content:":host"} .d{content:"position:fixed"} #part{x:y}',
			),
		).toEqual([])
		expect(css('position:absolute;left:3px', 'declarations')).toEqual([])
	})
	it('names what to write instead', () => {
		const detail = checkCss(':host{color:red}', { file: 't', packPrefix: null })[0].detail
		expect(detail).toMatch(/own elements/)
		expect(checkCss('a{position:fixed}', { file: 't', packPrefix: null })[0].detail).toMatch(
			/absolute/,
		)
	})
	it('is found in a style element and a style attribute of a fragment', () => {
		expect(fragRules('<style>:host{overflow:visible!important}</style>')).toContain(
			'css-host-selector',
		)
		expect(fragRules('<div style="position:fixed;inset:0">x</div>')).toContain('css-position-fixed')
	})
})

describe('top layer is out of reach', () => {
	it.each([
		['popover attribute', '<div popover="manual">x</div>', 'attribute-not-allowed'],
		['popover without value', '<div popover>x</div>', 'attribute-not-allowed'],
		['popovertarget', '<button popovertarget="p">x</button>', 'attribute-not-allowed'],
		['dialog element', '<dialog open>x</dialog>', 'element-not-allowed'],
		[
			'dialog in svg foreignObject',
			'<svg><foreignObject><dialog open></dialog></foreignObject></svg>',
			'element-not-allowed',
		],
		[
			'fullscreen attribute on an iframe',
			'<iframe allowfullscreen src="/x"></iframe>',
			'attribute-not-allowed',
		],
	])('rejects %s', (_name, html, rule) => {
		expect(fragRules(html)).toContain(rule)
	})
})

describe('link rules', () => {
	it.each([
		['credentials', '<a href="https://u:p@host.test/x">x</a>', 'url-userinfo'],
		['user name only', '<a href="https://user@host.test/x">x</a>', 'url-userinfo'],
		['credentials and tabs', '<a href="https://u\t:p@host.test/x">x</a>', 'url-userinfo'],
		[
			'download on an external link',
			'<a href="https://host.test/f.pdf" download>x</a>',
			'link-download-external',
		],
		[
			'download with a name on an external link',
			'<a href="https://host.test/f.pdf" download="f.pdf">x</a>',
			'link-download-external',
		],
		[
			'download on a mail link',
			'<a href="mailto:a@b.test" download>x</a>',
			'link-download-external',
		],
		['download on a fragment link', '<a href="#x" download>x</a>', 'link-download-external'],
		['download without href', '<a download>x</a>', 'link-download-external'],
		[
			'target _self',
			'<a href="https://host.test/" target="_self">x</a>',
			'attribute-value-invalid',
		],
		['target _top', '<a href="https://host.test/" target="_top">x</a>', 'attribute-value-invalid'],
		[
			'target _parent',
			'<a href="https://host.test/" target="_parent">x</a>',
			'attribute-value-invalid',
		],
		['named target', '<a href="https://host.test/" target="x">x</a>', 'attribute-value-invalid'],
		[
			'target on a pack link',
			'<a href="/board-content/demo/docs/x.pdf" target="_top">x</a>',
			'attribute-value-invalid',
		],
	])('rejects %s', (_name, html, rule) => {
		expect(fragRules(html)).toContain(rule)
	})
	it.each([
		['external link', '<a href="https://host.test/x">x</a>'],
		[
			'external link in a new tab',
			'<a href="https://host.test/x" target="_blank" rel="noopener noreferrer">x</a>',
		],
		['download of a pack file', '<a href="/board-content/demo/docs/x.pdf" download="x.pdf">x</a>'],
		['at sign in the path', '<a href="https://host.test/a@b">x</a>'],
		['at sign in the query', '<a href="https://host.test/?m=a@b">x</a>'],
		['mail link', '<a href="mailto:a@b.test">x</a>'],
	])('accepts %s', (_name, html) => {
		expect(frag(html).findings).toEqual([])
	})
})

describe('caps', () => {
	it('rejects an element with more than 64 attributes, and still reports it quickly', () => {
		const attrs = Array.from({ length: 65 }, (_, i) => ` data-a${i}="v"`).join('')
		expect(fragRules(`<div${attrs}></div>`)).toContain('attributes-too-many')
	})
	it('accepts 64 attributes', () => {
		const attrs = Array.from({ length: 64 }, (_, i) => ` data-a${i}="v"`).join('')
		expect(frag(`<div${attrs}></div>`).findings).toEqual([])
	})
	it('counts attributes in a tag with quoted values that contain tag-like text', () => {
		const attrs = Array.from({ length: 70 }, (_, i) => ` data-a${i}="<b c d e>"`).join('')
		expect(fragRules(`<div${attrs}></div>`)).toContain('attributes-too-many')
	})
	it('ends a file with one "too-many-findings" after 100 findings', () => {
		const html = '<script>1</script>'.repeat(500)
		const result = frag(html)
		expect(result.findings.length).toBe(101)
		expect(result.findings[100].rule).toBe('too-many-findings')
	})
	it('does the same for CSS', () => {
		const findings = checkCss('a{x:expression(1)}'.repeat(500), { file: 't', packPrefix: null })
		expect(findings.length).toBe(101)
		expect(findings[100].rule).toBe('too-many-findings')
	})
	it('rejects more tags than any allowed number of elements can produce, before parsing', () => {
		const result = frag('<!--x-->'.repeat(60_000))
		expect(result.findings.map((f) => f.rule)).toContain('fragment-too-many-tags')
	})
})

describe('line numbers', () => {
	it('are right for CSS findings after many lines', () => {
		const text = 'a{color:red}\n'.repeat(1000) + 'b{background:url(https://x.test/a.png)}\n'
		const findings = checkCss(text, { file: 't', packPrefix: null })
		expect(findings[0].line).toBe(1001)
	})
	it('honour the first line of the CSS', () => {
		const findings = checkCss('\n\na{x:expression(1)}', { file: 't', packPrefix: null, line: 10 })
		expect(findings[0].line).toBe(12)
	})
})

describe('time budget', () => {
	it('ends the check with a time-budget finding when maxMs is spent', () => {
		const html = '<p>x</p>'.repeat(15_000)
		const result = frag(html, { maxMs: 0 })
		expect(result.findings.map((f) => f.rule)).toContain('time-budget')
	})
	it('stops CSS between tokens', () => {
		const findings = checkCss('a{b:c}'.repeat(50_000), { file: 't', packPrefix: null, maxMs: 0 })
		expect(findings.map((f) => f.rule)).toContain('time-budget')
	})
	it('does not trip on ordinary input', () => {
		expect(frag('<p>x</p>'.repeat(100)).findings).toEqual([])
	})
})

describe('module state', () => {
	it('gives the same answer twice and in any order', () => {
		const bad = '<style>:host{color:red}</style>'
		const good = '<p>ok</p>'
		const a1 = frag(bad).findings
		frag(good)
		const a2 = frag(bad).findings
		expect(a2).toEqual(a1)
		expect(frag(good).findings).toEqual([])
	})
})
