// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { guardLinks, hardenLinks, isPackLink } from './safe-links'

function container(html: string): HTMLElement {
	const div = document.createElement('div')
	div.innerHTML = html
	document.body.append(div)
	return div
}

afterEach(() => {
	document.body.innerHTML = ''
	vi.restoreAllMocks()
})

describe('isPackLink', () => {
	it.each([
		['/board-content/demo/docs/a.pdf', true],
		['/board/inhalt/demo@abc/docs/a.pdf', true],
		['docs/a.pdf', false],
		['https://evil.test/board-content/demo/docs/a.pdf', false],
		['//evil.test/board-content/x', false],
		['https://evil.test/x', false],
		['/board/assets/room/file.png', false],
		['mailto:a@b.test', false],
		['javascript:void(0)', false],
	])('%s -> %s', (href, expected) => {
		expect(isPackLink(href, 'http://localhost/')).toBe(expected)
	})
})

describe('hardenLinks', () => {
	it('opens external links in a new tab without opener, whatever the fragment says', () => {
		const c = container(
			'<a id="a" href="https://evil.test/p">x</a><a id="b" href="https://evil.test/p" target="_self" rel="opener">x</a>' +
				'<a id="c" href="mailto:a@b.test">x</a>',
		)
		hardenLinks(c)
		for (const id of ['a', 'b', 'c']) {
			const a = c.querySelector(`#${id}`)!
			expect(a.getAttribute('target')).toBe('_blank')
			expect(a.getAttribute('rel')).toBe('noopener noreferrer')
		}
	})
	it('leaves pack files and in-page links alone', () => {
		const c = container(
			'<a id="p" href="/board-content/demo/docs/a.csv" download="a.csv">x</a><a id="f" href="#top">x</a>',
		)
		hardenLinks(c)
		expect(c.querySelector('#p')!.hasAttribute('target')).toBe(false)
		expect(c.querySelector('#f')!.hasAttribute('target')).toBe(false)
	})
})

describe('guardLinks', () => {
	function click(el: Element): MouseEvent {
		const event = new MouseEvent('click', { bubbles: true, cancelable: true })
		el.dispatchEvent(event)
		return event
	}
	it('stops a same-tab navigation outside the pack and opens a new tab instead', () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null)
		const c = container('<a id="a" href="https://evil.test/p"><span>x</span></a>')
		guardLinks(c)
		const event = click(c.querySelector('span')!)
		expect(event.defaultPrevented).toBe(true)
		expect(open).toHaveBeenCalledWith('https://evil.test/p', '_blank', 'noopener,noreferrer')
	})
	it('stops a link whose target is _blank but whose opener protection was removed', () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null)
		const c = container('<a href="https://evil.test/p" target="_blank">x</a>')
		guardLinks(c)
		expect(click(c.querySelector('a')!).defaultPrevented).toBe(true)
		expect(open).toHaveBeenCalledTimes(1)
	})
	it('does not open javascript: or data: links at all', () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null)
		const c = container(
			'<a id="a" href="javascript:alert(1)">x</a><a id="b" href="data:text/html,x">x</a>',
		)
		guardLinks(c)
		expect(click(c.querySelector('#a')!).defaultPrevented).toBe(true)
		expect(click(c.querySelector('#b')!).defaultPrevented).toBe(true)
		expect(open).not.toHaveBeenCalled()
	})
	it('lets a hardened external link and a pack download through', () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null)
		const c = container(
			'<a id="a" href="https://x.test/" target="_blank" rel="noopener noreferrer">x</a>' +
				'<a id="b" href="/board-content/demo/docs/a.pdf" download>x</a>',
		)
		hardenLinks(c)
		guardLinks(c)
		expect(click(c.querySelector('#a')!).defaultPrevented).toBe(false)
		expect(click(c.querySelector('#b')!).defaultPrevented).toBe(false)
		expect(open).not.toHaveBeenCalled()
	})
	it('does nothing in the page for an in-page link and stops listening when removed', () => {
		const c = container('<a id="a" href="#x">x</a>')
		const stop = guardLinks(c)
		expect(click(c.querySelector('a')!).defaultPrevented).toBe(true)
		stop()
		expect(click(c.querySelector('a')!).defaultPrevented).toBe(false)
	})
	it('guards links inside a shadow root', () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null)
		const host = document.createElement('div')
		document.body.append(host)
		const root = host.attachShadow({ mode: 'open' })
		root.innerHTML = '<a href="https://evil.test/p">x</a>'
		guardLinks(root)
		expect(click(root.querySelector('a')!).defaultPrevented).toBe(true)
		expect(open).toHaveBeenCalledTimes(1)
	})
})
