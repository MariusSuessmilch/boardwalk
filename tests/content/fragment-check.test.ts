/**
 * Attack vectors against the slide fragment check. Every vector has a name; `rule` is the rule that must be reported.
 * `mustPass` vectors are legitimate and must produce no findings (and a stable serialisation).
 */
import { describe, expect, it } from 'vitest'
import { checkFragment } from '../../server/content/fragment-check'

const COURSE = 'demo'
const IMG = '/board-content/demo/assets/a.png'

function run(html: string) {
	return checkFragment(html, { file: 'slides/x.html', course: COURSE })
}
const rules = (html: string) => [...new Set(run(html).findings.map((f) => f.rule))].sort()

interface Vector {
	name: string
	html: string
	/** Rules that must all be among the findings. */
	rule: string | string[]
}

function table(title: string, vectors: Vector[]) {
	describe(title, () => {
		it.each(vectors)('rejects $name', ({ html, rule }) => {
			const found = rules(html)
			for (const r of Array.isArray(rule) ? rule : [rule]) expect(found).toContain(r)
		})
	})
}

table('script execution', [
	{ name: 'script element', html: '<div><script>alert(1)</script></div>', rule: 'element-script' },
	{ name: 'script with odd casing', html: '<ScRiPt>alert(1)</sCrIpT>', rule: 'element-script' },
	{
		name: 'script src',
		html: '<script src="/board-content/demo/x.js"></script>',
		rule: 'element-script',
	},
	{
		name: 'script inside svg',
		html: '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>',
		rule: 'element-script',
	},
	{
		name: 'script inside svg with href',
		html: '<svg><script href="data:,alert(1)"></script></svg>',
		rule: 'element-script',
	},
	{
		name: 'script inside foreignObject',
		html: '<svg><foreignObject><script>alert(1)</script></foreignObject></svg>',
		rule: 'element-script',
	},
	{
		name: 'script inside template',
		html: '<template><script>alert(1)</script></template>',
		rule: ['element-template', 'element-script'],
	},
	{
		name: 'script foster-parented out of a table',
		html: '<table><script>alert(1)</script></table>',
		rule: 'element-script',
	},
	{
		name: 'script after a closed style',
		html: '<style>a{content:"</style><script>alert(1)</script>"}</style>',
		rule: 'element-script',
	},
	{
		name: 'math namespace with xlink href',
		html: '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
		rule: 'element-namespace',
	},
	{
		name: 'math namespace confusion (mglyph, style)',
		html: '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;/mglyph&gt;&lt;img&Tab;src=1&Tab;onerror=alert(1)&gt;">',
		rule: 'element-namespace',
	},
	{
		name: 'form/math namespace confusion',
		html: '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
		rule: ['element-form', 'element-namespace'],
	},
	{
		name: 'noscript with attribute breakout',
		html: '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
		rule: ['element-raw-text', 'attribute-event-handler'],
	},
	{
		name: 'iframe srcdoc',
		html: '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
		rule: 'element-embed',
	},
	{
		name: 'iframe src',
		html: '<iframe src="https://evil.example/"></iframe>',
		rule: 'element-embed',
	},
	{
		name: 'object data',
		html: '<object data="javascript:alert(1)"></object>',
		rule: 'element-embed',
	},
	{ name: 'embed', html: '<embed src="x.swf">', rule: 'element-embed' },
	{ name: 'applet', html: '<applet code="x"></applet>', rule: 'element-embed' },
	{ name: 'link rel=import', html: '<link rel="import" href="x.html">', rule: 'element-document' },
	{
		name: 'link rel=stylesheet',
		html: '<link rel="stylesheet" href="//evil.example/x.css">',
		rule: 'element-document',
	},
	{ name: 'base', html: '<base href="https://evil.example/">', rule: 'element-document' },
	{
		name: 'meta refresh',
		html: '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
		rule: 'element-document',
	},
	{
		name: 'form action',
		html: '<form action="javascript:alert(1)"><input></form>',
		rule: ['element-form', 'attribute-forbidden'],
	},
	{
		name: 'button formaction',
		html: '<button formaction="javascript:alert(1)">x</button>',
		rule: 'attribute-forbidden',
	},
	{ name: 'input', html: '<input value="x">', rule: 'element-form' },
	{ name: 'textarea', html: '<textarea></textarea>', rule: 'element-form' },
	{ name: 'select', html: '<select><option>x</option></select>', rule: 'element-form' },
	{
		name: 'xmp raw text',
		html: '<xmp><img src=x onerror=alert(1)></xmp>',
		rule: 'element-raw-text',
	},
	{ name: 'plaintext', html: '<plaintext><img src=x onerror=alert(1)>', rule: 'element-raw-text' },
	{
		name: 'noembed',
		html: '<noembed><img src=x onerror=alert(1)></noembed>',
		rule: 'element-raw-text',
	},
	{
		name: 'noframes',
		html: '<noframes><img src=x onerror=alert(1)></noframes>',
		rule: 'element-raw-text',
	},
	{ name: 'listing', html: '<listing>x</listing>', rule: 'element-not-allowed' },
	{ name: 'title in html', html: '<title>x</title>', rule: ['element-document'] },
	{ name: 'dialog', html: '<dialog open>x</dialog>', rule: 'element-not-allowed' },
	{
		name: 'video with poster',
		html: '<video poster="x.png"></video>',
		rule: 'element-not-allowed',
	},
	{ name: 'audio', html: '<audio src="x"></audio>', rule: 'element-not-allowed' },
	{ name: 'portal', html: '<portal src="x"></portal>', rule: 'element-not-allowed' },
	{ name: 'custom element', html: '<x-evil></x-evil>', rule: 'element-not-allowed' },
])

