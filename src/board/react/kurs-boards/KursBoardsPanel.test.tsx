// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { heute, vorschauName, type KursBoardInfo } from './api'
import KursBoardsPanel from './KursBoardsPanel'

const copyMock = vi.fn(async (_text: string) => {})
vi.mock('../copy-text', () => ({ copyText: (t: string) => copyMock(t) }))
const zurVorlageMock = vi.fn()
const offenesBoardMock = vi.fn((id: string): boolean => id === '')
vi.mock('./api', async (original) => ({
	...(await original<typeof import('./api')>()),
	geheZurVorlage: (m: string) => zurVorlageMock(m),
	istOffenesBoard: (id: string) => offenesBoardMock(id),
}))

const TOKEN = 'T'.repeat(32)
const TOKEN2 = 'N'.repeat(32)
const BOARDS = [
	{ modul: 'primary', name: 'Primary' },
	{ modul: 'trail', name: 'Trail' },
]
const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function info(id: string, extra: Partial<KursBoardInfo> = {}): KursBoardInfo {
	return {
		id,
		modul: 'trail',
		datum: '2026-11-19',
		trainer: 'Mara',
		gruppe: '3',
		name: `Board ${id}`,
		stand: 'trail@0123456789ab',
		erstelltVonName: 'Mara',
		erstelltAm: '2026-11-19T08:00:00.000Z',
		eigenes: true,
		darfLinkErneuern: true,
		darfLoeschen: true,
		link: { token: TOKEN, version: 1, erneuertAm: null },
		...extra,
	}
}

let fetchMock: ReturnType<typeof vi.fn>
let liste: KursBoardInfo[]

beforeEach(() => {
	liste = [
		info('k-2026-11-19-trail-aaaaaa'),
		info('k-2026-11-18-trail-bbbbbb', {
			eigenes: false,
			darfLinkErneuern: false,
			darfLoeschen: false,
			erstelltVonName: 'Anna',
		}),
	]
	fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
		if (url === '/board/kurs-boards' && !init?.method) return json(200, { boards: liste })
		return json(404, { error: 'x' })
	})
	vi.stubGlobal('fetch', fetchMock)
	copyMock.mockClear()
	copyMock.mockImplementation(async () => {})
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const oeffne = (onClose = vi.fn(), modul = 'trail') => {
	render(<KursBoardsPanel boards={BOARDS} modul={modul} trainerName="Mara" onClose={onClose} />)
	return onClose
}
const zeigeFormular = async () => {
	fireEvent.click(await screen.findByRole('button', { name: 'Neues Kurs-Board' }))
	return screen.getByLabelText('Gruppe') as HTMLInputElement
}
const vorschau = () => document.querySelector('[data-kb-vorschau]')!.textContent

