import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTH_TIMEOUT_MS, fetchWsToken, initAuth, isTrainer } from './auth'

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

function stubFetch(response: Response) {
	const fetchMock = vi.fn(async () => response)
	vi.stubGlobal('fetch', fetchMock)
	return fetchMock
}

describe('fetchWsToken', () => {
	it('holt das Token von /auth/ws-token, am Cache vorbei (Cookie geht von selbst mit)', async () => {
		const fetchMock = stubFetch(new Response(JSON.stringify({ token: 'ws.abc.def' })))
		await expect(fetchWsToken()).resolves.toBe('ws.abc.def')
		expect(fetchMock).toHaveBeenCalledWith('/auth/ws-token', { cache: 'no-store' })
	})

	it('Sitzung ungültig (401): leeres Token, der Board-Server weist dann endgültig ab', async () => {
		stubFetch(new Response(JSON.stringify({ error: 'Nicht authentifiziert' }), { status: 401 }))
		await expect(fetchWsToken()).resolves.toBe('')
	})

	it('andere Fehler werfen (die Verbindung versucht es später erneut)', async () => {
		stubFetch(new Response('Bad Gateway', { status: 502 }))
		await expect(fetchWsToken()).rejects.toThrow(/502/)
		stubFetch(new Response(JSON.stringify({ falsch: 1 })))
		await expect(fetchWsToken()).rejects.toThrow()
	})
})

/** Alle Quelldateien unter src/ ohne Tests. */
function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name)
		if (statSync(path).isDirectory()) return sourceFiles(path)
		return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
	})
}

describe('Session-Cookie', () => {
	it('kein Client-Code liest document.cookie (das Cookie ist HttpOnly), außer der Sprachwahl', () => {
		const offenders = sourceFiles(import.meta.dirname).filter(
			(file) =>
				file !== join(import.meta.dirname, 'i18n.ts') &&
				readFileSync(file, 'utf-8').includes('document.cookie'),
		)
		expect(offenders).toEqual([])
	})
})

const user = { email: 'anna@example.com', name: 'Anna', role: 'teilnehmer', courseId: '001' }

const respond = (status: number, body: unknown) =>
	vi.fn(async () => new Response(JSON.stringify(body), { status }))

describe('initAuth: drei Ergebnisse', () => {
	it('angemeldet: Nutzer vom Server', async () => {
		const fetch = respond(200, {
			authenticated: true,
			rootFolder: 'primary',
			defaultModul: 'primary',
			user,
		})
		vi.stubGlobal('fetch', fetch)
		expect(await initAuth()).toEqual({ status: 'angemeldet', user })
		expect(fetch).toHaveBeenCalledWith('/auth/status', expect.anything())
		// gemerkt für isStaff/isTrainer
		vi.stubGlobal(
			'fetch',
			respond(200, {
				authenticated: true,
				rootFolder: 'primary',
				defaultModul: 'primary',
				user: { ...user, role: 'trainer' },
			}),
		)
		await initAuth()
		expect(isTrainer()).toBe(true)
	})

	it('nicht angemeldet: Server sagt es ausdrücklich', async () => {
		vi.stubGlobal('fetch', respond(200, { authenticated: false }))
		expect(await initAuth()).toEqual({ status: 'abgemeldet' })
	})

	it('nicht angemeldet: 401', async () => {
		vi.stubGlobal('fetch', respond(401, { error: 'Nicht angemeldet' }))
		expect(await initAuth()).toEqual({ status: 'abgemeldet' })
	})

	it.each([500, 502, 503, 504])('nicht erreichbar: %i', async (status) => {
		vi.stubGlobal('fetch', respond(status, { error: 'Bad Gateway' }))
		expect(await initAuth()).toEqual({ status: 'nicht-erreichbar' })
	})

	it('nicht erreichbar: Netzfehler', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('Failed to fetch')
			}),
		)
		expect(await initAuth()).toEqual({ status: 'nicht-erreichbar' })
	})

	it('nicht erreichbar: Antwort ist kein Status (z. B. Fehlerseite)', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('<html>502</html>', { status: 200 })),
		)
		expect(await initAuth()).toEqual({ status: 'nicht-erreichbar' })
	})

	it('nicht erreichbar: Zeitüberschreitung', async () => {
		vi.useFakeTimers()
		vi.stubGlobal(
			'fetch',
			vi.fn(
				(_url: string, init?: RequestInit) =>
					new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener('abort', () =>
							reject(new DOMException('', 'AbortError')),
						)
					}),
			),
		)
		let result: unknown = null
		void initAuth().then((r) => (result = r))
		await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT_MS - 1)
		expect(result).toBeNull()
		await vi.advanceTimersByTimeAsync(1)
		expect(result).toEqual({ status: 'nicht-erreichbar' })
	})
})

describe('initAuth: Status ohne Kursfelder (alter Serverprozess beim Neustart)', () => {
	it('gilt als nicht erreichbar, der Nutzer wird nicht übernommen, kein Kursindex geraten', async () => {
		vi.stubGlobal('fetch', respond(200, { authenticated: true, user }))
		expect(await initAuth()).toEqual({ status: 'nicht-erreichbar' })
		vi.stubGlobal('fetch', respond(200, { authenticated: true, rootFolder: null, user }))
		expect(await initAuth()).toEqual({ status: 'nicht-erreichbar' })
		vi.stubGlobal(
			'fetch',
			respond(200, { authenticated: true, rootFolder: null, defaultModul: null, user }),
		)
		expect(await initAuth()).toEqual({ status: 'angemeldet', user })
	})
})
