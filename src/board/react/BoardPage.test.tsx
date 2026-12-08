// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ user: null as unknown }))
vi.mock('../../auth', async (original) => ({
	...(await original<typeof import('../../auth')>()),
	// Wie src/auth.ts nach dem Abruf von /auth/status (der Server sagt angemeldet oder abgemeldet)
	initAuth: async () =>
		auth.user ? { status: 'angemeldet', user: auth.user } : { status: 'abgemeldet' },
}))

import BoardPage from './BoardPage'

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
	fetchMock = vi.fn(async () => new Response('nicht da', { status: 404 }))
	vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
	window.history.pushState({}, '', '/')
	localStorage.clear()
})

const BOARDS = [
	{ modul: 'primary', name: 'Primary' },
	{ modul: 'second', name: 'Second' },
]
const manifestAufrufe = () =>
	fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith('manifest.json'))

describe('BoardPage: Modul des Nutzers', () => {
	it('lädt das Manifest des Moduls aus der Anmeldung', async () => {
		auth.user = {
			email: 'e@example.com',
			name: 'Eva',
			role: 'teilnehmer',
			courseId: '010',
			modul: 'second',
		}
		render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(fetchMock).toHaveBeenCalledWith('/board-content/second/manifest.json')
	})

	it('Nutzer ohne modul: Primary', async () => {
		auth.user = { email: 'a@example.com', name: 'Alt', role: 'teilnehmer', courseId: '001' }
		render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(fetchMock).toHaveBeenCalledWith('/board-content/primary/manifest.json')
	})

	it('fehlendes Manifest: Meldung statt weißer Seite', async () => {
		auth.user = {
			email: 'e@example.com',
			name: 'Eva',
			role: 'teilnehmer',
			courseId: '010',
			modul: 'second',
		}
		const { container } = render(<BoardPage />)
		await waitFor(() =>
			expect(container.querySelector('.board-screen strong')?.textContent).toBe(
				'Board nicht ladbar',
			),
		)
		expect(container.querySelector('.board-screen span')?.textContent).toMatch(
			/Für den Kurs „second“ liegt noch kein Board-Inhalt vor/,
		)
	})
})

describe('BoardPage: Board-Wahl für Staff', () => {
	const trainer = {
		email: 't@example.com',
		name: 'Tina',
		role: 'trainer',
		courseId: '001',
		modul: 'primary',
		boards: BOARDS,
	}

	it('?modul= aus der Boardliste wählt das Board', async () => {
		auth.user = trainer
		window.history.pushState({}, '', '/?modul=second')
		render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(manifestAufrufe()).toEqual(['/board-content/second/manifest.json'])
	})

	it('ohne ?modul= die gemerkte Wahl', async () => {
		auth.user = trainer
		localStorage.setItem('kurs-board-modul', 'second')
		render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(manifestAufrufe()).toEqual(['/board-content/second/manifest.json'])
	})

	it('Teilnehmer: ?modul= und gemerkte Wahl zählen nicht', async () => {
		auth.user = { email: 'a@example.com', name: 'Anna', role: 'teilnehmer', courseId: '001' }
		window.history.pushState({}, '', '/?modul=second')
		localStorage.setItem('kurs-board-modul', 'second')
		render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(manifestAufrufe()).toEqual(['/board-content/primary/manifest.json'])
	})
})