describe('Liste', () => {
	it('lädt erst beim Öffnen, zeigt den Ladezustand und dann die Zeilen in Serverreihenfolge', async () => {
		expect(fetchMock).not.toHaveBeenCalled()
		oeffne()
		expect(screen.getByText('Kurs-Boards werden geladen …')).toBeTruthy()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		expect(fetchMock).toHaveBeenCalledTimes(1)
		const zeilen = [...document.querySelectorAll('[data-kb-board]')]
		expect(zeilen.map((z) => z.getAttribute('data-kb-board'))).toEqual([
			'k-2026-11-19-trail-aaaaaa',
			'k-2026-11-18-trail-bbbbbb',
		])
		expect(zeilen[1].textContent).toContain('Angelegt von Anna')
		expect(
			within(zeilen[0] as HTMLElement)
				.getByText('Öffnen')
				.getAttribute('href'),
		).toBe('/?board=k-2026-11-19-trail-aaaaaa')
	})

	it('Link erneuern gibt es nur bei darfLinkErneuern', async () => {
		oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		const zeilen = document.querySelectorAll('[data-kb-board]')
		expect(zeilen[0].querySelector('[data-kb-erneuern]')).not.toBeNull()
		expect(zeilen[1].querySelector('[data-kb-erneuern]')).toBeNull()
	})

	it('leer: Satz und Knopf zum Anlegen', async () => {
		liste = []
		oeffne()
		expect(await screen.findByText('Noch kein Kurs-Board angelegt.')).toBeTruthy()
		fireEvent.click(screen.getByRole('button', { name: 'Neues Kurs-Board' }))
		expect(screen.getByRole('heading', { name: 'Neues Kurs-Board' })).toBeTruthy()
	})

	it('Fehler mit „Noch einmal versuchen“', async () => {
		fetchMock.mockResolvedValueOnce(json(500, { error: 'kaputt' }))
		oeffne()
		expect((await screen.findByRole('alert')).textContent).toBe('kaputt')
		fireEvent.click(screen.getByRole('button', { name: 'Noch einmal versuchen' }))
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('Link kopieren: kopiert <origin>/g/<token> und meldet „Kopiert“', async () => {
		oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		const zeile = document.querySelector('[data-kb-board]') as HTMLElement
		await act(async () => {
			fireEvent.click(within(zeile).getByRole('button', { name: 'Link kopieren' }))
		})
		expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/g/${TOKEN}`)
		expect(within(zeile).getByRole('button', { name: 'Kopiert' })).toBeTruthy()
		expect(zeile.querySelector('[aria-live="polite"]')?.textContent).toContain('kopiert')
	})
})

describe('Link erneuern', () => {
	it('fragt vorher nach, Abbrechen ändert nichts', async () => {
		oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		fireEvent.click(document.querySelector('[data-kb-erneuern]')!)
		expect(
			screen.getByText(
				'Der alte Link gilt danach nicht mehr. Wer über ihn auf dem Board ist, muss mit dem neuen Link neu beitreten.',
			),
		).toBeTruthy()
		fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
		expect(document.querySelector('[data-kb-frage]')).toBeNull()
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST')).toHaveLength(0)
	})

	it('Bestätigen: Anfrage, Liste neu, neuer Link zum Kopieren', async () => {
		fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
			if (init?.method === 'POST' && url.endsWith('/link')) {
				liste[0] = { ...liste[0], link: { token: TOKEN2, version: 2, erneuertAm: 'jetzt' } }
				return json(200, { link: liste[0].link })
			}
			return json(200, { boards: liste })
		})
		oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		fireEvent.click(document.querySelector('[data-kb-erneuern]')!)
		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Neuen Link erstellen' }))
		})
		const aufruf = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!
		expect(aufruf[0]).toBe('/board/kurs-boards/k-2026-11-19-trail-aaaaaa/link')
		const box = await waitFor(() => {
			const el = document.querySelector('[data-kb-neuer-link]')
			expect(el).not.toBeNull()
			return el as HTMLElement
		})
		expect((box.querySelector('[data-kb-link]') as HTMLInputElement).value).toBe(
			`${window.location.origin}/g/${TOKEN2}`,
		)
		await act(async () => {
			fireEvent.click(within(box).getByRole('button', { name: 'Link kopieren' }))
		})
		expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/g/${TOKEN2}`)
		expect(within(box).getByRole('button', { name: 'Kopiert' })).toBeTruthy()
		// Die Liste wurde neu geladen (zweiter GET)
		expect(fetchMock.mock.calls.filter((c) => !c[1]?.method)).toHaveLength(2)
	})

	it('Serverfehler erscheint in der Zeile', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
			init?.method === 'POST'
				? json(403, { error: 'Nicht erlaubt' })
				: json(200, { boards: liste }),
		)
		oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		fireEvent.click(document.querySelector('[data-kb-erneuern]')!)
		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Neuen Link erstellen' }))
		})
		expect((await screen.findByRole('alert')).textContent).toBe('Nicht erlaubt')
	})
})

