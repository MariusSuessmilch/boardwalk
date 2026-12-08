import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetThemeSchriften, themeSchriften } from './theme-schriften'

const answer = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }))

beforeEach(() => {
	resetThemeSchriften()
	vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.unstubAllGlobals())

describe('theme fonts', () => {
	it('reads /theme/fonts.json once and maps the entries', async () => {
		const fetchMock = answer(
			JSON.stringify([{ family: 'F', weight: '400', url: '/theme/f.woff2' }]),
		)
		vi.stubGlobal('fetch', fetchMock)
		expect(await themeSchriften()).toEqual([
			{ familie: 'F', url: '/theme/f.woff2', gewicht: '400' },
		])
		await themeSchriften()
		expect(fetchMock).toHaveBeenCalledTimes(1)
		expect(fetchMock).toHaveBeenCalledWith('/theme/fonts.json')
	})

	it('counts a missing, empty or broken file as no theme fonts', async () => {
		vi.stubGlobal('fetch', answer('', 404))
		expect(await themeSchriften()).toEqual([])
		resetThemeSchriften()
		vi.stubGlobal('fetch', answer('[]'))
		expect(await themeSchriften()).toEqual([])
		resetThemeSchriften()
		vi.stubGlobal('fetch', answer('<!doctype html>'))
		expect(await themeSchriften()).toEqual([])
		resetThemeSchriften()
		vi.stubGlobal('fetch', answer('[{"family":"F","weight":"400","url":"https://x/y.woff2"}]'))
		expect(await themeSchriften()).toEqual([])
		expect(console.warn).toHaveBeenCalledTimes(2)
	})
})
