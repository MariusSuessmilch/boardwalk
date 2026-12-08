// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { prepareVideo } from './video-prep'

afterEach(() => vi.useRealTimers())

describe('prepareVideo', () => {
	it('ohne Antwort des Browsers nach 3 s: Maß unbekannt, Object-URL freigegeben', async () => {
		vi.useFakeTimers()
		const create = vi.fn(() => 'blob:http://localhost/x')
		const revoke = vi.fn()
		vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }))
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
		const promise = prepareVideo(new Blob(['x']))
		vi.advanceTimersByTime(3000)
		await expect(promise).resolves.toEqual({ natural: null })
		expect(revoke).toHaveBeenCalledWith('blob:http://localhost/x')
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})
})
