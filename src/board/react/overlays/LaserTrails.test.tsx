// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LASER_MAX_AGE_MS } from '../../sync'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import { LaserTrails } from './LaserTrails'

const noop = () => {}
const fakeContext = new Proxy({}, { get: () => noop, set: () => true })

beforeEach(() => {
	vi.useFakeTimers()
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
		setTimeout(() => cb(performance.now()), 16),
	)
	vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
		fakeContext as unknown as CanvasRenderingContext2D,
	)
	vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(1440)
	vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(900)
})

afterEach(() => {
	cleanup()
	vi.useRealTimers()
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

describe('LaserTrails', () => {
	it('Canvas nur in Bildgröße, solange es eine Spur gibt; sonst 0 × 0', () => {
		const { editor } = setup('trainer')
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<LaserTrails />
			</BoardEditorProvider>,
		)
		const canvas = container.querySelector('canvas.board-laser') as HTMLCanvasElement
		act(() => vi.advanceTimersByTime(50))
		expect([canvas.width, canvas.height]).toEqual([0, 0])

		act(() => editor.addLaserPoint({ x: 10, y: 10 }))
		act(() => vi.advanceTimersByTime(20))
		expect(canvas.width).toBe(1440 * (window.devicePixelRatio || 1))
		expect(canvas.height).toBe(900 * (window.devicePixelRatio || 1))

		act(() => vi.advanceTimersByTime(LASER_MAX_AGE_MS + 100))
		expect([canvas.width, canvas.height]).toEqual([0, 0])
	})
})
