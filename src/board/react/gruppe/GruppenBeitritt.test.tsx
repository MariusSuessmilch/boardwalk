// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GruppenBeitritt, { NAME_SCHLUESSEL } from './GruppenBeitritt'

const TOKEN = 'A'.repeat(16) + 'b_-9'.repeat(4)
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', ...headers },
	})
const BEKANNT = { board: { name: 'Trail 19.11. Trainer Gruppe 3', modul: 'trail' } }

let fetchMock: ReturnType<typeof vi.fn>
let replace: ReturnType<typeof vi.fn>
const orig = window.location

beforeEach(() => {
	fetchMock = vi.fn(async () => json(200, { ...BEKANNT, angemeldet: false, staff: false }))
	vi.stubGlobal('fetch', fetchMock)
	replace = vi.fn()
	vi.stubGlobal('location', { ...orig, pathname: `/g/${TOKEN}`, replace, reload: vi.fn() })
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
	localStorage.clear()
	document.title = ''
})

async function formular() {
	render(<GruppenBeitritt />)
	return (await screen.findByLabelText('Dein Name')) as HTMLInputElement
}
const beitreten = async () => {
	fireEvent.click(screen.getByRole('button', { name: 'Beitreten' }))
}
const tippe = async (feld: HTMLElement, text: string) => {
	fireEvent.change(feld, { target: { value: text } })
}
const klick = async (el: HTMLElement) => {
	fireEvent.click(el)
}

