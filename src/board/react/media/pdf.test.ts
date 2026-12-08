// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePdfPage } from './pdf'

const worker = vi.hoisted(() => ({ options: { workerSrc: '' } }))
vi.mock('./pdf-worker?worker&url', () => ({ default: '/assets/pdf-worker-test.js' }))
vi.mock('pdfjs-dist', () => ({
	GlobalWorkerOptions: worker.options,
	getDocument: () => ({
		promise: Promise.resolve({
			numPages: 3,
			destroy: () => Promise.resolve(),
			getPage: async () => ({
				getViewport: ({ scale }: { scale: number }) => ({
					width: 100 * scale,
					height: 100 * scale,
				}),
				render: () => ({ promise: Promise.resolve() }),
				cleanup: () => {},
			}),
		}),
	}),
}))

let created = 0
const revoked: string[] = []

beforeEach(() => {
	created = 0
	revoked.length = 0
	URL.createObjectURL = vi.fn(() => `blob:seite-${++created}`)
	URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url))
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
		{} as unknown as CanvasRenderingContext2D,
	)
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'])))
})

afterEach(() => {
	cleanup()
	vi.restoreAllMocks()
})

describe('usePdfPage', () => {
	it('gibt das angezeigte Seitenbild erst frei, wenn das nächste steht (und beim Entfernen)', async () => {
		const src = `/board/assets/k1/${'d'.repeat(64)}.pdf`
		const { result, rerender, unmount } = renderHook(({ page }) => usePdfPage(src, page, 800), {
			initialProps: { page: 1 },
		})
		await waitFor(() => expect(result.current.url).toBe('blob:seite-1'))

		// Blättern: Seite 1 bleibt sichtbar, bis Seite 2 gerendert ist, und muss bis dahin gültig bleiben.
		rerender({ page: 2 })
		expect(result.current.url).toBe('blob:seite-1')
		expect(revoked).not.toContain('blob:seite-1')
		await waitFor(() => expect(result.current.url).toBe('blob:seite-2'))
		expect(revoked).toContain('blob:seite-1')
		expect(revoked).not.toContain('blob:seite-2')

		act(() => unmount())
		expect(revoked).toContain('blob:seite-2')
	})

	it('lädt pdf.js mit echtem Worker (workerSrc), nicht als Fake-Worker im Hauptthread', async () => {
		const src = `/board/assets/k1/${'e'.repeat(64)}.pdf`
		const { result } = renderHook(() => usePdfPage(src, 1, 800))
		await waitFor(() => expect(result.current.url).toBeDefined())
		expect(worker.options.workerSrc).toBe('/assets/pdf-worker-test.js')
		expect((globalThis as { pdfjsWorker?: unknown }).pdfjsWorker).toBeUndefined()
	})

	it('wird die Quelle ungültig, verschwindet das alte Seitenbild', async () => {
		const src = `/board/assets/k1/${'f'.repeat(64)}.pdf`
		const { result, rerender } = renderHook(({ s }) => usePdfPage(s, 1, 800), {
			initialProps: { s: src },
		})
		await waitFor(() => expect(result.current.url).toBeDefined())
		rerender({ s: '' })
		expect(result.current.url).toBeUndefined()
		expect(result.current.pages).toBeUndefined()
	})
})
