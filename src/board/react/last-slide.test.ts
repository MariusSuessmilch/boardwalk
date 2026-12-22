// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { lastSlide, useLastSlide } from './last-slide'

describe('last slide of this tab', () => {
	beforeEach(() => sessionStorage.clear())

	it('is kept per board and follows the person', () => {
		expect(lastSlide('k-1')).toBeNull()
		const { rerender } = renderHook(({ frame }) => useLastSlide('k-1', frame), {
			initialProps: { frame: 'frame:a' as string | null },
		})
		expect(lastSlide('k-1')).toBe('frame:a')
		rerender({ frame: 'frame:b' })
		// the overview is no slide: the last one stays
		rerender({ frame: null })
		expect(lastSlide('k-1')).toBe('frame:b')
		expect(lastSlide('k-2')).toBeNull()
	})

	it('ignores a value it cannot read', () => {
		sessionStorage.setItem('board-last-slide', '{')
		expect(lastSlide('k-1')).toBeNull()
	})
})