table('event handlers', [
	{ name: 'onclick', html: '<div onclick="alert(1)">x</div>', rule: 'attribute-event-handler' },
	{
		name: 'onerror on img',
		html: `<img src="${IMG}" onerror="alert(1)">`,
		rule: 'attribute-event-handler',
	},
	{ name: 'onload on svg', html: '<svg onload="alert(1)"></svg>', rule: 'attribute-event-handler' },
	{
		name: 'onbegin on svg animation',
		html: '<svg><animate onbegin="alert(1)" attributeName="x"></animate></svg>',
		rule: ['attribute-event-handler', 'element-svg-animation'],
	},
	{
		name: 'onbegin on svg set',
		html: '<svg><set onbegin=alert(1)></set></svg>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'odd casing OnClick',
		html: '<div OnClick="alert(1)">x</div>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'upper casing ONERROR',
		html: '<img SRC=x ONERROR=alert(1)>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'tab before name',
		html: '<div\tonclick="alert(1)">x</div>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'newline before name',
		html: '<div\nonclick="alert(1)">x</div>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'slash separator',
		html: '<img/onerror=alert(1) src=x>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'slash separator on p',
		html: '<p/onmouseover=alert(1)>x</p>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'unquoted value with spaces around equals',
		html: '<div onclick = alert(1)>x</div>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'onfocus with autofocus',
		html: '<div onfocus="alert(1)" autofocus tabindex="0">x</div>',
		rule: ['attribute-event-handler', 'attribute-not-allowed'],
	},
	{
		name: 'NUL inside the handler name',
		html: '<div on\u0000click="alert(1)">x</div>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'onclick on svg element',
		html: '<svg><rect width="1" height="1" onclick="alert(1)"></rect></svg>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'onclick inside foreignObject',
		html: '<svg><foreignObject><div onclick="alert(1)">x</div></foreignObject></svg>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'onanimationstart with style',
		html: '<div onanimationstart=alert(1)>x</div>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'quote in attribute name',
		html: '<div data-a"b="1">x</div>',
		rule: 'attribute-name-invalid',
	},
	{
		name: 'equals sign in attribute name',
		html: '<div =x="1">x</div>',
		rule: 'attribute-name-invalid',
	},
])