describe('Prüfen', () => {
	it('zeigt zuerst den Ladezustand und fragt den Link ab', async () => {
		render(<GruppenBeitritt />)
		expect(screen.getByText('Link wird geprüft …')).toBeTruthy()
		await screen.findByLabelText('Dein Name')
		expect(fetchMock).toHaveBeenCalledWith(`/auth/gruppe/${TOKEN}`, expect.anything())
	})

	it('falsch geformtes Token: Seite „gilt nicht mehr“ ohne Anfrage', () => {
		vi.stubGlobal('location', { ...orig, pathname: '/g/zu-kurz', replace })
		render(<GruppenBeitritt />)
		expect(screen.getByText('Dieser Link gilt nicht mehr.')).toBeTruthy()
		expect(screen.queryByLabelText('Dein Name')).toBeNull()
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('404: Seite „gilt nicht mehr“ mit Hinweis, kein Formular', async () => {
		fetchMock.mockResolvedValue(json(404, { error: 'x' }))
		render(<GruppenBeitritt />)
		expect(await screen.findByText('Dieser Link gilt nicht mehr.')).toBeTruthy()
		expect(screen.getByText('Frag deinen Trainer nach dem aktuellen Link zum Board.')).toBeTruthy()
		expect(screen.queryByLabelText('Dein Name')).toBeNull()
	})

	it('angemeldet: direkt weiter zu /, ohne Formular', async () => {
		fetchMock.mockResolvedValue(json(200, { ...BEKANNT, angemeldet: true, staff: false }))
		render(<GruppenBeitritt />)
		await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
		expect(screen.queryByLabelText('Dein Name')).toBeNull()
	})

	it('staff: Hinweis mit Knopf zum Board', async () => {
		fetchMock.mockResolvedValue(json(200, { ...BEKANNT, angemeldet: true, staff: true }))
		render(<GruppenBeitritt />)
		expect(await screen.findByText('Du bist als Trainer angemeldet.')).toBeTruthy()
		expect(screen.getByRole('link', { name: 'Board öffnen' }).getAttribute('href')).toBe('/')
		expect(replace).not.toHaveBeenCalled()
	})

	it('staff mit Board-ID in der Antwort: der Knopf führt direkt zum Kurs-Board', async () => {
		fetchMock.mockResolvedValue(
			json(200, {
				board: { ...BEKANNT.board, id: 'k-2026-11-19-trail-3f9a1c' },
				angemeldet: true,
				staff: true,
			}),
		)
		render(<GruppenBeitritt />)
		expect((await screen.findByRole('link', { name: 'Board öffnen' })).getAttribute('href')).toBe(
			'/?board=k-2026-11-19-trail-3f9a1c',
		)
	})

	it('Netzfehler und 429 beim Prüfen: Meldung, erneut versuchen geht', async () => {
		fetchMock.mockRejectedValueOnce(new TypeError('offline'))
		render(<GruppenBeitritt />)
		expect((await screen.findByRole('alert')).textContent).toContain('Keine Verbindung')
		await klick(screen.getByRole('button', { name: 'Noch einmal versuchen' }))
		await screen.findByLabelText('Dein Name')
	})

	it('429 beim Prüfen nennt die Sekunden', async () => {
		fetchMock.mockResolvedValueOnce(json(429, {}, { 'Retry-After': '12' }))
		render(<GruppenBeitritt />)
		expect((await screen.findByRole('alert')).textContent).toBe(
			'Zu viele Versuche, bitte in 12 Sekunden noch einmal.',
		)
	})
})

describe('Formular', () => {
	it('Überschrift und Titel sind der Board-Name, Feld ist fokussiert und ausgezeichnet', async () => {
		const feld = await formular()
		expect(screen.getByRole('heading', { name: BEKANNT.board.name })).toBeTruthy()
		expect(document.title).toBe(BEKANNT.board.name)
		// Der Fokus wird in einem Effekt gesetzt: unter Last (CI) erst nach dem ersten Rendern
		await waitFor(() => expect(document.activeElement).toBe(feld))
		expect(feld.maxLength).toBe(40)
		expect(feld.autocomplete).toBe('name')
		expect(feld.getAttribute('aria-describedby')).toBe('gruppe-hinweis')
		expect(screen.getByText('Dein Name ist für die Gruppe auf dem Board sichtbar.')).toBeTruthy()
	})

	it('belegt den Namen aus dem Speicher vor', async () => {
		localStorage.setItem(NAME_SCHLUESSEL, 'Mara')
		expect((await formular()).value).toBe('Mara')
	})

	it('gesperrter localStorage: leeres Feld, Beitritt geht trotzdem', async () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('gesperrt')
		})
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('gesperrt')
		})
		const feld = await formular()
		expect(feld.value).toBe('')
		fetchMock.mockResolvedValueOnce(json(200, { ok: true }))
		await tippe(feld, 'Mara')
		await beitreten()
		await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
		vi.restoreAllMocks()
	})

	it('Erfolg: POST mit getrimmtem Namen, Namen merken, dann replace("/")', async () => {
		const feld = await formular()
		fetchMock.mockResolvedValueOnce(json(200, { ok: true }))
		await tippe(feld, '  Mara  ')
		await beitreten()
		await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
		const [url, init] = fetchMock.mock.calls[1]
		expect(url).toBe(`/auth/gruppe/${TOKEN}`)
		expect(init.method).toBe('POST')
		expect(init.credentials).toBe('same-origin')
		expect(JSON.parse(init.body)).toEqual({ name: 'Mara' })
		expect(localStorage.getItem(NAME_SCHLUESSEL)).toBe('Mara')
	})

	it('Enter schickt ab, der Knopf ist beim Senden gesperrt', async () => {
		const feld = await formular()
		let fertig!: (r: Response) => void
		fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (fertig = r)))
		await tippe(feld, 'Mara')
		fireEvent.submit(feld.form!)
		const knopf = screen.getByRole('button', { name: 'Beitreten' }) as HTMLButtonElement
		expect(knopf.disabled).toBe(true)
		fireEvent.submit(feld.form!)
		expect(fetchMock).toHaveBeenCalledTimes(2)
		fertig(json(200, { ok: true }))
		await waitFor(() => expect(replace).toHaveBeenCalled())
	})

	it('leerer Name: Meldung am Feld ohne Anfrage', async () => {
		const feld = await formular()
		await tippe(feld, '   ')
		await beitreten()
		const meldung = screen.getByRole('alert')
		expect(meldung.textContent).toBe('Bitte gib einen Namen mit 1 bis 40 Zeichen ein.')
		expect(feld.getAttribute('aria-describedby')).toContain(meldung.id)
		expect(fetchMock).toHaveBeenCalledTimes(1)
	})

	it('400: Meldung am Feld, Knopf wieder frei', async () => {
		const feld = await formular()
		fetchMock.mockResolvedValueOnce(json(400, { error: 'x' }))
		await tippe(feld, 'Mara')
		await beitreten()
		const meldung = await screen.findByRole('alert')
		expect(meldung.textContent).toBe(
			'Dieser Name enthält Zeichen, die hier nicht gehen (zum Beispiel manche Emojis). Bitte ändere ihn.',
		)
		expect(feld.getAttribute('aria-describedby')).toContain(meldung.id)
		expect((screen.getByRole('button', { name: 'Beitreten' }) as HTMLButtonElement).disabled).toBe(
			false,
		)
		expect(replace).not.toHaveBeenCalled()
	})

	it('429: nennt die Sekunden aus Retry-After', async () => {
		const feld = await formular()
		fetchMock.mockResolvedValueOnce(json(429, {}, { 'Retry-After': '30' }))
		await tippe(feld, 'Mara')
		await beitreten()
		expect((await screen.findByRole('alert')).textContent).toBe(
			'Zu viele Versuche, bitte in 30 Sekunden noch einmal.',
		)
	})

	it('409: kein Fehler, Hinweis „Du bist als Trainer angemeldet.“ mit Knopf', async () => {
		const feld = await formular()
		fetchMock.mockResolvedValueOnce(json(409, { error: 'x' }))
		await tippe(feld, 'Mara')
		await beitreten()
		expect(await screen.findByText('Du bist als Trainer angemeldet.')).toBeTruthy()
		expect(screen.getByRole('link', { name: 'Board öffnen' })).toBeTruthy()
		expect(screen.queryByRole('alert')).toBeNull()
	})

	it('Netzfehler: Meldung, danach erneut absenden möglich', async () => {
		const feld = await formular()
		fetchMock.mockRejectedValueOnce(new TypeError('offline'))
		await tippe(feld, 'Mara')
		await beitreten()
		expect((await screen.findByRole('alert')).textContent).toBe(
			'Keine Verbindung. Bitte prüfe dein Netz und versuche es noch einmal.',
		)
		fetchMock.mockResolvedValueOnce(json(200, { ok: true }))
		await beitreten()
		await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
	})
})
