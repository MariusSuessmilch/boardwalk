import { describe, expect, it } from 'vitest'
import { checkInteractivePage } from '../../server/content/interactive-check'

const rules = (body: string) =>
	[
		...new Set(
			checkInteractivePage(`<!DOCTYPE html><html><body>${body}</body></html>`, 'i.html').map(
				(f) => f.rule,
			),
		),
	].sort()

describe('interactive page', () => {
	it.each([
		['external script', '<script src="https://evil.example/x.js"></script>', 'interactive-url'],
		['relative script', '<script src="x.js"></script>', 'interactive-url'],
		['stylesheet link', '<link rel="stylesheet" href="a.css">', 'interactive-element'],
		['base', '<base href="https://evil.example/">', 'interactive-element'],
		['iframe', '<iframe src="#x"></iframe>', 'interactive-element'],
		['object', '<object data="#x"></object>', 'interactive-element'],
		['embed', '<embed src="#x">', 'interactive-element'],
		['portal', '<portal src="#x"></portal>', 'interactive-element'],
		['meta refresh', '<meta http-equiv="Refresh" content="0;url=#x">', 'interactive-refresh'],
		['form action', '<form action="https://evil.example/"></form>', 'interactive-url'],
		[
			'svg use external',
			'<svg><use xlink:href="https://evil.example/x.svg#a"/></svg>',
			'interactive-url',
		],
		['srcset', '<img srcset="https://evil.example/x.png 1x">', 'interactive-url'],
		[
			'style url',
			'<div style="background:url(https://evil.example/x.png)"></div>',
			'interactive-url',
		],
		[
			'style escaped url',
			'<div style="background:\\75 rl(https://evil.example/x.png)"></div>',
			'interactive-url',
		],
		[
			'style element image-set',
			'<style>a{background:image-set("https://evil.example/x.png" 1x)}</style>',
			'interactive-url',
		],
		['style import', '<style>@import "https://evil.example/x.css";</style>', 'interactive-import'],
		[
			'noscript with link',
			'<noscript><link rel="stylesheet" href="x.css"></noscript>',
			'interactive-element',
		],
		['template with iframe', '<template><iframe></iframe></template>', 'interactive-element'],
		['svg iframe', '<svg><iframe></iframe></svg>', 'interactive-element'],
	])('rejects %s', (_n, body, rule) => {
		expect(rules(body)).toContain(rule)
	})

	it('allows a standalone page with scripts, fragments and data urls', () => {
		expect(
			rules(
				'<style>a{background:url(data:image/png;base64,AAAA)}</style><svg><use href="#a"/></svg><a href="#x">x</a><script>fetch("/x")</script><img src="">',
			),
		).toEqual([])
	})
})