table('URLs', [
	{
		name: 'javascript in a href',
		html: '<a href="javascript:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript upper case',
		html: '<a href="JAVASCRIPT:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript mixed case',
		html: '<a href="JaVaScRiPt:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with decimal entity',
		html: '<a href="&#106;avascript:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with hex entity',
		html: '<a href="&#x6A;avascript:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with entity colon',
		html: '<a href="javascript&colon;alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with tab in scheme',
		html: '<a href="java&Tab;script:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with newline in scheme',
		html: '<a href="java&NewLine;script:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with literal tab and newline',
		html: '<a href="jav\ta\nscript:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with leading control character',
		html: '<a href="&#1;javascript:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript with leading space',
		html: '<a href="   javascript:alert(1)">x</a>',
		rule: 'url-javascript',
	},
	{ name: 'vbscript', html: '<a href="vbscript:msgbox(1)">x</a>', rule: 'url-javascript' },
	{
		name: 'javascript in use xlink:href',
		html: '<svg><use xlink:href="javascript:alert(1)"></use></svg>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript in use href',
		html: '<svg><use href="javascript:alert(1)"></use></svg>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript in image xlink:href',
		html: '<svg><image xlink:href="javascript:alert(1)"></image></svg>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript in image href',
		html: '<svg><image href="javascript:alert(1)"></image></svg>',
		rule: 'url-javascript',
	},
	{
		name: 'javascript in a inside svg',
		html: '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'data:text/html in a href',
		html: '<a href="data:text/html,<script>alert(1)</script>">x</a>',
		rule: 'url-scheme-forbidden',
	},
	{
		name: 'data:text/html base64 in a href',
		html: '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
		rule: 'url-scheme-forbidden',
	},
	{
		name: 'data:image/svg+xml in a href',
		html: '<a href="data:image/svg+xml,%3Csvg%20onload=alert(1)%3E">x</a>',
		rule: 'url-scheme-forbidden',
	},
	{
		name: 'data:text/html in img src',
		html: '<img src="data:text/html,<script>alert(1)</script>">',
		rule: 'url-data-forbidden',
	},
	{
		name: 'data:text/html in svg image',
		html: '<svg><image href="data:text/html,x"></image></svg>',
		rule: 'url-data-forbidden',
	},
	{ name: 'file scheme', html: '<a href="file:///etc/passwd">x</a>', rule: 'url-scheme-forbidden' },
	{ name: 'blob scheme', html: '<a href="blob:https://x/y">x</a>', rule: 'url-scheme-forbidden' },
	{
		name: 'protocol-relative a',
		html: '<a href="//evil.example/x">x</a>',
		rule: 'url-protocol-relative',
	},
	{
		name: 'protocol-relative img',
		html: '<img src="//evil.example/x.png">',
		rule: 'url-protocol-relative',
	},
	{
		name: 'backslash protocol-relative',
		html: '<img src="\\\\evil.example/x.png">',
		rule: 'url-protocol-relative',
	},
	{
		name: 'mixed slash protocol-relative',
		html: '<img src="/\\evil.example/x.png">',
		rule: 'url-protocol-relative',
	},
	{
		name: 'external http img',
		html: '<img src="http://evil.example/x.png">',
		rule: 'url-external',
	},
	{
		name: 'external https img',
		html: '<img src="https://evil.example/x.png">',
		rule: 'url-external',
	},
	{
		name: 'external https svg image',
		html: '<svg><image href="https://evil.example/x.png"></image></svg>',
		rule: 'url-external',
	},
	{
		name: 'a href with http scheme but no host',
		html: '<a href="http:evil.example">x</a>',
		rule: 'url-scheme-forbidden',
	},
	{
		name: 'a href with backslashes after scheme',
		html: '<a href="https:\\\\evil.example">x</a>',
		rule: 'url-scheme-forbidden',
	},
	{ name: 'empty a href', html: '<a href="">x</a>', rule: 'url-empty' },
	{ name: 'relative img', html: '<img src="x.png">', rule: 'url-relative' },
	{ name: 'dot relative img', html: '<img src="./x.png">', rule: 'url-relative' },
	{ name: 'parent relative img', html: '<img src="../x.png">', rule: 'url-relative' },
	{
		name: 'foreign course',
		html: '<img src="/board-content/other/assets/a.png">',
		rule: 'url-outside-pack',
	},
	{ name: 'app endpoint as image', html: '<img src="/auth/me">', rule: 'url-outside-pack' },
	{
		name: 'uploaded board asset',
		html: '<img src="/board/assets/001/x.png">',
		rule: 'url-outside-pack',
	},
	{
		name: 'traversal out of the pack',
		html: '<img src="/board-content/demo/../../auth/me">',
		rule: 'path-dotdot',
	},
	{
		name: 'encoded traversal out of the pack',
		html: '<img src="/board-content/demo/%2e%2e/%2e%2e/auth/me">',
		rule: 'path-encoded-dot',
	},
	{
		name: 'encoded slash in pack path',
		html: '<img src="/board-content/demo/assets%2f..%2fx.png">',
		rule: 'path-encoded-slash',
	},
	{
		name: 'query string in pack path',
		html: `<img src="${IMG}?x=1">`,
		rule: 'url-path-invalid',
	},
	{
		name: 'a href to an interactive page of the pack',
		html: '<a href="/board-content/demo/interaktiv/x-1.html">x</a>',
		rule: 'url-pack-link-forbidden',
	},
	{
		name: 'a href to a slide fragment of the pack',
		html: '<a href="/board-content/demo/slides/x.html">x</a>',
		rule: 'url-pack-link-forbidden',
	},
	{
		name: 'a href to an svg asset of the pack',
		html: '<a href="/board-content/demo/assets/x.svg">x</a>',
		rule: 'url-pack-link-forbidden',
	},
	{
		name: 'a target _top',
		html: '<a href="#x" target="_top">x</a>',
		rule: 'attribute-value-invalid',
	},
	{
		name: 'a rel with other tokens',
		html: '<a href="#x" rel="opener">x</a>',
		rule: 'attribute-value-invalid',
	},
	{
		name: 'ping',
		html: '<a href="#x" ping="https://evil.example/p">x</a>',
		rule: 'attribute-forbidden',
	},
	{
		name: 'srcset',
		html: '<img src="' + IMG + '" srcset="http://evil.example/x.png 1x">',
		rule: 'attribute-forbidden',
	},
	{ name: 'sizes', html: `<img src="${IMG}" sizes="100vw">`, rule: 'attribute-not-allowed' },
	{
		name: 'background attribute',
		html: '<table><tr><td background="http://evil.example/x.png">x</td></tr></table>',
		rule: 'attribute-forbidden',
	},
	{
		name: 'poster',
		html: '<div poster="http://evil.example/x.png">x</div>',
		rule: 'attribute-forbidden',
	},
	{
		name: 'action',
		html: '<div action="http://evil.example/x">x</div>',
		rule: 'attribute-forbidden',
	},
	{
		name: 'formaction on div',
		html: '<div formaction="javascript:alert(1)">x</div>',
		rule: 'attribute-forbidden',
	},
	{ name: 'srcdoc on div', html: '<div srcdoc="x">x</div>', rule: 'attribute-forbidden' },
	{
		name: 'data attribute on object-like',
		html: '<img src="' + IMG + '" lowsrc="x">',
		rule: 'attribute-not-allowed',
	},
	{
		name: 'xml:base',
		html: '<svg xml:base="https://evil.example/"></svg>',
		rule: 'attribute-not-allowed',
	},
	{
		name: 'xmlns on svg with a foreign namespace',
		html: '<svg xmlns="http://www.w3.org/1999/xhtml"></svg>',
		rule: 'attribute-value-invalid',
	},
	{
		name: 'on-prefixed attribute with prefix',
		html: '<svg><rect xlink:onload="alert(1)"></rect></svg>',
		rule: 'attribute-event-handler',
	},
])

