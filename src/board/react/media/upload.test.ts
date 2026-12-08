import { describe, expect, it, vi } from 'vitest'
import { ladeHoch, UploadError } from './upload'

const ASSET = `/board/assets/k1/${'a'.repeat(64)}.csv`

/** Schein-XMLHttpRequest: sammelt, was gesendet wird, und antwortet auf Abruf. */
class FakeXhr {
	method = ''
	url = ''
	headers: Record<string, string> = {}
	body: unknown
	status = 0
	responseText = ''
	responseHeaders: Record<string, string> = {}
	upload: { onprogress: ((e: unknown) => void) | null } = { onprogress: null }
	onload: (() => void) | null = null
	onerror: (() => void) | null = null
	ontimeout: (() => void) | null = null
	onabort: (() => void) | null = null
	open(method: string, url: string) {
		this.method = method
		this.url = url
	}
	setRequestHeader(k: string, v: string) {
		this.headers[k] = v
	}
	getResponseHeader(k: string) {
		return this.responseHeaders[k] ?? null
	}
	send(body: unknown) {
		this.body = body
	}
	abort() {
		this.onabort?.()
	}
	progress(loaded: number, total: number) {
		this.upload.onprogress?.({ lengthComputable: true, loaded, total })
	}
	answer(status: number, body: unknown, headers: Record<string, string> = {}) {
		this.status = status
		this.responseText = typeof body === 'string' ? body : JSON.stringify(body)
		this.responseHeaders = headers
		this.onload?.()
	}
}

function start(opts: Partial<Parameters<typeof ladeHoch>[1]> = {}, size = 10) {
	const xhr = new FakeXhr()
	const blob = new Blob([new Uint8Array(size)])
	const promise = ladeHoch(blob, {
		endung: 'csv',
		name: 'liste.csv',
		xhr: () => xhr as unknown as XMLHttpRequest,
		...opts,
	})
	return { xhr, promise }
}

describe('ladeHoch', () => {
	it('sendet an ?endung= (und ?raum=) roh als octet-stream und meldet den Fortschritt', async () => {
		const onProgress = vi.fn()
		const { xhr, promise } = start({ raum: 'k-2026-11-19-trail-3f9a1c', onProgress })
		expect(xhr.method).toBe('POST')
		expect(xhr.url).toBe('/board/assets?endung=csv&raum=k-2026-11-19-trail-3f9a1c')
		expect(xhr.headers['Content-Type']).toBe('application/octet-stream')
		xhr.progress(5, 10)
		xhr.answer(201, { url: ASSET, bytes: 10 })
		await expect(promise).resolves.toEqual({ url: ASSET, bytes: 10 })
		expect(onProgress.mock.calls.map((c) => c[0])).toEqual([0.5, 1])
	})

	it('ohne raum nur ?endung=', () => {
		expect(start().xhr.url).toBe('/board/assets?endung=csv')
	})

	it('413 zu-gross mit Grenze → Text mit „höchstens 50 MB“', async () => {
		const { xhr, promise } = start({ endung: 'mp4', name: 'film.mp4' })
		xhr.answer(413, { error: 'x', grund: 'zu-gross', grenzeBytes: 50 * 1024 * 1024 })
		await expect(promise).rejects.toThrow(/höchstens 50 MB/)
	})

	it('415 inhalt-passt-nicht bei .csv nennt „CSV UTF-8“', async () => {
		const { xhr, promise } = start()
		xhr.answer(415, { error: 'x', grund: 'inhalt-passt-nicht' })
		await expect(promise).rejects.toThrow(/CSV UTF-8/)
	})

	it('429 mit Retry-After 90 → „in 2 Minuten“', async () => {
		const { xhr, promise } = start()
		xhr.answer(429, { error: 'x', grund: 'zu-viele' }, { 'Retry-After': '90' })
		await expect(promise).rejects.toThrow(/in 2 Minuten/)
	})

	it('Netzfehler → „konnte nicht hochgeladen werden“', async () => {
		const { xhr, promise } = start()
		xhr.onerror?.()
		const err = await promise.catch((e: unknown) => e)
		expect(err).toBeInstanceOf(UploadError)
		expect((err as Error).message).toMatch(/konnte nicht hochgeladen werden/)
	})

	it('Antwort-URL fremd, mit .. oder blob: → Fehler', async () => {
		for (const url of [
			'https://x.example/board/assets/k1/' + 'a'.repeat(64) + '.csv',
			'/board/assets/../../auth/invite',
			'blob:http://localhost/0b6c3f2e-1111-4a4a-8888-123456789abc',
		]) {
			const { xhr, promise } = start()
			xhr.answer(201, { url })
			await expect(promise, url).rejects.toThrow(UploadError)
		}
	})

	it('abgebrochenes Signal bricht ab', async () => {
		const controller = new AbortController()
		const { promise } = start({ signal: controller.signal })
		controller.abort()
		await expect(promise).rejects.toMatchObject({ grund: 'abgebrochen' })
	})
})
