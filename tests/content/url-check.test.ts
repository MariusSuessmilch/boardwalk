import { describe, expect, it } from 'vitest'
import { checkUrl, type UrlSlot } from '../../server/content/url-check'

const ctx = { packPrefix: '/board-content/demo/' }
const rule = (url: string, slot: UrlSlot) => checkUrl(url, slot, ctx)?.rule

describe('link slot', () => {
	it.each([
		['https://example.org/a?b=1#c', undefined],
		['http://example.org', undefined],
		['mailto:a@example.org', undefined],
		['#abschnitt', undefined],
		['#', undefined],
		['/board-content/demo/docs/x-1.csv', undefined],
		['/board-content/demo/docs/x-1.pdf', undefined],
		['javascript:alert(1)', 'url-javascript'],
		['  JAVASCRIPT:alert(1)', 'url-javascript'],
		['\u0001javascript:alert(1)', 'url-javascript'],
		['jav\tascri\npt:alert(1)', 'url-javascript'],
		['vbscript:x', 'url-javascript'],
		['data:text/html,x', 'url-scheme-forbidden'],
		['ftp://example.org', 'url-scheme-forbidden'],
		['tel:+49', 'url-scheme-forbidden'],
		['//example.org', 'url-protocol-relative'],
		['\\\\example.org', 'url-protocol-relative'],
		['', 'url-empty'],
		['   ', 'url-empty'],
		['x.html', 'url-relative'],
		['?x=1', 'url-relative'],
		['#a b', 'url-fragment-invalid'],
		['#a"onclick=1', 'url-fragment-invalid'],
		['/board-content/demo/slides/a.html', 'url-pack-link-forbidden'],
		['/board-content/demo/interaktiv/a-1.html', 'url-pack-link-forbidden'],
		['/board-content/demo/docs/x.html', 'url-pack-link-forbidden'],
		['/board-content/demo/docs/x.svg', 'url-pack-link-forbidden'],
		['/board-content/other/docs/x.csv', 'url-outside-pack'],
		['https://exa mple.org', 'url-scheme-forbidden'],
		['https://example.org/"x', 'url-scheme-forbidden'],
	] as const)('%j', (url, expected) => {
		expect(rule(url, 'link')).toBe(expected)
	})
})

describe('image slot', () => {
	it.each([
		['/board-content/demo/assets/a.png', undefined],
		['/board-content/demo/assets/a%20b.png', undefined],
		['/board-content/demo/assets/a.svg#x', undefined],
		['data:image/png;base64,iVBORw0KGgo=', undefined],
		['data:image/jpeg;base64,/9j/4AAQ', undefined],
		['data:image/gif;base64,R0lGOD', undefined],
		['data:image/webp;base64,UklGR', undefined],
		['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', undefined],
		["data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E", undefined],
		['DATA:IMAGE/PNG;base64,AAAA', undefined],
		['data:text/html,x', 'url-data-forbidden'],
		['data:image/svg+xml,<svg onload=alert(1)>', 'url-data-forbidden'],
		['data:image/svg+xml;utf8,"x"', 'url-data-forbidden'],
		['data:image/x-icon;base64,AAAA', 'url-data-forbidden'],
		['data:,x', 'url-data-forbidden'],
		['https://example.org/a.png', 'url-external'],
		['http://example.org/a.png', 'url-external'],
		['//example.org/a.png', 'url-protocol-relative'],
		['a.png', 'url-relative'],
		['#x', 'url-fragment-invalid'],
		['/board-content/demo/assets/a.png?x=1', 'url-path-invalid'],
		['/board-content/demo/assets/../../a.png', 'path-dotdot'],
		['/board-content/demo/assets/%2e%2e/a.png', 'path-encoded-dot'],
		['/board-content/demo/assets%2fa.png', 'path-encoded-slash'],
		['/board-content/demo/assets/%zz.png', 'url-path-invalid'],
		['/board-content/demo/assets/a\\b.png', 'path-backslash'],
		['/board-content/demo/', 'path-empty'],
		['/board-content/demo', 'url-outside-pack'],
		['/board-content/demox/a.png', 'url-outside-pack'],
		['file:///etc/passwd', 'url-scheme-forbidden'],
		['javascript:alert(1)', 'url-javascript'],
	] as const)('%j', (url, expected) => {
		expect(rule(url, 'image')).toBe(expected)
	})

	it('has no pack when none is given', () => {
		expect(checkUrl('/board-content/demo/a.png', 'image', { packPrefix: null })?.rule).toBe(
			'url-outside-pack',
		)
	})

	it('returns the decoded pack path of an accepted reference', () => {
		expect(checkUrl('/board-content/demo/assets/a%20b.png#x', 'image', ctx)).toBeNull()
	})
})

describe('fragment slot', () => {
	it.each([
		['#a', undefined],
		['#a-b_c.d:e', undefined],
		['https://example.org/a.svg#a', 'url-not-fragment'],
		['/board-content/demo/assets/a.svg#a', 'url-not-fragment'],
		['a.svg#a', 'url-not-fragment'],
		['', 'url-empty'],
		['javascript:alert(1)', 'url-javascript'],
		['#a b', 'url-fragment-invalid'],
	] as const)('%j', (url, expected) => {
		expect(rule(url, 'fragment')).toBe(expected)
	})
})
