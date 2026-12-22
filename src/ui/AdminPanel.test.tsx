// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initAuth } from '../auth'
import { AdminPanel } from './AdminPanel'

const anna = {
	email: 'anna@example.com',
	name: 'Anna',
	role: 'teilnehmer',
	courseId: '001',
	createdAt: '2026-11-01T00:00:00.000Z',
}

let reissueResponse: { status: number; body: unknown }
let calls: { url: string; method: string }[]
/** Abweichende Antworten je "METHODE url"; ein String als Körper geht unverändert raus (kein JSON) */
let antworten: Record<string, { status: number; body: unknown }>
let ich: { email: string; name: string; role: string; courseId: string }

async function anmelden(rolle: string) {
	ich = { email: 'tina@example.com', name: 'Tina', role: rolle, courseId: '000' }
	await initAuth()
}

beforeEach(async () => {
	calls = []
	antworten = {}
	ich = { email: 'tina@example.com', name: 'Tina', role: 'trainer', courseId: '000' }
	reissueResponse = {
		status: 200,
		body: { user: anna, inviteUrl: '/auth/invite?token=neu123' },
	}
	vi.stubGlobal('confirm', () => true)
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? 'GET'
			calls.push({ url, method })
			const json = (status: number, body: unknown) =>
				new Response(typeof body === 'string' ? body : JSON.stringify(body), {
					status,
					headers: { 'Content-Type': 'application/json' },
				})
			const abweichend = antworten[`${method} ${url}`]
			if (abweichend) return json(abweichend.status, abweichend.body)
			if (url === '/auth/status')
				return json(200, {
					authenticated: true,
					rootFolder: 'primary',
					defaultModul: 'primary',
					user: ich,
				})
			if (url === '/auth/users') return json(200, { users: [anna] })
			if (url === '/auth/users/anna%40example.com/invite') {
				return json(reissueResponse.status, reissueResponse.body)
			}
			return json(404, { error: 'unbekannt' })
		}),
	)
	await initAuth()
})

afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const board = { courseId: '001', modul: 'trail', name: 'Trail' }
const zeige = (art?: 'raum' | 'vorlage' | 'kurs-board') =>
	render(<AdminPanel open onOpenChange={() => {}} board={{ ...board, art }} />).container
		.ownerDocument

describe('AdminPanel: Board zurücksetzen', () => {
	it('eigener Raum: Knopf da (mit und ohne Angabe der Art)', () => {
		for (const art of [undefined, 'raum' as const]) {
			const doc = zeige(art)
			expect(doc.querySelector('[data-board-reset]')?.textContent).toBe('Board zurücksetzen')
			expect(doc.querySelector('[data-board-reset-hinweis]')).toBeNull()
			cleanup()
		}
	})

	it('Kurs-Board: kein Knopf, stattdessen ein Satz mit dem Grund', () => {
		const doc = zeige('kurs-board')
		expect(doc.querySelector('[data-board-reset]')).toBeNull()
		expect(doc.querySelector('[data-board-reset-hinweis]')?.textContent).toBe(
			'Kurs-Boards lassen sich nicht zurücksetzen. Sie bleiben dauerhaft erhalten.',
		)
	})

	it('Vorlage: kein Knopf, stattdessen ein Satz mit dem Grund', () => {
		const doc = zeige('vorlage')
		expect(doc.querySelector('[data-board-reset]')).toBeNull()
		expect(doc.querySelector('[data-board-reset-hinweis]')?.textContent).toBe(
			'Die Vorlage lässt sich nicht zurücksetzen. Sie bleibt dauerhaft erhalten.',
		)
	})
})

describe('AdminPanel: Neuen Link ausstellen', () => {
	it('ruft die Route auf und zeigt den neuen Link wie beim Anlegen', async () => {
		render(<AdminPanel open />)
		fireEvent.click(await screen.findByTitle('Neuen Link ausstellen'))

		const link = `${window.location.protocol}//${window.location.host}/auth/invite?token=neu123`
		expect(await screen.findByDisplayValue(link)).toBeTruthy()
		expect(calls).toContainEqual({ url: '/auth/users/anna%40example.com/invite', method: 'POST' })
	})

	it('Fehler der Route: Meldung statt Link', async () => {
		reissueResponse = { status: 403, body: { error: 'Keine Berechtigung' } }
		render(<AdminPanel open />)
		fireEvent.click(await screen.findByTitle('Neuen Link ausstellen'))

		expect(await screen.findByText('Keine Berechtigung')).toBeTruthy()
		await waitFor(() => expect(screen.queryByDisplayValue(/token=/)).toBeNull())
	})
})