describe('Löschen', () => {
	const ID = 'k-2026-11-19-trail-aaaaaa'
	const NAME = `Board ${ID}`
	const frage = () => document.querySelector('[data-kb-loeschen-frage]') as HTMLElement
	const feld = () => document.querySelector('[data-kb-loeschen-name]') as HTMLInputElement
	const knopf = () => document.querySelector('[data-kb-loeschen-ja]') as HTMLButtonElement
	const oeffneFrage = async () => {
		oeffne()
		await screen.findByText(NAME)
		fireEvent.click(document.querySelector('[data-kb-loeschen]')!)
	}

	beforeEach(() => {
		zurVorlageMock.mockClear()
		offenesBoardMock.mockReturnValue(false)
	})

	it('„Löschen“ nur bei darfLoeschen', async () => {
		oeffne()
		await screen.findByText(NAME)
		expect(document.querySelectorAll('[data-kb-loeschen]')).toHaveLength(1)
		expect(
			document.querySelector(`[data-kb-board="k-2026-11-18-trail-bbbbbb"] [data-kb-loeschen]`),
		).toBeNull()
	})

	it('sagt klar, was verloren geht; der Knopf ist erst bei genau diesem Namen aktiv', async () => {
		await oeffneFrage()
		expect(frage().textContent).toContain('Notizen, Zeichnungen, Dateien und Quiz-Ergebnisse')
		expect(frage().textContent).toContain('nicht rückgängig')
		expect(knopf().disabled).toBe(true)
		fireEvent.change(feld(), { target: { value: NAME.slice(0, -1) } })
		expect(knopf().disabled).toBe(true)
		fireEvent.change(feld(), { target: { value: NAME.toLowerCase() } })
		expect(knopf().disabled).toBe(true)
		fireEvent.change(feld(), { target: { value: `${NAME} ` } })
		expect(knopf().disabled).toBe(true)
		fireEvent.change(feld(), { target: { value: NAME } })
		expect(knopf().disabled).toBe(false)
		fireEvent.change(feld(), { target: { value: `${NAME}x` } })
		expect(knopf().disabled).toBe(true)
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'DELETE')).toHaveLength(0)
	})

	it('Abbrechen schließt die Nachfrage ohne Anfrage', async () => {
		await oeffneFrage()
		fireEvent.click(within(frage()).getByRole('button', { name: 'Abbrechen' }))
		expect(frage()).toBeNull()
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'DELETE')).toHaveLength(0)
	})

	it('Bestätigen: DELETE mit dem Namen, Liste neu, Meldung „ist gelöscht“', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
			if (init?.method === 'DELETE') {
				liste = liste.slice(1)
				return json(200, { id: ID, dateienEntfernt: true })
			}
			return json(200, { boards: liste })
		})
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		const aufruf = fetchMock.mock.calls.find((c) => c[1]?.method === 'DELETE')!
		expect(aufruf[0]).toBe(`/board/kurs-boards/${ID}`)
		expect(JSON.parse(aufruf[1].body)).toEqual({ name: NAME })
		await waitFor(() => expect(document.querySelector('[data-kb-geloescht]')).not.toBeNull())
		expect(document.querySelector('[data-kb-geloescht]')!.textContent).toContain(
			`${NAME} ist gelöscht.`,
		)
		expect(document.querySelector(`[data-kb-board="${ID}"]`)).toBeNull()
		expect(zurVorlageMock).not.toHaveBeenCalled()
	})

	it('bleiben Dateien auf dem Server, zeigt die Meldung den Hinweis', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
			init?.method === 'DELETE'
				? json(200, { id: ID, dateienEntfernt: false, hinweis: 'Dateien bleiben liegen.' })
				: json(200, { boards: liste }),
		)
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		await waitFor(() => expect(document.querySelector('[data-kb-geloescht]')).not.toBeNull())
		expect(document.querySelector('[data-kb-geloescht]')!.textContent).toContain(
			'Dateien bleiben liegen.',
		)
	})

	it('Serverfehler erscheint in der Nachfrage, sie bleibt offen', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
			init?.method === 'DELETE'
				? json(403, { error: 'Nur Trainer oder wer das Board angelegt hat, darf es löschen' })
				: json(200, { boards: liste }),
		)
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		expect((await within(frage()).findByRole('alert')).textContent).toContain('darf es löschen')
		expect(frage()).not.toBeNull()
	})

	it('Enter mit nur einem Teil des Namens sendet nichts', async () => {
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME.slice(0, -1) } })
		fireEvent.submit(frage())
		await act(async () => {})
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'DELETE')).toHaveLength(0)
	})

	it('ein Doppelklick auf „Endgültig löschen“ sendet genau eine Anfrage', async () => {
		let antwort: (r: Response) => void = () => {}
		fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
			init?.method === 'DELETE'
				? new Promise<Response>((r) => (antwort = r))
				: Promise.resolve(json(200, { boards: liste })),
		)
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
			fireEvent.click(knopf())
			fireEvent.submit(frage())
		})
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'DELETE')).toHaveLength(1)
		await act(async () => antwort(json(200, { id: ID, dateienEntfernt: true })))
	})

	it('404 beim Löschen heißt „schon gelöscht“: Zeile verschwindet, Liste wird neu geladen', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
			if (init?.method === 'DELETE') {
				liste = liste.slice(1)
				return json(404, { error: 'Kurs-Board nicht gefunden' })
			}
			return json(200, { boards: liste })
		})
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		await waitFor(() => expect(document.querySelector('[data-kb-geloescht]')).not.toBeNull())
		expect(document.querySelector(`[data-kb-board="${ID}"]`)).toBeNull()
		expect(document.querySelector('[data-kb-loeschen-frage]')).toBeNull()
		expect(zurVorlageMock).not.toHaveBeenCalled()
	})

	it('404 bei einem Wiederholungsversuch: Zeile weg, mit Hinweis auf mögliche Reste', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
			if (init?.method === 'DELETE') {
				liste = liste.slice(1)
				return json(404, { error: 'Kurs-Board nicht gefunden' })
			}
			return json(200, { boards: liste })
		})
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		await waitFor(() => expect(document.querySelector('[data-kb-geloescht]')).not.toBeNull())
		const text = document.querySelector('[data-kb-geloescht]')!.textContent!
		expect(text).toContain('schon gelöscht')
		expect(text).toContain('Administration')
		expect(document.querySelector(`[data-kb-board="${ID}"]`)).toBeNull()
	})

	it('Antwort 200 mit unlesbarem Rumpf gilt als gelöscht, ohne Fehlermeldung', async () => {
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
			if (init?.method === 'DELETE') {
				liste = liste.slice(1)
				return new Response('<html>', { status: 200 })
			}
			return json(200, { boards: liste })
		})
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		await waitFor(() => expect(document.querySelector('[data-kb-geloescht]')).not.toBeNull())
		expect(document.querySelector('[role="alert"]')).toBeNull()
		expect(document.querySelector(`[data-kb-board="${ID}"]`)).toBeNull()
		expect(document.querySelector('[data-kb-geloescht]')!.textContent).not.toContain(
			'Administration',
		)
	})

	it('wer das Board löscht, auf dem er gerade ist, landet in der Vorlage', async () => {
		offenesBoardMock.mockImplementation((id: string) => id === ID)
		fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
			init?.method === 'DELETE'
				? json(200, { id: ID, dateienEntfernt: true })
				: json(200, { boards: liste }),
		)
		await oeffneFrage()
		fireEvent.change(feld(), { target: { value: NAME } })
		await act(async () => {
			fireEvent.click(knopf())
		})
		await waitFor(() => expect(zurVorlageMock).toHaveBeenCalledWith('trail'))
	})
})

