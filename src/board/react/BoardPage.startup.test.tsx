// @vitest-environment jsdom
// Start of the board page with the real auth check (src/auth.ts, auth-gate.ts) against a mocked fetch: server not
// reachable, signed out, manifest not loadable or refused with 401. BoardPage.test.tsx mocks initAuth instead.
import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authRetryDelay } from './auth-gate'
import BoardPage from './BoardPage'

/** Antwort auf einen Abruf: Netzfehler oder HTTP-Status mit JSON. */
type Reply = 'netz' | { status: number; body?: unknown }

const USER = { email: 'anna@example.com', name: 'Anna', role: 'teilnehmer', courseId: '001' }
const ANGEMELDET: Reply = {
	status: 200,
	body: { authenticated: true, rootFolder: 'primary', defaultModul: 'primary', user: USER },
}
const ABGEMELDET: Reply = { status: 200, body: { authenticated: false } }

let replies: Record<'auth' | 'manifest', Reply[]>
const calls = { auth: 0, manifest: 0 }

function answer(reply: Reply | undefined): Promise<Response> {
	if (!reply || reply === 'netz') return Promise.reject(new TypeError('Failed to fetch'))
	return Promise.resolve(new Response(JSON.stringify(reply.body ?? {}), { status: reply.status }))
}

beforeEach(() => {
	vi.useFakeTimers()
	replies = { auth: [], manifest: [] }
	calls.auth = 0
	calls.manifest = 0
	vi.stubGlobal(
		'fetch',
		vi.fn((url: string) => {
			// Kursindex der lokalen Vorschau: zählt nicht, gibt es hier nicht
			if (url === '/board-content/courses.json') return answer({ status: 404 })
			const kind = url === '/auth/status' ? 'auth' : 'manifest'
			calls[kind]++
			return answer(replies[kind].shift())
		}),
	)
	vi.spyOn(console, 'error').mockImplementation(() => {})
	vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
	cleanup()
	vi.useRealTimers()
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
	window.history.replaceState(null, '', '/')
})

/** Zeit vorrücken und anstehende Promises/Renders abarbeiten. */
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

async function start(): Promise<RenderResult> {
	const view = render(<BoardPage />)
	await tick()
	return view
}

const title = (view: RenderResult) =>
	view.container.querySelector('.board-screen strong')?.textContent
const button = (view: RenderResult) =>
	view.container.querySelector<HTMLButtonElement>('.board-screen button')

