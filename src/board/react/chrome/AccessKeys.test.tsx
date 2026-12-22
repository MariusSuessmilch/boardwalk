// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from './SettingsDialog'

const copyMock = vi.fn<(text: string) => Promise<void>>(async () => {})
vi.mock('../copy-text', () => ({ copyText: (t: string) => copyMock(t) }))

const KEY = 'bw_0a1b2c3d_' + 'Z'.repeat(43)
const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

interface ListedKey {
	id: string
	name: string
	scopes: string[]
	createdAt: string
	lastUsedAt: string | null
	expiresAt: string
	status: 'active' | 'expired' | 'void'
	mine: boolean
	ownerName: string | null
}

const listed = (extra: Partial<ListedKey> = {}): ListedKey => ({
	id: 'deadbeef',
	name: 'Mein Agent',
	scopes: ['read'],
	createdAt: '2026-11-20T10:00:00.000Z',
	lastUsedAt: null,
	expiresAt: '2027-02-18T10:00:00.000Z',
	status: 'active',
	mine: true,
	ownerName: 'Tina',
	...extra,
})

let keys: ListedKey[]
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
	keys = [listed()]
	fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
		if (url === '/api/v1/keys' && !init?.method) return json(200, { keys })
		if (url === '/api/v1/keys' && init?.method === 'POST') {
			const body = JSON.parse(String(init.body))
			keys = [...keys, listed({ id: '0a1b2c3d', name: body.name, scopes: body.scopes })]
			return json(201, { key: KEY, id: '0a1b2c3d', name: body.name, scopes: body.scopes })
		}
		if (url === '/api/v1/keys/deadbeef' && init?.method === 'DELETE') {
			keys = keys.filter((k) => k.id !== 'deadbeef')
			return json(200, { success: true })
		}
		return json(404, { error: 'x' })
	})
	vi.stubGlobal('fetch', fetchMock)
	copyMock.mockClear()
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const open = (accessKeys: boolean | undefined) =>
	render(
		<SettingsDialog
			textEdit={null}
			frameId={null}
			beta={{ folientext: false }}
			onBeta={vi.fn()}
			onClose={vi.fn()}
			accessKeys={accessKeys}
		/>,
	)

const calls = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method)

describe('access keys section in the settings', () => {
	it('is shown for trainers with the list in words', async () => {
		open(true)
		expect(screen.getByText('Zugangsschlüssel für Agenten')).toBeTruthy()
		expect(await screen.findByText('Mein Agent')).toBeTruthy()
		expect(screen.getByText(/Kurse lesen/)).toBeTruthy()
		expect(screen.getByText(/noch nie benutzt/)).toBeTruthy()
		expect(screen.getByRole('button', { name: 'Widerrufen' })).toBeTruthy()
	})

	it('is absent for everybody else and fetches nothing', () => {
		for (const flag of [false, undefined]) {
			const { unmount } = open(flag)
			expect(screen.queryByText('Zugangsschlüssel für Agenten')).toBeNull()
			expect(screen.getByRole('button', { name: 'Deutsch', pressed: true })).toBeTruthy()
			unmount()
		}
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('shows a void key as such', async () => {
		keys = [listed({ status: 'void', mine: false })]
		open(true)
		expect(await screen.findByText(/Konto nicht mehr gültig/)).toBeTruthy()
	})

	it('creates a key, shows it once with a copy button and drops it afterwards', async () => {
		open(true)
		await screen.findByText('Mein Agent')
		fireEvent.click(screen.getByRole('button', { name: 'Neuen Schlüssel erstellen' }))
		fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Upload-Agent' } })
		// each right has a checkbox and a line of explanation
		expect(screen.getAllByRole('checkbox')).toHaveLength(4)
		fireEvent.click(screen.getByRole('checkbox', { name: /Kurse lesen/ }))
		fireEvent.click(screen.getByRole('checkbox', { name: /Inhalte schreiben/ }))
		fireEvent.change(screen.getByLabelText('Laufzeit'), { target: { value: '30' } })
		fireEvent.click(screen.getByRole('button', { name: 'Erstellen' }))

		expect(await screen.findByDisplayValue(KEY)).toBeTruthy()
		expect(screen.getByText(/wird nicht noch einmal angezeigt/)).toBeTruthy()
		const post = calls('POST')[0]
		expect(JSON.parse(String(post[1].body))).toEqual({
			name: 'Upload-Agent',
			scopes: ['read', 'content:write'],
			days: 30,
		})

		fireEvent.click(screen.getByRole('button', { name: 'Kopieren' }))
		expect(copyMock).toHaveBeenCalledWith(KEY)

		fireEvent.click(screen.getByRole('button', { name: 'Fertig' }))
		await waitFor(() => expect(screen.queryByDisplayValue(KEY)).toBeNull())
		expect(document.body.textContent).not.toContain(KEY)
		expect(document.body.innerHTML).not.toContain('Z'.repeat(43))
		// the list was refreshed and holds the new key, without its secret
		expect(await screen.findByText('Upload-Agent')).toBeTruthy()
	})

	it('needs a name and at least one right', async () => {
		open(true)
		await screen.findByText('Mein Agent')
		fireEvent.click(screen.getByRole('button', { name: 'Neuen Schlüssel erstellen' }))
		const create = screen.getByRole('button', { name: 'Erstellen' }) as HTMLButtonElement
		expect(create.disabled).toBe(true)
		fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } })
		expect(create.disabled).toBe(true)
		fireEvent.click(screen.getByRole('checkbox', { name: /Kurse lesen/ }))
		expect(create.disabled).toBe(false)
	})

	it('revokes only after a confirmation', async () => {
		open(true)
		const row = (await screen.findByText('Mein Agent')).closest('li')!
		fireEvent.click(within(row).getByRole('button', { name: 'Widerrufen' }))
		expect(calls('DELETE')).toHaveLength(0)
		fireEvent.click(within(row).getByRole('button', { name: 'Abbrechen' }))
		expect(calls('DELETE')).toHaveLength(0)
		fireEvent.click(within(row).getByRole('button', { name: 'Widerrufen' }))
		expect(within(row).getByText(/Wirklich widerrufen/)).toBeTruthy()
		fireEvent.click(within(row).getByRole('button', { name: 'Ja, widerrufen' }))
		await waitFor(() => expect(screen.queryByText('Mein Agent')).toBeNull())
		expect(calls('DELETE')[0][0]).toBe('/api/v1/keys/deadbeef')
	})

	it('shows the error of a failed creation and keeps the form', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
			init?.method === 'POST'
				? json(409, { error: 'Höchstens 20 gültige Schlüssel je Konto' })
				: json(200, { keys }),
		)
		open(true)
		await screen.findByText('Mein Agent')
		fireEvent.click(screen.getByRole('button', { name: 'Neuen Schlüssel erstellen' }))
		fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } })
		fireEvent.click(screen.getByRole('checkbox', { name: /Kurse lesen/ }))
		fireEvent.click(screen.getByRole('button', { name: 'Erstellen' }))
		expect(await screen.findByText(/Höchstens 20 gültige Schlüssel/)).toBeTruthy()
		expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('x')
	})
})
