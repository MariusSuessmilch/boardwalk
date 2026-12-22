// @vitest-environment jsdom
/** Reload of an open board when its slides changed (new-slides.ts). */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	NEW_SLIDES_DELAY_MS,
	slideBeforeReload,
	useNewSlides,
	type NewSlidesInput,
} from './new-slides'

const reload = vi.fn()
const input = (more: Partial<NewSlidesInput> = {}): NewSlidesInput => ({
	room: 'k-1',
	shown: 'demo@1',
	current: 'demo@1',
	busy: false,
	frameId: 'frame:b',
	reload,
	...more,
})
const wait = () => act(() => vi.advanceTimersByTime(NEW_SLIDES_DELAY_MS + 1))

beforeEach(() => {
	vi.useFakeTimers()
	sessionStorage.clear()
	reload.mockClear()
})
afterEach(() => {
	cleanup()
	vi.useRealTimers()
})

describe('useNewSlides', () => {
	it('reloads once for a new version and returns to the slide', () => {
		const { result, rerender } = renderHook(useNewSlides, { initialProps: input() })
		wait()
		expect(result.current).toBe(false)
		rerender(input({ current: 'demo@2' }))
		expect(result.current).toBe(true)
		wait()
		expect(reload).toHaveBeenCalledTimes(1)
		expect(slideBeforeReload('k-2')).toBeNull()
		expect(slideBeforeReload('k-1')).toBe('frame:b')
		expect(slideBeforeReload('k-1')).toBeNull()
		// the page still shows the old version after the reload: no endless loop
		const again = renderHook(useNewSlides, { initialProps: input({ current: 'demo@2' }) })
		wait()
		expect(again.result.current).toBe(false)
		expect(reload).toHaveBeenCalledTimes(1)
	})
	it('waits while the person types or has unsaved changes', () => {
		const props = input({ current: 'demo@2', busy: true })
		const { rerender } = renderHook(useNewSlides, { initialProps: props })
		wait()
		expect(reload).not.toHaveBeenCalled()
		rerender({ ...props, busy: false })
		wait()
		expect(reload).toHaveBeenCalledTimes(1)
	})
	it('does nothing on a template, which has no version', () => {
		renderHook(useNewSlides, { initialProps: input({ shown: undefined, current: 'demo@2' }) })
		wait()
		expect(reload).not.toHaveBeenCalled()
	})
})