describe('Start: Server nicht erreichbar', () => {
	it('wachsender Abstand 1, 2, 4, 8 s, dann alle 15 s', () => {
		expect([0, 1, 2, 3, 4, 5, 20].map(authRetryDelay)).toEqual([
			1000, 2000, 4000, 8000, 15_000, 15_000, 15_000,
		])
	})

	it('eigener Zustand statt „Nicht angemeldet“, neue Versuche nach Plan, weiter ohne Neuladen', async () => {
		replies.auth = ['netz', { status: 502 }, 'netz', ANGEMELDET]
		replies.manifest = [{ status: 503 }]
		const view = await start()
		expect(title(view)).toBe('Server nicht erreichbar')
		expect(view.container.textContent).toContain('versucht es automatisch weiter')
		expect(view.container.textContent).not.toContain('Nicht angemeldet')
		expect(button(view)?.textContent).toBe('Erneut versuchen')
		expect(calls.auth).toBe(1)

		await tick(999)
		expect(calls.auth).toBe(1)
		await tick(1)
		expect(calls.auth).toBe(2) // 502
		expect(title(view)).toBe('Server nicht erreichbar')
		await tick(1999)
		expect(calls.auth).toBe(2)
		await tick(1)
		expect(calls.auth).toBe(3) // Netzfehler
		await tick(4000)
		expect(calls.auth).toBe(4) // angemeldet: weiter zum Manifest
		expect(calls.manifest).toBe(1)
		expect(title(view)).toBe('Board nicht ladbar')
		await tick(60_000)
		expect(calls.auth).toBe(4)
	})

	it('„Erneut versuchen“ fragt sofort; während des Versuchs gesperrt', async () => {
		replies.auth = ['netz']
		const view = await start()
		let resolve!: (res: Response) => void
		vi.mocked(fetch).mockImplementationOnce(() => {
			calls.auth++
			return new Promise<Response>((r) => (resolve = r))
		})
		fireEvent.click(button(view)!)
		await tick()
		expect(calls.auth).toBe(2)
		expect(button(view)?.disabled).toBe(true)
		expect(button(view)?.textContent).toBe('Wird versucht …')
		// der geplante Versuch nach 1 s entfällt
		await tick(1500)
		expect(calls.auth).toBe(2)
		resolve(new Response(JSON.stringify(ABGEMELDET.body), { status: 200 }))
		await tick()
		expect(title(view)).toBe('Nicht angemeldet')
	})

	it('Server sagt „nicht angemeldet“: Hinweis auf den Einladungslink, keine Wiederholung', async () => {
		replies.auth = [ABGEMELDET]
		const view = await start()
		expect(title(view)).toBe('Nicht angemeldet')
		expect(view.container.textContent).toContain('Einladungslink')
		await tick(60_000)
		expect(calls.auth).toBe(1)
	})

	it('Dev mit ?dev=1: ohne Server lokal weiter', async () => {
		window.history.replaceState(null, '', '/?dev=1')
		replies.auth = ['netz']
		replies.manifest = [{ status: 503 }]
		const view = await start()
		expect(calls.manifest).toBe(1)
		expect(title(view)).toBe('Board nicht ladbar')
	})
})

describe('Start: Status ohne Kursfelder', () => {
	it('verbindet nicht, lädt kein Manifest, versucht den Status nach Plan erneut und läuft dann weiter', async () => {
		const OHNE: Reply = { status: 200, body: { authenticated: true, user: USER } }
		replies.auth = [OHNE, OHNE, ANGEMELDET]
		replies.manifest = [{ status: 503 }]
		const view = await start()
		expect(title(view)).toBe('Server nicht erreichbar')
		expect(calls.auth).toBe(1)
		expect(calls.manifest).toBe(0)
		await tick(1000)
		expect(calls.auth).toBe(2)
		expect(calls.manifest).toBe(0)
		await tick(2000)
		expect(calls.auth).toBe(3) // vollständiger Status: weiter zum Manifest
		expect(calls.manifest).toBe(1)
	})
})

describe('Start: Manifest nicht ladbar', () => {
	it('verständlicher Satz und „Erneut laden“ statt roher Fehlermeldung', async () => {
		replies.auth = [ANGEMELDET]
		replies.manifest = ['netz', { status: 404 }]
		const view = await start()
		expect(title(view)).toBe('Board nicht ladbar')
		expect(view.container.textContent).toContain('lässt sich nicht laden (keine Verbindung)')
		expect(view.container.textContent).not.toMatch(/TypeError|Failed to fetch|HTTP/)
		expect(button(view)?.textContent).toBe('Erneut laden')

		fireEvent.click(button(view)!)
		await tick()
		expect(calls.manifest).toBe(2)
		expect(title(view)).toBe('Board nicht ladbar')
		expect(calls.auth).toBe(1)
	})

	it('401 (nginx: Sitzung abgelaufen oder Nutzer gelöscht): „Nicht angemeldet“ mit Satz, kein „HTTP 401“', async () => {
		replies.auth = [ANGEMELDET]
		replies.manifest = [{ status: 401 }]
		const view = await start()
		expect(title(view)).toBe('Nicht angemeldet')
		expect(view.container.textContent).toContain(
			'Deine Anmeldung gilt nicht mehr. Bitte den Link vom Trainer erneut öffnen.',
		)
		expect(view.container.textContent).not.toMatch(/HTTP|Error/)
		expect(button(view)).toBeNull()
		expect(console.warn).toHaveBeenCalled()
	})
})