table('SVG', [
	{
		name: 'animate targeting href',
		html: '<svg><a><animate attributeName="href" values="javascript:alert(1)"></animate><text>x</text></a></svg>',
		rule: 'element-svg-animation',
	},
	{
		name: 'set targeting href',
		html: '<svg><a><set attributeName="href" to="javascript:alert(1)"></set><text>x</text></a></svg>',
		rule: 'element-svg-animation',
	},
	{
		name: 'set on use',
		html: '<svg><use href="#a"><set attributeName="href" to="data:image/svg+xml,x"></set></use></svg>',
		rule: 'element-svg-animation',
	},
	{
		name: 'animateTransform',
		html: '<svg><animateTransform></animateTransform></svg>',
		rule: 'element-svg-animation',
	},
	{
		name: 'animateMotion',
		html: '<svg><animateMotion></animateMotion></svg>',
		rule: 'element-svg-animation',
	},
	{ name: 'discard', html: '<svg><discard></discard></svg>', rule: 'element-svg-animation' },
	{
		name: 'use with external file',
		html: '<svg><use href="https://evil.example/x.svg#a"></use></svg>',
		rule: 'url-not-fragment',
	},
	{
		name: 'use with pack file',
		html: '<svg><use href="/board-content/demo/assets/x.svg#a"></use></svg>',
		rule: 'url-not-fragment',
	},
	{
		name: 'use with relative file',
		html: '<svg><use xlink:href="x.svg#a"></use></svg>',
		rule: 'url-not-fragment',
	},
	{
		name: 'use with data url',
		html: '<svg><use href="data:image/svg+xml,%3Csvg%20id=%22a%22%3E%3C/svg%3E#a"></use></svg>',
		rule: 'url-not-fragment',
	},
	{
		name: 'style in svg with external url',
		html: '<svg><style>.a{fill:url(https://evil.example/x.svg#a)}</style></svg>',
		rule: 'url-external',
	},
	{
		name: 'style in svg with import',
		html: '<svg><style>@import url(https://evil.example/x.css);</style></svg>',
		rule: 'css-import',
	},
	{
		name: 'style in svg with element child',
		html: '<svg><style><img src=x onerror=alert(1)></style></svg>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'style in svg with escaped markup',
		html: '<svg><style>&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;</style></svg>',
		rule: 'css-markup-in-text',
	},
	{
		name: 'title in svg with element child',
		html: '<svg><title><style><img src=x onerror=alert(1)></style></title></svg>',
		rule: 'svg-text-only',
	},
	{
		name: 'desc in svg with element child',
		html: '<svg><desc><b>x</b></desc></svg>',
		rule: 'svg-text-only',
	},
	{
		name: 'foreignObject with script',
		html: '<svg><foreignObject><script>alert(1)</script></foreignObject></svg>',
		rule: 'element-script',
	},
	{
		name: 'foreignObject with iframe',
		html: '<svg><foreignObject><iframe src="https://evil.example"></iframe></foreignObject></svg>',
		rule: 'element-embed',
	},
	{
		name: 'foreignObject with form',
		html: '<svg><foreignObject><form action="https://evil.example"><input></form></foreignObject></svg>',
		rule: 'element-form',
	},
	{
		name: 'foreignObject with external image',
		html: '<svg><foreignObject><img src="https://evil.example/x.png"></foreignObject></svg>',
		rule: 'url-external',
	},
	{
		name: 'paint attribute with external url',
		html: '<svg><rect width="1" height="1" fill="url(https://evil.example/x.svg#a)"></rect></svg>',
		rule: 'url-external',
	},
	{
		name: 'marker attribute with external url',
		html: '<svg><line x1="0" y1="0" x2="1" y2="1" marker-end="url(//evil.example/x.svg#m)"></line></svg>',
		rule: 'url-protocol-relative',
	},
	{
		name: 'clip-path attribute with javascript url',
		html: '<svg><g clip-path="url(javascript:alert(1))"></g></svg>',
		rule: 'url-javascript',
	},
	{
		name: 'filter element',
		html: '<svg><filter id="f"><feImage href="https://evil.example/x.png"></feImage></filter></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'pattern element',
		html: '<svg><pattern id="p"></pattern></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'svg a element',
		html: '<svg><a href="#x"><text>x</text></a></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'svg handler element',
		html: '<svg><handler></handler></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'svg listener element',
		html: '<svg><listener></listener></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'svg element name with prefix',
		html: '<svg><svg:script xmlns:svg="http://www.w3.org/2000/svg">alert(1)</svg:script></svg>',
		rule: 'element-not-allowed',
	},
	{
		name: 'xmlns:xlink with a foreign namespace',
		html: '<svg xmlns:xlink="javascript:alert(1)"></svg>',
		rule: 'attribute-value-invalid',
	},
])

