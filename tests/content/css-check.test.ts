import { describe, expect, it } from 'vitest'
import { checkCss } from '../../server/content/css-check'

const PACK = '/board-content/demo/'

function rules(css: string, kind: 'stylesheet' | 'declarations' = 'stylesheet') {
	return [
		...new Set(checkCss(css, { file: 't.css', kind, packPrefix: PACK }).map((f) => f.rule)),
	].sort()
}

interface Vector {
	name: string
	css: string
	rule: string | string[]
	kind?: 'stylesheet' | 'declarations'
}

describe('rejected CSS', () => {
	const vectors: Vector[] = [
		// url()
		{
			name: 'external url unquoted',
			css: 'a{background:url(https://evil.example/x.png)}',
			rule: 'url-external',
		},
		{
			name: 'external url double quoted',
			css: 'a{background:url("https://evil.example/x.png")}',
			rule: 'url-external',
		},
		{
			name: 'external url single quoted',
			css: "a{background:url('https://evil.example/x.png')}",
			rule: 'url-external',
		},
		{
			name: 'external url with spaces',
			css: 'a{background:url(  https://evil.example/x.png  )}',
			rule: 'url-external',
		},
		{
			name: 'external url with spaces and quotes',
			css: 'a{background:url( "https://evil.example/x.png" )}',
			rule: 'url-external',
		},
		{
			name: 'url function in upper case',
			css: 'a{background:URL(https://evil.example/x.png)}',
			rule: 'url-external',
		},
		{
			name: 'url function mixed case',
			css: 'a{background:uRl(https://evil.example/x.png)}',
			rule: 'url-external',
		},
		{
			name: 'protocol-relative url',
			css: 'a{background:url(//evil.example/x.png)}',
			rule: 'url-protocol-relative',
		},
		{
			name: 'javascript url',
			css: 'a{background:url(javascript:alert(1))}',
			rule: 'url-javascript',
		},
		{
			name: 'javascript url quoted with tab',
			css: 'a{background:url("java\tscript:alert(1)")}',
			rule: 'url-javascript',
		},
		{
			name: 'data html url',
			css: 'a{background:url(data:text/html,x)}',
			rule: 'url-data-forbidden',
		},
		{ name: 'relative url', css: 'a{background:url(x.png)}', rule: 'url-relative' },
		{ name: 'empty url', css: 'a{background:url()}', rule: 'url-empty' },
		{ name: 'empty quoted url', css: 'a{background:url("")}', rule: 'url-empty' },
		{ name: 'url outside the pack', css: 'a{background:url(/auth/me)}', rule: 'url-outside-pack' },
		{
			name: 'url of another course',
			css: 'a{background:url(/board-content/other/x.png)}',
			rule: 'url-outside-pack',
		},
		{
			name: 'url traversal',
			css: 'a{background:url(/board-content/demo/../../auth/me)}',
			rule: 'path-dotdot',
		},
		{
			name: 'url encoded dot traversal',
			css: 'a{background:url(/board-content/demo/%2e%2e/x)}',
			rule: 'path-encoded-dot',
		},
		{
			name: 'url in cursor',
			css: 'a{cursor:url(https://evil.example/c.cur),auto}',
			rule: 'url-external',
		},
		{
			name: 'url in list-style-image',
			css: 'li{list-style-image:url(https://evil.example/c.png)}',
			rule: 'url-external',
		},
		{
			name: 'url in border-image',
			css: 'a{border-image:url(https://evil.example/c.png) 1}',
			rule: 'url-external',
		},
		{ name: 'url in mask', css: 'a{mask:url(https://evil.example/m.svg#a)}', rule: 'url-external' },
		{
			name: 'url in filter',
			css: 'a{filter:url(https://evil.example/f.svg#a)}',
			rule: 'url-external',
		},
		{
			name: 'url inside media block',
			css: '@media print{a{background:url(https://evil.example/x)}}',
			rule: 'url-external',
		},
		{
			name: 'url inside keyframes',
			css: '@keyframes k{from{background:url(https://evil.example/x)}}',
			rule: 'url-external',
		},
		{
			name: 'url inside nested rule',
			css: 'a{b{background:url(https://evil.example/x)}}',
			rule: 'url-external',
		},
		{
			name: 'url inside supports',
			css: '@supports (a:b){a{background:url(https://evil.example/x)}}',
			rule: 'url-external',
		},
		{
			name: 'url after unterminated comment',
			css: 'a{background:url(https://evil.example/x)}/*',
			rule: 'url-external',
		},
		// escapes
		{
			name: 'escaped u',
			css: 'a{background:\\75 rl(https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'escaped r',
			css: 'a{background:ur\\6c (https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'escaped l six digits',
			css: 'a{background:ur\\00006c(https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'escaped whole function name',
			css: 'a{background:\\75\\72\\6c (https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'escaped letter without hex',
			css: 'a{background:\\u\\r\\l(https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'escaped scheme in url',
			css: 'a{background:url(\\68ttps://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'escaped scheme in quoted url',
			css: 'a{background:url("\\68ttps://evil.example/x")}',
			rule: 'url-external',
		},
		{
			name: 'escaped javascript scheme',
			css: 'a{background:url(\\6a avascript:alert(1))}',
			rule: 'url-javascript',
		},
		// comments inside tokens
		{
			name: 'comment inside url token',
			css: 'a{background:u/**/rl(https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'comment inside url token, long',
			css: 'a{background:ur/* x */l(https://evil.example/x)}',
			rule: 'url-external',
		},
		{
			name: 'comment inside scheme (a relative url to a browser)',
			css: 'a{background:url(htt/**/ps://evil.example/x)}',
			rule: 'url-relative',
		},
		{
			name: 'comment inside expression',
			css: 'a{width:expr/**/ession(alert(1))}',
			rule: 'css-expression',
		},
		{ name: 'comment inside import', css: '@im/**/port "x.css";', rule: 'css-import' },
		// functions
		{ name: 'expression', css: 'a{width:expression(alert(1))}', rule: 'css-expression' },
		{ name: 'expression upper case', css: 'a{width:EXPRESSION(alert(1))}', rule: 'css-expression' },
		{
			name: 'expression with space',
			css: 'a{width:expression (alert(1))}',
			rule: 'css-expression',
		},
		{
			name: 'escaped expression',
			css: 'a{width:\\65 xpression(alert(1))}',
			rule: 'css-expression',
		},
		{
			name: 'image-set with string',
			css: "a{background:image-set('https://evil.example/x.png' 1x)}",
			rule: 'css-function-forbidden',
		},
		{
			name: 'image-set with url',
			css: 'a{background:image-set(url(https://evil.example/x.png) 1x)}',
			rule: ['css-function-forbidden', 'url-external'],
		},
		{
			name: 'webkit image-set',
			css: "a{background:-webkit-image-set('https://evil.example/x.png' 1x)}",
			rule: 'css-function-forbidden',
		},
		{
			name: 'cross-fade',
			css: 'a{background:cross-fade(url(https://evil.example/x.png),url(#a),50%)}',
			rule: ['css-function-forbidden', 'url-external'],
		},
		{ name: 'element()', css: 'a{background:-moz-element(#x)}', rule: 'css-function-forbidden' },
		{ name: 'paint()', css: 'a{background:paint(evil)}', rule: 'css-function-forbidden' },
		{
			name: 'src() function',
			css: 'a{background:src("https://evil.example/x.png")}',
			rule: 'css-function-forbidden',
		},
		{
			name: 'image() function',
			css: 'a{background:image("https://evil.example/x.png")}',
			rule: 'css-function-forbidden',
		},
		{
			name: 'attr() with url type',
			css: 'a{background:attr(data-x url)}',
			rule: 'css-function-forbidden',
		},
		// properties
		{ name: 'behavior', css: 'a{behavior:url(x.htc)}', rule: ['css-behavior', 'url-relative'] },
		{ name: 'behavior upper case', css: 'a{BEHAVIOR:url(#x)}', rule: 'css-behavior' },
		{ name: 'escaped behavior', css: 'a{\\62 ehavior:url(#x)}', rule: 'css-behavior' },
		{ name: 'ms behavior', css: 'a{-ms-behavior:url(#x)}', rule: 'css-behavior' },
		{
			name: 'moz-binding',
			css: 'a{-moz-binding:url(https://evil.example/x.xml#a)}',
			rule: ['css-binding', 'url-external'],
		},
		{ name: 'moz-binding with comment', css: 'a{-moz-bind/**/ing:url(#a)}', rule: 'css-binding' },
		// at-rules
		{ name: 'import string', css: '@import "https://evil.example/x.css";', rule: 'css-import' },
		{
			name: 'import url',
			css: '@import url(https://evil.example/x.css);',
			rule: ['css-import', 'url-external'],
		},
		{
			name: 'import url quoted',
			css: '@import url("https://evil.example/x.css") screen;',
			rule: ['css-import', 'url-external'],
		},
		{ name: 'import upper case', css: '@IMPORT "x.css";', rule: 'css-import' },
		{ name: 'import mixed case', css: '@ImPoRt "x.css";', rule: 'css-import' },
		{ name: 'import escaped i', css: '@\\69mport "x.css";', rule: 'css-import' },
		{ name: 'import escaped with space', css: '@\\69 mport "x.css";', rule: 'css-import' },
		{ name: 'import after rules', css: 'a{b:c}@import "x.css";', rule: 'css-import' },
		{ name: 'import inside media', css: '@media print{@import "x.css";}', rule: 'css-import' },
		{ name: 'import inside layer', css: '@layer a{@import "x.css";}', rule: 'css-import' },
		{
			name: 'import inside declarations',
			css: '@import url(https://evil.example/x.css)',
			rule: 'css-import',
			kind: 'declarations',
		},
		{
			name: 'import without semicolon at end',
			css: '@import "https://evil.example/x.css"',
			rule: 'css-import',
		},
		{
			name: 'import hidden after cdo',
			css: '<!-- @import "x.css";',
			rule: ['css-import', 'css-markup-in-text'],
		},
		{ name: 'font-face', css: '@font-face{font-family:x;src:local(x)}', rule: 'css-font-face' },
		{
			name: 'font-face with external source',
			css: '@font-face{font-family:x;src:url(https://evil.example/f.woff2)}',
			rule: ['css-font-face', 'url-external'],
		},
		{
			name: 'font-face with pack source',
			css: '@font-face{font-family:x;src:url(/board-content/demo/f.woff2)}',
			rule: 'css-font-face',
		},
		{ name: 'font-face upper case', css: '@FONT-FACE{font-family:x}', rule: 'css-font-face' },
		{
			name: 'namespace',
			css: '@namespace svg url(http://www.w3.org/2000/svg);',
			rule: ['css-namespace', 'url-external'],
		},
		{
			name: 'namespace string',
			css: '@namespace "http://www.w3.org/1999/xhtml";',
			rule: 'css-namespace',
		},
		{ name: 'charset', css: '@charset "utf-8";', rule: 'css-at-rule-forbidden' },
		{ name: 'page', css: '@page{margin:0}', rule: 'css-at-rule-forbidden' },
		{
			name: 'property',
			css: '@property --x{syntax:"<length>";inherits:false;initial-value:0px}',
			rule: ['css-at-rule-forbidden'],
		},
		{
			name: 'counter-style',
			css: '@counter-style x{system:cyclic;symbols:"a"}',
			rule: 'css-at-rule-forbidden',
		},
		{
			name: 'document',
			css: '@document url(https://evil.example/){a{b:c}}',
			rule: ['css-at-rule-forbidden', 'url-external'],
		},
		{
			name: 'moz-document',
			css: '@-moz-document url-prefix(){a{b:c}}',
			rule: 'css-at-rule-forbidden',
		},
		{
			name: 'webkit-keyframes',
			css: '@-webkit-keyframes k{from{a:b}}',
			rule: 'css-at-rule-forbidden',
		},
		{ name: 'unknown at-rule', css: '@evil{a{b:c}}', rule: 'css-at-rule-forbidden' },
		{ name: 'scope', css: '@scope (a){b{c:d}}', rule: 'css-at-rule-forbidden' },
		{ name: 'starting-style', css: '@starting-style{a{b:c}}', rule: 'css-at-rule-forbidden' },
		{
			name: 'view-transition',
			css: '@view-transition{navigation:auto}',
			rule: 'css-at-rule-forbidden',
		},
		// markup and control characters
		{
			name: 'closing style tag',
			css: 'a{b:c}</style><script>alert(1)</script>',
			rule: 'css-markup-in-text',
		},
		{ name: 'closing style tag upper case', css: 'a{b:c}</STYLE>', rule: 'css-markup-in-text' },
		{
			name: 'closing style tag inside string',
			css: 'a{content:"</style><img src=x onerror=alert(1)>"}',
			rule: 'css-markup-in-text',
		},
		{
			name: 'closing style tag inside comment',
			css: 'a{b:c}/* </style> */',
			rule: 'css-markup-in-text',
		},
		{ name: 'script open tag', css: 'a{b:c}<script>', rule: 'css-markup-in-text' },
		{ name: 'cdata opener', css: 'a{b:c}<![CDATA[', rule: 'css-markup-in-text' },
		{ name: 'html comment opener', css: '<!--', rule: 'css-markup-in-text' },
		{ name: 'NUL byte', css: 'a{b:c\u0000}', rule: 'css-control-character' },
	]
	it.each(vectors)('rejects $name', ({ css, rule, kind }) => {
		const found = rules(css, kind ?? 'stylesheet')
		for (const r of Array.isArray(rule) ? rule : [rule]) expect(found).toContain(r)
	})
})