describe('AdminPanel: Fehler der Server-Antworten', () => {
	const annaUrl = '/auth/users/anna%40example.com'

	it('Löschen mit 403: Meldung des Servers, Liste bleibt unverändert', async () => {
		antworten[`DELETE ${annaUrl}`] = { status: 403, body: { error: 'Keine Berechtigung' } }
		render(<AdminPanel open />)
		fireEvent.click(await screen.findByTitle('Entfernen'))

		expect(await screen.findByText('Keine Berechtigung')).toBeTruthy()
		expect(screen.getByText('anna@example.com')).toBeTruthy()
		expect(calls.filter((c) => c.url === '/auth/users' && c.method === 'GET')).toHaveLength(1)
	})

	it('Rollenwechsel mit 500 ohne Fehlertext: Statuscode mit kurzem Satz, Auswahl bleibt', async () => {
		antworten[`PATCH ${annaUrl}`] = { status: 500, body: 'Internal Server Error' }
		render(<AdminPanel open />)
		const rolle = (await screen.findByDisplayValue('TN')) as HTMLSelectElement
		fireEvent.change(rolle, { target: { value: 'freelancer' } })

		expect(await screen.findByText(/Serverfehler \(Status 500\)/)).toBeTruthy()
		expect(rolle.value).toBe('teilnehmer')
		expect(calls).toContainEqual({ url: annaUrl, method: 'PATCH' })
	})

	it('Raumwechsel mit 404: Meldung des Servers', async () => {
		antworten[`PATCH ${annaUrl}`] = {
			status: 404,
			body: { error: 'Nutzer "anna@example.com" nicht gefunden' },
		}
		render(<AdminPanel open />)
		const raum = (await screen.findByDisplayValue('001')) as HTMLSelectElement
		fireEvent.change(raum, { target: { value: '002' } })

		expect(await screen.findByText('Nutzer "anna@example.com" nicht gefunden')).toBeTruthy()
		expect(raum.value).toBe('001')
	})

	it('401 beim Laden der Liste: Hinweis, sich neu anzumelden', async () => {
		antworten['GET /auth/users'] = { status: 401, body: { error: 'Nicht authentifiziert' } }
		render(<AdminPanel open />)

		expect(await screen.findByText(/Einladungslink neu anmelden/)).toBeTruthy()
	})

	it('401 beim Löschen: Hinweis, sich neu anzumelden', async () => {
		antworten[`DELETE ${annaUrl}`] = { status: 401, body: { error: 'Nicht authentifiziert' } }
		render(<AdminPanel open />)
		fireEvent.click(await screen.findByTitle('Entfernen'))

		expect(await screen.findByText(/Einladungslink neu anmelden/)).toBeTruthy()
	})

	it('Erfolg: Löschen und Rollenwechsel laden die Liste neu, ohne Meldung', async () => {
		antworten[`DELETE ${annaUrl}`] = { status: 200, body: { success: true } }
		antworten[`PATCH ${annaUrl}`] = { status: 200, body: { success: true } }
		const { container } = render(<AdminPanel open />)
		fireEvent.change(await screen.findByDisplayValue('TN'), { target: { value: 'freelancer' } })
		await waitFor(() =>
			expect(calls.filter((c) => c.url === '/auth/users' && c.method === 'GET')).toHaveLength(2),
		)
		fireEvent.click(screen.getByTitle('Entfernen'))
		await waitFor(() =>
			expect(calls.filter((c) => c.url === '/auth/users' && c.method === 'GET')).toHaveLength(3),
		)
		expect(container.textContent).not.toMatch(/Fehler|Status|anmelden/)
	})

	it('Teilnehmer: nichts gerendert, nichts geladen', async () => {
		await anmelden('teilnehmer')
		calls = []
		const offen = render(<AdminPanel open />)
		const knopf = render(<AdminPanel />)
		await new Promise((r) => setTimeout(r, 20))

		expect(offen.container.innerHTML).toBe('')
		expect(knopf.container.innerHTML).toBe('')
		expect(calls).toEqual([])
	})
})