table('CSS reached through markup', [
	{
		name: 'style attribute with javascript url',
		html: '<div style="background:url(javascript:alert(1))">x</div>',
		rule: 'url-javascript',
	},
	{
		name: 'style attribute with external url',
		html: '<div style="background:url(https://evil.example/x.png)">x</div>',
		rule: 'url-external',
	},
	{
		name: 'style attribute with quoted external url',
		html: '<div style="background:url(\'https://evil.example/x.png\')">x</div>',
		rule: 'url-external',
	},
	{
		name: 'style attribute with escaped url function',
		html: '<div style="background:\\75 rl(https://evil.example/x.png)">x</div>',
		rule: 'url-external',
	},
	{
		name: 'style attribute with escaped url function without space',
		html: '<div style="background:\\000075rl(https://evil.example/x.png)">x</div>',
		rule: 'url-external',
	},
	{
		name: 'style attribute with comment inside url token',
		html: '<div style="background:u/**/rl(https://evil.example/x.png)">x</div>',
		rule: 'url-external',
	},
	{
		name: 'style attribute with escaped scheme inside url',
		html: '<div style="background:url(\\68ttps://evil.example/x.png)">x</div>',
		rule: 'url-external',
	},
	{
		name: 'style attribute with image-set',
		html: '<div style="background:image-set(\'https://evil.example/x.png\' 1x)">x</div>',
		rule: 'css-function-forbidden',
	},
	{
		name: 'style attribute with prefixed image-set',
		html: '<div style="background:-webkit-image-set(url(https://evil.example/x.png) 1x)">x</div>',
		rule: ['css-function-forbidden', 'url-external'],
	},
	{
		name: 'style attribute with expression',
		html: '<div style="width:expression(alert(1))">x</div>',
		rule: 'css-expression',
	},
	{
		name: 'style attribute with comment inside expression',
		html: '<div style="width:expr/**/ession(alert(1))">x</div>',
		rule: 'css-expression',
	},
	{
		name: 'style attribute with escaped expression',
		html: '<div style="width:\\65 xpression(alert(1))">x</div>',
		rule: 'css-expression',
	},
	{
		name: 'style attribute with behavior',
		html: '<div style="behavior:url(x.htc)">x</div>',
		rule: ['css-behavior', 'url-relative'],
	},
	{
		name: 'style attribute with escaped behavior',
		html: '<div style="\\62 ehavior:url(#x)">x</div>',
		rule: 'css-behavior',
	},
	{
		name: 'style attribute with moz-binding',
		html: '<div style="-moz-binding:url(https://evil.example/x.xml#a)">x</div>',
		rule: ['css-binding', 'url-external'],
	},
	{
		name: 'style attribute with import',
		html: '<div style="@import url(https://evil.example/x.css)">x</div>',
		rule: 'css-import',
	},
	{
		name: 'style attribute with markup',
		html: '<div style="a:b;</style><img src=x onerror=alert(1)>">x</div>',
		rule: 'css-markup-in-text',
	},
	{
		name: 'style element with import string',
		html: '<style>@import "https://evil.example/x.css";</style>',
		rule: 'css-import',
	},
	{
		name: 'style element with import url',
		html: '<style>@import url(https://evil.example/x.css);</style>',
		rule: ['css-import', 'url-external'],
	},
	{
		name: 'style element with upper case import',
		html: '<style>@IMPORT "x.css";</style>',
		rule: 'css-import',
	},
	{
		name: 'style element with escaped import',
		html: '<style>@\\69mport "x.css";</style>',
		rule: 'css-import',
	},
	{
		name: 'style element with comment inside import',
		html: '<style>@im/**/port "x.css";</style>',
		rule: 'css-import',
	},
	{
		name: 'style element with font-face and external source',
		html: '<style>@font-face{font-family:x;src:url(https://evil.example/f.woff2)}</style>',
		rule: ['css-font-face', 'url-external'],
	},
	{
		name: 'style element with namespace',
		html: '<style>@namespace svg url(http://www.w3.org/2000/svg);</style>',
		rule: ['css-namespace', 'url-external'],
	},
	{
		name: 'style element with charset',
		html: '<style>@charset "utf-8";</style>',
		rule: 'css-at-rule-forbidden',
	},
	{
		name: 'style element with page',
		html: '<style>@page{margin:0}</style>',
		rule: 'css-at-rule-forbidden',
	},
	{
		name: 'style element with moz-document',
		html: '<style>@-moz-document url-prefix(){a{color:red}}</style>',
		rule: 'css-at-rule-forbidden',
	},
	{
		name: 'style element with unknown at-rule',
		html: '<style>@evil{a{color:red}}</style>',
		rule: 'css-at-rule-forbidden',
	},
	{
		name: 'at-rule nested in an allowed one',
		html: '<style>@media print{@import "x.css";}</style>',
		rule: 'css-import',
	},
	{
		name: 'style element with script text',
		html: '<style>a{b:c}<!--</style><img src=x onerror=alert(1)>',
		rule: ['css-markup-in-text', 'attribute-event-handler'],
	},
	{
		name: 'style with comment opener hiding an external url',
		html: '<style>a{background:url(https://evil.example/x.png)}/*</style>',
		rule: 'url-external',
	},
	{
		name: 'style with relative url',
		html: '<style>a{background:url(x.png)}</style>',
		rule: 'url-relative',
	},
	{
		name: 'style with pack file of another course',
		html: '<style>a{background:url(/board-content/other/assets/x.png)}</style>',
		rule: 'url-outside-pack',
	},
	{
		name: 'style with data html url',
		html: '<style>a{background:url("data:text/html,x")}</style>',
		rule: 'url-data-forbidden',
	},
	{
		name: 'style with cursor url',
		html: '<style>a{cursor:url(https://evil.example/c.cur),auto}</style>',
		rule: 'url-external',
	},
	{
		name: 'style with content url',
		html: '<style>a::after{content:url(https://evil.example/c.png)}</style>',
		rule: 'url-external',
	},
])