describe('Neues Kurs-Board', () => {
	it('Vorbelegung: Modul des offenen Boards, heute, Name des Kontos; Platzhalter', async () => {
		oeffne(vi.fn(), 'trail')
		await zeigeFormular()
		expect((screen.getByLabelText('Modul') as HTMLSelectElement).value).toBe('trail')
		expect((screen.getByLabelText('Datum') as HTMLInputElement).value).toBe(heute())
		expect(screen.getByLabelText('Datum').getAttribute('type')).toBe('date')
		const trainer = screen.getByLabelText('Trainer') as HTMLInputElement
		expect(trainer.value).toBe('Mara')
		expect(trainer.placeholder).toBe('Name des Trainers')
		expect((screen.getByLabelText('Gruppe') as HTMLInputElement).placeholder).toBe('Nr.')
		expect(document.activeElement).toBe(screen.getByLabelText('Modul'))
	})

	it('Vorschau ändert sich live nach dem Schema des Servers', async () => {
		oeffne()
		const gruppe = await zeigeFormular()
		fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '2026-12-01' } })
		fireEvent.change(screen.getByLabelText('Modul'), { target: { value: 'primary' } })
		fireEvent.change(screen.getByLabelText('Trainer'), { target: { value: ' Anna Beispiel ' } })
		fireEvent.change(gruppe, { target: { value: ' 2 ' } })
		expect(vorschau()).toBe('2026-12-01 Primary Anna Beispiel Gruppe 2')
	})

	it('Vorschau entspricht dem Namen des Servers (kursBoardName), feste Beispiele', () => {
		// Fest geschrieben: `kursBoardName` (server/board/kurs-boards.ts) füllt dasselbe Muster mit denselben Werten.
		expect(
			vorschauName({ datum: '2026-11-19', modulName: 'Trail', trainer: 'Mara', gruppe: '3' }),
		).toBe('2026-11-19 Trail Mara Gruppe 3')
		expect(
			vorschauName({
				datum: '2027-01-05',
				modulName: 'Second',
				trainer: 'Ana Müller',
				gruppe: '12a',
			}),
		).toBe('2027-01-05 Second Ana Müller Gruppe 12a')
	})

	it('Vorschau und Datum folgen den Einstellungen, die der Server mit der Liste schickt', async () => {
		fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
			url === '/board/kurs-boards' && !init?.method
				? json(200, {
						boards: liste,
						namensmuster: '{date} Workshop {course} {trainer} Gruppe {group}',
						zeitzone: 'Pacific/Kiritimati',
					})
				: json(404, { error: 'x' }),
		)
		oeffne()
		const gruppe = await zeigeFormular()
		expect((screen.getByLabelText('Datum') as HTMLInputElement).value).toBe(
			heute('Pacific/Kiritimati'),
		)
		fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '2026-12-01' } })
		fireEvent.change(screen.getByLabelText('Trainer'), { target: { value: 'Anna' } })
		fireEvent.change(gruppe, { target: { value: '2' } })
		expect(vorschau()).toBe('2026-12-01 Workshop Trail Anna Gruppe 2')
	})

	it('leere Felder und zu lange Texte: Meldung am Feld, keine Anfrage', async () => {
		oeffne()
		const gruppe = await zeigeFormular()
		fireEvent.change(screen.getByLabelText('Trainer'), { target: { value: 'x'.repeat(41) } })
		fireEvent.click(screen.getByRole('button', { name: 'Kurs-Board anlegen' }))
		const fehler = [...document.querySelectorAll('[data-kb-fehler]')]
		expect(fehler.map((f) => f.getAttribute('data-kb-fehler'))).toEqual(['trainer', 'gruppe'])
		expect(screen.getByLabelText('Trainer').getAttribute('aria-invalid')).toBe('true')
		expect(gruppe.getAttribute('aria-describedby')).toBe('kb-gruppe-fehler')
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST')).toHaveLength(0)
	})

	it('400 mit Feld: Meldung am genannten Feld', async () => {
		fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
			init?.method === 'POST'
				? json(400, {
						error: 'Bitte ein gültiges Datum im Format JJJJ-MM-TT angeben.',
						feld: 'datum',
					})
				: json(200, { boards: liste }),
		)
		oeffne()
		const gruppe = await zeigeFormular()
		fireEvent.change(gruppe, { target: { value: '3' } })
		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Kurs-Board anlegen' }))
		})
		expect(document.querySelector('[data-kb-fehler="datum"]')?.textContent).toBe(
			'Bitte ein gültiges Datum im Format JJJJ-MM-TT angeben.',
		)
		expect(document.querySelector('[data-kb-meldung]')).toBeNull()
		expect(
			(screen.getByRole('button', { name: 'Kurs-Board anlegen' }) as HTMLButtonElement).disabled,
		).toBe(false)
	})

	it('502 ohne Feld: Meldung im Dialog, Formular bleibt', async () => {
		fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
			init?.method === 'POST'
				? json(502, { error: 'Die Folien des Moduls konnten nicht geholt werden.' })
				: json(200, { boards: liste }),
		)
		oeffne()
		const gruppe = await zeigeFormular()
		fireEvent.change(gruppe, { target: { value: '3' } })
		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Kurs-Board anlegen' }))
		})
		expect(document.querySelector('[data-kb-meldung]')?.textContent).toBe(
			'Die Folien des Moduls konnten nicht geholt werden.',
		)
		expect(document.querySelector('[data-kb-fehler]')).toBeNull()
		expect((screen.getByLabelText('Gruppe') as HTMLInputElement).value).toBe('3')
	})

	it('während des Anlegens gesperrt: „Wird angelegt …“, kein zweiter Aufruf', async () => {
		let fertig!: (r: Response) => void
		fetchMock.mockImplementation((_u: string, init?: RequestInit) =>
			init?.method === 'POST'
				? new Promise<Response>((res) => (fertig = res))
				: Promise.resolve(json(200, { boards: liste })),
		)
		oeffne()
		const gruppe = await zeigeFormular()
		fireEvent.change(gruppe, { target: { value: '3' } })
		fireEvent.click(screen.getByRole('button', { name: 'Kurs-Board anlegen' }))
		const knopf = await screen.findByRole('button', { name: 'Wird angelegt …' })
		expect((knopf as HTMLButtonElement).disabled).toBe(true)
		fireEvent.submit(knopf.closest('form')!)
		expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST')).toHaveLength(1)
		await act(async () => {
			fertig(json(500, { error: 'Das Board konnte nicht angelegt werden.' }))
		})
	})

	it('Erfolg: Name, Erklärung, Link zum Markieren, Kopieren, Board öffnen, Hinweise', async () => {
		const neu = info('k-2026-11-19-trail-cccccc', {
			name: '2026-11-19 Trail Mara Gruppe 3',
		})
		fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
			init?.method === 'POST'
				? json(201, { board: neu, link: neu.link, hinweise: ['Datei in der Vorlage fehlt: a.png'] })
				: json(200, { boards: liste }),
		)
		oeffne()
		const gruppe = await zeigeFormular()
		fireEvent.change(gruppe, { target: { value: '3' } })
		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Kurs-Board anlegen' }))
		})
		const body = JSON.parse(fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')![1].body)
		expect(body).toEqual({
			modul: 'trail',
			datum: heute(),
			trainer: 'Mara',
			gruppe: '3',
		})
		const box = document.querySelector('[data-kb-angelegt]') as HTMLElement
		expect(within(box).getByText(neu.name)).toBeTruthy()
		expect(
			within(box).getByText(
				/Teilnehmende öffnen ihn|Mit diesem Link kommen Teilnehmende aufs Board/,
			),
		).toBeTruthy()
		expect((box.querySelector('[data-kb-link]') as HTMLInputElement).value).toBe(
			`${window.location.origin}/g/${TOKEN}`,
		)
		expect(document.querySelector('[data-kb-hinweise]')?.textContent).toContain(
			'Datei in der Vorlage fehlt: a.png',
		)
		await act(async () => {
			fireEvent.click(within(box).getByRole('button', { name: 'Link kopieren' }))
		})
		expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/g/${TOKEN}`)
		expect(within(box).getByRole('button', { name: 'Kopiert' })).toBeTruthy()
		expect(box.querySelector('[role="status"]')?.textContent).toBe('Kopiert')
		expect(within(box).getByRole('link', { name: 'Board öffnen' }).getAttribute('href')).toBe(
			'/?board=k-2026-11-19-trail-cccccc',
		)
	})
})

describe('Tastatur', () => {
	it('Fokus liegt beim Öffnen im Dialog, Escape schließt', async () => {
		const onClose = oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		const dialog = screen.getByRole('dialog', { name: 'Kurs-Boards' })
		expect(dialog.contains(document.activeElement)).toBe(true)
		fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
		expect(onClose).toHaveBeenCalledTimes(1)
	})

	it('Fokus kehrt beim Schließen zum Auslöser zurück', async () => {
		const ausloeser = document.createElement('button')
		document.body.appendChild(ausloeser)
		ausloeser.focus()
		const { unmount } = render(
			<KursBoardsPanel boards={BOARDS} modul="trail" trainerName="M" onClose={() => {}} />,
		)
		expect(document.activeElement).not.toBe(ausloeser)
		unmount()
		expect(document.activeElement).toBe(ausloeser)
		ausloeser.remove()
	})

	it('Tab bleibt im Dialog (vom letzten Element zum ersten, rückwärts zum letzten)', async () => {
		oeffne()
		await screen.findByText('Board k-2026-11-19-trail-aaaaaa')
		const dialog = screen.getByRole('dialog')
		const alle = [...dialog.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')]
		alle[alle.length - 1].focus()
		fireEvent.keyDown(alle[alle.length - 1], { key: 'Tab' })
		expect(document.activeElement).toBe(alle[0])
		fireEvent.keyDown(alle[0], { key: 'Tab', shiftKey: true })
		expect(document.activeElement).toBe(alle[alle.length - 1])
	})

	it('Escape im Formular schließt das Panel', async () => {
		const onClose = oeffne()
		await zeigeFormular()
		fireEvent.keyDown(screen.getByLabelText('Gruppe'), { key: 'Escape' })
		expect(onClose).toHaveBeenCalledTimes(1)
	})
})
