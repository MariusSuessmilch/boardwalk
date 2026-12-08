// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import type { ContentSchrift } from '../content/types'
import { installModulSchriften, modulSchriften } from './modul-schriften'

const FONTS: ContentSchrift[] = [
	{ familie: 'Atkinson Hyperlegible Next', url: '/fonts-ofl/a-400.woff2', gewicht: '400' },
]

afterEach(() => {
	for (const el of document.head.querySelectorAll('style[data-modul-schriften]')) el.remove()
})

describe('module fonts in the page', () => {
	it('puts the @font-face rules into the head while installed and offers them to interactive areas', () => {
		const remove = installModulSchriften(FONTS)
		const style = document.head.querySelector('style[data-modul-schriften]')
		expect(style?.textContent).toContain('font-family: "Atkinson Hyperlegible Next"')
		expect(style?.textContent).toContain('src: url("/fonts-ofl/a-400.woff2")')
		expect(modulSchriften()).toBe(FONTS)
		remove()
		expect(document.head.querySelector('style[data-modul-schriften]')).toBeNull()
		expect(modulSchriften()).toEqual([])
	})

	it('installs nothing for a module without own fonts (the board keeps DIN)', () => {
		installModulSchriften(undefined)()
		installModulSchriften([])()
		expect(document.head.querySelector('style[data-modul-schriften]')).toBeNull()
		expect(modulSchriften()).toEqual([])
	})
})