table('parser differentials judged on the built tree', [
	{
		name: 'comment swallowing in svg style',
		html: '<svg><style><!--</style><img src onerror=alert(1)>',
		rule: 'svg-text-only',
	},
	{
		name: 'classic svg p style breakout',
		html: '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
		rule: ['attribute-event-handler'],
	},
	{
		name: 'table foster parenting of a handler element',
		html: '<table><div onclick="alert(1)">x</div></table>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'table foster parenting of an svg',
		html: '<table><svg onload="alert(1)"></svg></table>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'comment closed by bang',
		html: '<!-- --!><img src=x onerror=alert(1)> -->',
		rule: 'attribute-event-handler',
	},
	{
		name: 'abruptly closed empty comment',
		html: '<!--><img src=x onerror=alert(1)>-->',
		rule: 'attribute-event-handler',
	},
	{
		name: 'conditional comment with markup',
		html: '<!--[if IE]><img src=x onerror=alert(1)><![endif]-->',
		rule: 'comment-markup',
	},
	{
		name: 'downlevel-revealed conditional comment',
		html: '<!--[if !IE]><!--><img src=x onerror=alert(1)><!--<![endif]-->',
		rule: 'attribute-event-handler',
	},
	{
		name: 'bogus comment from a question mark followed by a handler',
		html: '<?xml-stylesheet href="javascript:alert(1)"?><img src=x onerror=alert(1)>',
		rule: 'attribute-event-handler',
	},
	{
		name: 'cdata in html namespace',
		html: '<![CDATA[<img src=x onerror=alert(1)>]]>',
		rule: 'comment-markup',
	},
	{
		name: 'select with nested markup',
		html: '<select><style><img src=x onerror=alert(1)></style></select>',
		rule: 'element-form',
	},
	{
		name: 'nested forms',
		html: '<form><div><form action="javascript:alert(1)"></form></div></form>',
		rule: 'element-form',
	},
	{
		name: 'depth bomb',
		html: '<div>'.repeat(5000),
		rule: 'fragment-too-deep',
	},
	{
		name: 'element count bomb',
		html: '<i></i>'.repeat(20001),
		rule: 'fragment-too-many-elements',
	},
	{
		name: 'size bomb',
		html: '<p>' + 'x'.repeat(600 * 1024) + '</p>',
		rule: 'fragment-too-large',
	},
])