describe('BoardPage: Kurs-Boards und Vorlage', () => {
	const ID = 'k-2026-11-19-trail-3f9a1c'
	const STAND = 'trail@0123456789ab'
	const kursBoard = {
		id: ID,
		name: '2026-11-19 Trail Mara Gruppe 3',
		stand: STAND,
	}
	const trainer = {
		email: 't@example.com',
		name: 'Tina',
		role: 'trainer',
		courseId: '001',
		modul: 'primary',
		boards: BOARDS,
	}
	const meldung = (container: HTMLElement) => ({
		titel: container.querySelector('.board-screen strong')?.textContent,
		text: container.querySelector('.board-screen span')?.textContent,
	})

	it('Gast ohne E-Mail: sein Kurs-Board vom eingefrorenen Stand, Adresse zählt nicht', async () => {
		auth.user = {
			name: 'Gast',
			role: 'teilnehmer',
			courseId: ID,
			modul: 'trail',
			gast: true,
			kursBoard,
		}
		window.history.pushState({}, '', '/?board=k-fremd-aaaaaa&modul=primary')
		render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(manifestAufrufe()).toEqual([`/board/inhalt/${STAND}/manifest.json`])
		expect(fetchMock).not.toHaveBeenCalledWith('/board/kurs-boards', expect.anything())
	})

	it('Staff mit ?board=: erst die Liste, dann das Manifest des Standes', async () => {
		auth.user = trainer
		window.history.pushState({}, '', `/?board=${ID}`)
		fetchMock.mockImplementation(async (url: string) =>
			url === '/board/kurs-boards'
				? new Response(JSON.stringify({ boards: [{ ...kursBoard, modul: 'trail' }] }))
				: new Response('nicht da', { status: 404 }),
		)
		render(<BoardPage />)
		await waitFor(() => expect(manifestAufrufe()).toHaveLength(1))
		expect(manifestAufrufe()).toEqual([`/board/inhalt/${STAND}/manifest.json`])
	})

	it('Staff mit unbekannter ?board=: Fehlerbildschirm, kein Manifest des eigenen Raums', async () => {
		auth.user = trainer
		window.history.pushState({}, '', `/?board=${ID}`)
		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ boards: [] })))
		const { container } = render(<BoardPage />)
		await waitFor(() => expect(meldung(container).titel).toBe('Board nicht ladbar'))
		expect(meldung(container).text).toMatch(/gibt es nicht/)
		expect(manifestAufrufe()).toEqual([])
	})

	it('Liste nicht abrufbar: Fehlerbildschirm mit Grund', async () => {
		auth.user = trainer
		window.history.pushState({}, '', `/?board=${ID}`)
		const { container } = render(<BoardPage />)
		await waitFor(() => expect(meldung(container).titel).toBe('Board nicht ladbar'))
		expect(meldung(container).text).toMatch(/HTTP 404/)
	})

	it('Staff mit ?vorlage=: aktuelles Manifest des Moduls; unbekanntes Modul: Fehlerbildschirm', async () => {
		auth.user = trainer
		window.history.pushState({}, '', '/?vorlage=second')
		const erste = render(<BoardPage />)
		await waitFor(() => expect(fetchMock).toHaveBeenCalled())
		expect(manifestAufrufe()).toEqual(['/board-content/second/manifest.json'])
		erste.unmount()
		fetchMock.mockClear()
		window.history.pushState({}, '', '/?vorlage=gibt-es-nicht')
		const { container } = render(<BoardPage />)
		await waitFor(() => expect(meldung(container).titel).toBe('Board nicht ladbar'))
		expect(meldung(container).text).toMatch(/keine Vorlage/)
		expect(manifestAufrufe()).toEqual([])
	})
})

describe('BoardPage: Quiz', () => {
	it('Dev ohne Anmeldung: Handgriff trägt den lokalen Quiz-Kanal (im Speicher, nichts wird geteilt)', async () => {
		auth.user = null
		window.history.pushState({}, '', '/?dev=1')
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		)
		const manifest = {
			version: 1,
			modul: 'primary',
			quelle: { repo: 'r', commit: 'c', boardAbgeglichenAm: 'x', importiertAm: 'x' },
			page: { id: 'page:automation', name: 'Primary' },
			frames: [
				{
					id: 'frame:q',
					miroFrameId: 'q',
					folie: 'tag01/q',
					slug: 'tag01-q',
					gruppe: 'tag01',
					titel: 'Quiz',
					x: 0,
					y: 0,
					w: 1600,
					h: 900,
					slide: { html: '/s.html', thumb: '/t.webp', width: 1600, height: 900 },
					links: [],
					kopiertexte: [],
					elemente: [],
					quiz: [
						{
							nr: 1,
							titel: 'Q',
							url: '/q.json',
							hash: '0a1b2c3d4e5f',
							anzahl: 1,
							box: { x: 0, y: 0, w: 100, h: 100 },
						},
					],
				},
			],
		}
		fetchMock.mockImplementation(async (url: string) =>
			String(url).endsWith('manifest.json')
				? new Response(JSON.stringify(manifest))
				: new Response('nicht da', { status: 404 }),
		)
		render(<BoardPage />)
		await waitFor(() => expect(window.__board).toBeDefined())
		// Dev ohne Anmeldung: lokaler Quiz-Kanal im Speicher statt Kanal zum Server (quiz/lokal.ts)
		expect(window.__board?.quiz).not.toBeNull()
		expect(window.__board?.quiz?.verbunden).toBe(true)
	})
})