describe('accepted CSS', () => {
	const accepted: [string, string][] = [
		['empty', ''],
		['plain rule', '.a{color:red;margin:0 auto}'],
		[
			'selectors with attribute and pseudo classes',
			'a[href^="https"]:not(.x)::after,.b{content:"\\203A";color:#000}',
		],
		['custom properties', ':root{--module-accent:#87cdcb}.a{color:var(--module-accent,#000)}'],
		['media', '@media (max-width:600px){.a{display:none}}'],
		['supports', '@supports (display:grid){.a{display:grid}}'],
		['keyframes', '@keyframes k{from{opacity:0}to{opacity:1}}'],
		['container', '@container (min-width:10px){.a{color:red}}'],
		['layer', '@layer base{.a{color:red}}'],
		['layer statement', '@layer base,theme;'],
		['fragment url', '.a{fill:url(#grad);marker-end:url("#arrow")}'],
		['pack url', '.a{background:url(/board-content/demo/assets/a.png)}'],
		['pack url with fragment', '.a{filter:url(/board-content/demo/assets/f.svg#a)}'],
		['pack url with encoded space', ".a{background:url('/board-content/demo/assets/a%20b.png')}"],
		['data image url', '.a{background:url(data:image/png;base64,iVBORw0KGgo=)}'],
		[
			'data svg url',
			'.a{background:url("data:image/svg+xml;utf8,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3C/svg%3E")}',
		],
		[
			'calc and gradients',
			'.a{width:calc(100% - 4px);background:linear-gradient(135deg,#fff 0%,rgba(0,0,0,.5) 100%)}',
		],
		['comments', '/* @import "x.css"; url(https://evil.example/x) */ .a{color:red}'],
		['inert markup-looking text', '/* <style> <img src=x> */ .a::after{content:"<b>"}'],
		['strings containing keywords', '.a::after{content:"@import url(x) expression( behavior"}'],
		['a rule named like a function in a string', '.a::before{content:"url(https://x)"}'],
		['important and vendor props', '.a{-webkit-line-clamp:3;color:red!important}'],
		['attr() for content', '.a::after{content:attr(data-label)}'],
		['nesting', '.a{.b{color:red}&:hover{color:blue}}'],
	]
	it.each(accepted)('accepts %s', (_name, css) => {
		expect(checkCss(css, { file: 't.css', kind: 'stylesheet', packPrefix: PACK })).toEqual([])
	})

	it('accepts declarations without a rule', () => {
		expect(
			checkCss('color:red;background:url(#a);--x:1', {
				file: 't',
				kind: 'declarations',
				packPrefix: PACK,
			}),
		).toEqual([])
	})
})

describe('findings', () => {
	it('carry file, line and detail', () => {
		const f = checkCss('a{b:c}\n\n@import "x.css";', {
			file: 'slides/x.html',
			line: 10,
			kind: 'stylesheet',
			packPrefix: PACK,
		})
		expect(f[0]).toMatchObject({ rule: 'css-import', file: 'slides/x.html', line: 12 })
		expect(f[0].detail).toContain('@import')
	})

	it('does not accept a pack url when no pack prefix is given', () => {
		const f = checkCss('a{background:url(/board-content/demo/a.png)}', {
			file: 't',
			kind: 'stylesheet',
			packPrefix: null,
		})
		expect(f.map((x) => x.rule)).toContain('url-outside-pack')
	})
})