describe('trees that differ from what a naive reader expects', () => {
	it('drops an unterminated tag at the end of input and stores none of it', () => {
		const r = run('<div>ok</div><img src="' + IMG + '" onerror="alert(1)"')
		expect(r.findings).toEqual([])
		expect(r.serialized).not.toContain('onerror')
		expect(r.serialized).toBe('<div>ok</div>')
	})

	it('keeps a handler-like text inside an attribute value as data, not as an attribute', () => {
		const r = run('<div title="x onclick=alert(1)">y</div>')
		expect(r.findings).toEqual([])
		expect(r.serialized).toBe('<div title="x onclick=alert(1)">y</div>')
	})

	it('treats a handler-like string in text as text', () => {
		const r = run('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
		expect(r.findings).toEqual([])
		expect(r.serialized).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
	})

	it('parses in a div context: html, head and body tags vanish, they cannot smuggle attributes', () => {
		const r = run(
			'<html onclick="alert(1)"><head onmouseover="alert(1)"></head><body onload="alert(1)"><p>x</p></body></html>',
		)
		expect(r.findings).toEqual([])
		expect(r.serialized).toBe('<p>x</p>')
	})

	it('serialises nothing for a table row outside a table, as the browser does', () => {
		const r = run('<tr onclick="alert(1)"><td>x</td></tr>')
		expect(r.findings).toEqual([])
		expect(r.serialized).not.toContain('onclick')
	})
})

describe('raw text that only looks like markup', () => {
	it('keeps markup-looking text inside an html style element as inert text', () => {
		const html = '<style>/* <style> <img src=x onerror=alert(1)> */a{b:c}</style>'
		const r = run(html)
		expect(r.findings).toEqual([])
		expect(r.serialized).toBe(html)
	})

	it('allows a comment with an arrow', () => {
		expect(run('<!-- PLAN -> ACT --><p>x</p>').findings).toEqual([])
	})
})

describe('positive cases', () => {
	const positives: [string, string][] = [
		[
			'minimal slide',
			'<style>.folie{width:1600px;height:900px}</style><div class="folie" lang="de"><h1>Titel</h1><p>Text <b>fett</b></p></div>',
		],
		[
			'quiz still image',
			'<div class="folie"><section data-quiz="1" style="position:absolute;left:260px;top:77px;width:1080px;height:746px;background:#fff"></section></div>',
		],
		[
			'copy text field',
			'<div class="folie"><pre class="code" data-miro="code" data-miro-titel="Prompt" data-kopiertext="1">Hallo</pre></div>',
		],
		[
			'copy button',
			'<div class="folie"><button type="button" class="kopieren" aria-label="Kopieren">Kopieren</button></div>',
		],
		[
			'download link to a doc of the pack',
			'<div class="folie"><a href="/board-content/demo/docs/x-1.csv" download="kunden.csv" class="d">CSV</a></div>',
		],
		[
			'external link',
			'<div class="folie"><a data-miro="link" href="https://example.org/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Link</a></div>',
		],
		['mail link', '<a href="mailto:a@example.org">Mail</a>'],
		['fragment link', '<a href="#abschnitt">Weiter</a>'],
		[
			'interactive start button',
			'<div class="folie"><div data-interaktiv="1" data-interaktiv-titel="Spiel"><img src="' +
				IMG +
				'" alt=""><button type="button" data-interaktiv-start>Spielen</button></div></div>',
		],
		[
			'image with pack path',
			`<img class="logo" src="${IMG}" alt="Logo" width="10" height="10" loading="lazy" decoding="async">`,
		],
		['image with data url', '<img src="data:image/png;base64,iVBORw0KGgo=" alt="">'],
		['svg data url image', '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="">'],
		[
			'svg diagram with gradients, mask and markers',
			`<svg viewBox="0 0 400 200" width="400" height="200" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" role="img" aria-label="Diagramm">
<title>Diagramm</title><desc>Beschreibung</desc>
<defs>
<linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#87cdcb"/><stop offset="1" stop-color="#db73a6" stop-opacity=".5"/></linearGradient>
<radialGradient id="g2" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>
<marker id="m1" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto" markerUnits="strokeWidth"><path d="M0 0L8 4L0 8z" fill="#212121"/></marker>
<mask id="mk" x="0" y="0" width="1" height="1" maskUnits="objectBoundingBox"><rect width="400" height="200" fill="url(#g2)"/></mask>
<clipPath id="cp"><circle cx="50" cy="50" r="40"/></clipPath>
<symbol id="sym" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></symbol>
<style>.t{font:700 14px sans-serif;fill:url(#g1)}@media print{.t{fill:#000}}</style>
</defs>
<rect width="400" height="200" rx="8" fill="url(#g1)" mask="url(#mk)"/>
<line x1="10" y1="10" x2="100" y2="10" stroke="#212121" stroke-width="2" marker-end="url(#m1)"/>
<g clip-path="url(#cp)"><use href="#sym" x="10" y="10" width="20" height="20"/></g>
<text x="20" y="150" class="t" text-anchor="middle"><tspan dy="2">Hallo</tspan></text>
<image href="${IMG}" x="0" y="0" width="10" height="10"/>
<foreignObject x="0" y="0" width="100" height="40"><div xmlns="http://www.w3.org/1999/xhtml" class="x">Text</div></foreignObject>
</svg>`,
		],
		[
			'table',
			'<table class="t"><thead><tr><th>A</th></tr></thead><tbody><tr><td colspan="2">x</td></tr></tbody></table>',
		],
		['plain comment', '<!-- Eyebrow --><p>x</p>'],
		['entities in text', '<p>a &amp; b &lt; c &nbsp; d</p>'],
		[
			'css with url fragments and keyframes',
			'<style>@keyframes k{from{opacity:0}to{opacity:1}}@supports (display:grid){.a{display:grid}}@layer base{.b{color:red}}@container (min-width:10px){.c{color:red}}.d{filter:url(#f);background:url(' +
				IMG +
				')}.e::after{content:"\\203A"}</style>',
		],
		[
			'css custom properties',
			'<div style="--module-accent:#87cdcb;color:var(--module-accent)">x</div>',
		],
		[
			'nested table and lists',
			'<ul class="l"><li>a<ol start="3"><li>b</li></ol></li></ul><dl><dt>x</dt><dd>y</dd></dl>',
		],
	]

	it.each(positives)('accepts %s', (_name, html) => {
		const r = run(html)
		expect(r.findings).toEqual([])
	})

	it.each(positives)('serialisation of %s is stable and passes again', (_name, html) => {
		const first = run(html)
		const second = run(first.serialized)
		expect(second.findings).toEqual([])
		expect(second.serialized).toBe(first.serialized)
	})

	it('collects the markers of the fragment', () => {
		const r = run(
			'<div data-kopiertext="1"></div><div data-kopiertext="2"></div><div data-interaktiv="1"></div><section data-quiz="1"></section><div data-video="1"></div>',
		)
		expect(r.markers).toEqual({ kopiertext: [1, 2], interaktiv: [1], quiz: [1], video: [1] })
	})

	it('collects the pack files that the fragment refers to, decoded', () => {
		const r = run(
			`<img src="${IMG}"><img src="/board-content/demo/assets/a%20b.png"><svg><image href="${IMG}"/></svg><style>.a{background:url('/board-content/demo/assets/c.png')}</style><div style="background:url(/board-content/demo/assets/d.png)"></div>`,
		)
		expect(r.refs.sort()).toEqual(
			['assets/a b.png', 'assets/a.png', 'assets/c.png', 'assets/d.png'].sort(),
		)
	})
})

describe('findings', () => {
	it('carry rule, file, line and detail', () => {
		const r = checkFragment('<div>\n<p>x</p>\n<script>1</script></div>', {
			file: 'slides/a.html',
			course: 'demo',
		})
		const f = r.findings.find((x) => x.rule === 'element-script')
		expect(f).toMatchObject({ rule: 'element-script', file: 'slides/a.html', line: 3 })
		expect(f?.detail).toContain('script')
	})

	it('never modifies markup: the input is not changed and rejected markup is not repaired', () => {
		const html = '<div onclick="alert(1)">x</div>'
		const r = run(html)
		expect(r.findings.length).toBeGreaterThan(0)
		expect(html).toBe('<div onclick="alert(1)">x</div>')
	})

	it('judges both scripting modes: noscript content is checked as the parser reads it without scripting', () => {
		expect(rules('<noscript><img src=x onerror=alert(1)></noscript>')).toEqual(
			expect.arrayContaining(['element-raw-text', 'attribute-event-handler']),
		)
	})
})
