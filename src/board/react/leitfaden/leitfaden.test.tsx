// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeitfadenDatei } from '../../content/types'
import { leitfadenUrl } from '../../content/modul'
import { vergissLeitfaden } from './daten'
import { istNachricht } from './kanal'
import { FUER_ALLE, LeitfadenAnsicht } from './LeitfadenAnsicht'
import LeitfadenFenster from './LeitfadenFenster'
import { LeitfadenSlot } from './LeitfadenSlot'

// Zählt, wie oft der Panel-Chunk geladen wird (lazy import in LeitfadenSlot; einmal je Testdatei, danach gecacht,
// deshalb prüft der Teilnehmer-Test als erster auf 0).
const chunk = vi.hoisted(() => ({ geladen: 0 }))
vi.mock('./Leitfaden', async (original) => {
	chunk.geladen++
	return original()
})

const DATEI: LeitfadenDatei = {
	version: 2,
	modul: 'primary',
	quelle: {
		repo: 'course-materials',
		commit: 'abc',
		handbuch: 'build/primary',
		importiertAm: '2026-10-15T00:00:00Z',
		dateien: { 'tag01.html': '0'.repeat(64) },
	},
	folien: [
		{
			frameId: 'frame:a',
			folie: 'tag01/03-agenda',
			gruppe: 'tag01',
			nr: '3',
			titel: 'Agenda Tag 1',
			format: 'Input',
			angaben: [
				{ label: 'Dauer', wert: '~5 Min.', vorschlag: true },
				{ label: 'Übung mit Trainerbetreuung', wert: 'ab 14:00', vorschlag: false },
				{ label: 'wiederkehrend', vorschlag: false },
			],
			html:
				'<h3>Ziel / Kernbotschaft</h3>\n<p>Die drei Blöcke nennen.</p>\n' +
				'<h3>Überleitung</h3>\n<p>„Weiter.“ <span class="lf-leise">→ Folie 4</span></p>',
		},
		{
			frameId: 'frame:b',
			folie: 'tag01/21-theke',
			gruppe: 'tag01',
			nr: 'T',
			titel: 'Theke',
			format: '',
			angaben: [],
			html: '<ul><li>Links ablegen <span class="lf-marke">Vorschlag</span></li></ul>',
		},
	],
}

const antwort = (status: number, body: unknown = { error: 'x' }) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
	vergissLeitfaden()
	fetchMock = vi.fn(async () => antwort(200, DATEI))
	vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const leitfadenAufrufe = () =>
	fetchMock.mock.calls.filter(([url]) => String(url).includes('/board/leitfaden')).length

describe('LeitfadenSlot (Gating im Board)', () => {
	const props = { offen: true, frameId: 'frame:a', onClose: () => {} }

	it('Teilnehmer: kein Panel, kein Chunk, keine Anfrage – auch wenn „offen“ gesetzt wäre', async () => {
		const { container } = render(<LeitfadenSlot staff={false} {...props} />)
		await act(() => new Promise((r) => setTimeout(r, 20)))
		expect(container.innerHTML).toBe('')
		expect(chunk.geladen).toBe(0)
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('Staff: Chunk ja, Daten erst beim ersten Öffnen, danach im Speicher; Inhalt folgt der Folie', async () => {
		const { container, rerender } = render(<LeitfadenSlot staff {...props} offen={false} />)
		await waitFor(() => expect(chunk.geladen).toBe(1))
		expect(container.querySelector('[data-leitfaden-panel]')).toBeNull()
		expect(fetchMock).not.toHaveBeenCalled()

		rerender(<LeitfadenSlot staff {...props} />)
		await waitFor(() =>
			expect(container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Agenda Tag 1'),
		)
		expect(fetchMock).toHaveBeenCalledWith(leitfadenUrl('primary'), {
			credentials: 'same-origin',
		})
		expect(container.querySelector('.lf-ort')?.textContent).toBe('Leitfaden · Tag01 · Folie 3')
		expect(
			Array.from(container.querySelectorAll('.lf-meta > span')).map((s) => s.textContent),
		).toEqual([
			'Input',
			'Dauer ~5 Min. · Vorschlag',
			'Übung mit Trainerbetreuung ab 14:00',
			'wiederkehrend',
		])
		expect(container.querySelectorAll('.lf-meta .lf-zeit')).toHaveLength(2)
		expect(container.querySelector('[data-leitfaden-text]')?.innerHTML).toContain(
			'<p>Die drei Blöcke nennen.</p>',
		)
		expect(container.querySelector('.lf-leise')?.textContent).toBe('→ Folie 4')

		rerender(<LeitfadenSlot staff {...props} frameId="frame:b" />)
		expect(container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Theke')
		// Theke hat keine Foliennummer; ohne Format und Angaben keine Chip-Zeile
		expect(container.querySelector('.lf-ort')?.textContent).toBe('Leitfaden · Tag01')
		expect(container.querySelector('.lf-meta')).toBeNull()

		rerender(<LeitfadenSlot staff {...props} frameId="frame:b" offen={false} />)
		expect(container.querySelector('[data-leitfaden-panel]')).toBeNull()
		rerender(<LeitfadenSlot staff {...props} frameId="frame:b" />)
		await waitFor(() =>
			expect(container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Theke'),
		)
		expect(leitfadenAufrufe()).toBe(1)
	})

	it('Bühne: offenes Panel blendet aus (nicht bedienbar) und steht danach wieder wie vorher da', async () => {
		const onClose = vi.fn()
		const { container, rerender } = render(<LeitfadenSlot staff {...props} onClose={onClose} />)
		await waitFor(() => expect(container.querySelector('[data-leitfaden-text]')).not.toBeNull())
		fireEvent.click(container.querySelector('[data-leitfaden-einklappen]')!)
		const panel = container.querySelector('[data-leitfaden-panel]')!

		rerender(<LeitfadenSlot staff {...props} onClose={onClose} verborgen />)
		// eingehängt (Zustand bleibt), aber ausgeblendet und aus dem Zugriff genommen
		expect(container.querySelector('[data-leitfaden-panel]')).toBe(panel)
		expect(panel.hasAttribute('data-verborgen')).toBe(true)
		expect(panel.getAttribute('aria-hidden')).toBe('true')
		expect(panel.hasAttribute('inert')).toBe(true)

		rerender(<LeitfadenSlot staff {...props} onClose={onClose} />)
		expect(container.querySelector('[data-leitfaden-panel]')).toBe(panel)
		expect(panel.hasAttribute('data-verborgen')).toBe(false)
		expect(panel.hasAttribute('aria-hidden')).toBe(false)
		expect(panel.hasAttribute('inert')).toBe(false)
		// wie vorher: eingeklappt, nicht geschlossen, kein neuer Abruf
		expect(panel.hasAttribute('data-eingeklappt')).toBe(true)
		expect(onClose).not.toHaveBeenCalled()
		expect(leitfadenAufrufe()).toBe(1)
	})

	it('Einklappen lässt nur den Kopf stehen; Schließen ruft onClose', async () => {
		const onClose = vi.fn()
		const { container } = render(<LeitfadenSlot staff {...props} onClose={onClose} />)
		await waitFor(() => expect(container.querySelector('[data-leitfaden-text]')).not.toBeNull())
		fireEvent.click(container.querySelector('[data-leitfaden-einklappen]')!)
		const panel = container.querySelector('[data-leitfaden-panel]')!
		expect(panel.hasAttribute('data-eingeklappt')).toBe(true)
		expect(container.querySelector('[data-leitfaden-text]')).toBeNull()
		expect(container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Agenda Tag 1')
		fireEvent.click(container.querySelector('[data-leitfaden-einklappen]')!)
		expect(container.querySelector('[data-leitfaden-text]')).not.toBeNull()
		fireEvent.click(container.querySelector('[data-leitfaden-schliessen]')!)
		expect(onClose).toHaveBeenCalledTimes(1)
	})
})

describe('öffentlicher Leitfaden des Kurses (manifest.leitfaden)', () => {
	const URL_PAKET = '/board-content/demo/leitfaden-oeffentlich.json'
	const props = {
		offen: true,
		frameId: 'frame:a',
		modul: 'demo',
		url: URL_PAKET,
		onClose: () => {},
	}

	it('Gast oder lokale Vorschau (kein Staff): Panel mit Datei aus dem Paket und der Zeile für alle', async () => {
		const { container } = render(<LeitfadenSlot staff={false} {...props} />)
		await waitFor(() =>
			expect(container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Agenda Tag 1'),
		)
		expect(fetchMock).toHaveBeenCalledWith(URL_PAKET, { credentials: 'same-origin' })
		expect(leitfadenAufrufe()).toBe(0)
		const zeile = container.querySelector('[data-leitfaden-fuer-alle]')
		expect(zeile?.textContent).toBe(
			'In diesem Kurs ist der Trainer-Leitfaden für alle sichtbar. Sonst sehen ihn nur Trainer und Freelancer.',
		)
		expect(zeile?.textContent).toBe(FUER_ALLE)
		// die Zeile steht ganz oben im Panel, vor dem Kopf
		expect(container.querySelector('[data-leitfaden-panel]')?.firstElementChild).toBe(zeile)
	})

	it('Staff nutzt dieselbe Quelle, ohne die Zeile', async () => {
		const { container } = render(<LeitfadenSlot staff {...props} />)
		await waitFor(() =>
			expect(container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Agenda Tag 1'),
		)
		expect(fetchMock).toHaveBeenCalledWith(URL_PAKET, { credentials: 'same-origin' })
		expect(container.querySelector('[data-leitfaden-fuer-alle]')).toBeNull()
	})

	it('Kurs ohne öffentlichen Leitfaden: Gast bekommt weder Panel noch Anfrage', async () => {
		const { container } = render(
			<LeitfadenSlot staff={false} offen frameId="frame:a" modul="demo" onClose={() => {}} />,
		)
		await act(() => new Promise((r) => setTimeout(r, 20)))
		expect(container.innerHTML).toBe('')
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('das Fenster lädt die vom Board gemeldete Datei und zeigt Besuchern die Zeile', async () => {
		const board = render(<LeitfadenSlot staff={false} {...props} offen={false} />)
		const fenster = render(<LeitfadenFenster />)
		await waitFor(() =>
			expect(fenster.container.querySelector('[data-leitfaden-titel]')?.textContent).toBe(
				'Agenda Tag 1',
			),
		)
		expect(fetchMock).toHaveBeenCalledWith(URL_PAKET, { credentials: 'same-origin' })
		await waitFor(() =>
			expect(fenster.container.querySelector('[data-leitfaden-fuer-alle]')).not.toBeNull(),
		)
		board.unmount()
	})

	it('Kanal: nur Adressen des Pakets oder eines eingefrorenen Standes', () => {
		const folie = (url: unknown) => istNachricht({ typ: 'folie', frameId: null, url })
		expect(folie('/board-content/demo/leitfaden-oeffentlich.json')).toBe(true)
		expect(folie('/board/inhalt/demo@0123456789ab/leitfaden-oeffentlich.json')).toBe(true)
		for (const url of [
			'https://evil.example/leitfaden-oeffentlich.json',
			'/board-content/../x/leitfaden-oeffentlich.json',
			'/board-content/demo/anders.json',
			'/board/inhalt/demo@xyz/leitfaden-oeffentlich.json',
			'//evil.example/board-content/demo/leitfaden-oeffentlich.json',
			7,
		]) {
			expect(folie(url), String(url)).toBe(false)
		}
	})
})

describe('LeitfadenAnsicht (Zustände)', () => {
	const ok = { stand: 'ok' as const, folien: new Map(DATEI.folien.map((f) => [f.frameId, f])) }
	const text = (c: HTMLElement) => c.querySelector('.lf-hinweis')?.textContent ?? ''

	it('Anzeigename der Gruppe aus dem Leitfaden (gruppenName) geht dem abgeleiteten vor', () => {
		const folie = { ...DATEI.folien[0], gruppe: 'create', gruppenName: 'Build your own' }
		const stand = { stand: 'ok' as const, folien: new Map([[folie.frameId, folie]]) }
		const { container } = render(
			<LeitfadenAnsicht stand={stand} frameId={folie.frameId} onNochmal={() => {}} />,
		)
		expect(container.querySelector('.lf-ort')?.textContent).toBe(
			`Leitfaden · Build your own · Folie ${folie.nr}`,
		)
	})

	it('Links im Leitfaden öffnen in neuem Tab ohne Opener und ersetzen das Board nie im selben Tab', () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null)
		const folie = {
			...DATEI.folien[0],
			html: '<p><a id="x" href="https://evil.test/g">Link</a></p>',
		}
		const stand = { stand: 'ok' as const, folien: new Map([[folie.frameId, folie]]) }
		const { container } = render(
			<LeitfadenAnsicht stand={stand} frameId={folie.frameId} onNochmal={() => {}} />,
		)
		const a = container.querySelector('#x')!
		expect(a.getAttribute('target')).toBe('_blank')
		expect(a.getAttribute('rel')).toBe('noopener noreferrer')
		// Zweite Linie: ohne die Attribute wird die Navigation im selben Tab trotzdem verhindert.
		a.removeAttribute('target')
		a.removeAttribute('rel')
		const click = new MouseEvent('click', { bubbles: true, cancelable: true })
		a.dispatchEvent(click)
		expect(click.defaultPrevented).toBe(true)
		expect(open).toHaveBeenCalledWith('https://evil.test/g', '_blank', 'noopener,noreferrer')
		open.mockRestore()
	})

	it('Übersicht, unbekannte Folie, Warten aufs Board, Laden', () => {
		const noop = () => {}
		const { container, rerender } = render(
			<LeitfadenAnsicht stand={ok} frameId={null} onNochmal={noop} />,
		)
		expect(text(container)).toMatch(/Steuere eine Folie an/)
		rerender(<LeitfadenAnsicht stand={ok} frameId="frame:x" onNochmal={noop} />)
		expect(text(container)).toBe('Für diese Folie gibt es keinen Leitfaden.')
		rerender(<LeitfadenAnsicht stand={ok} frameId={undefined} onNochmal={noop} />)
		expect(text(container)).toMatch(/Warte auf das Board/)
		rerender(<LeitfadenAnsicht stand={{ stand: 'laden' }} frameId="frame:a" onNochmal={noop} />)
		expect(text(container)).toBe('Lade Leitfaden …')
	})

	it('404 (Modul ohne Leitfaden): ruhiger Hinweis ohne Wiederholen', () => {
		const { container } = render(
			<LeitfadenAnsicht
				stand={{ stand: 'fehler', status: 404 }}
				frameId="frame:a"
				onNochmal={() => {}}
			/>,
		)
		expect(text(container)).toBe('Für dieses Modul gibt es keinen Leitfaden.')
		expect(container.querySelector('.lf-nochmal')).toBeNull()
	})

	it('Fehler: 403 und 401 ohne Wiederholen, sonst mit', () => {
		const nochmal = vi.fn()
		const { container, rerender } = render(
			<LeitfadenAnsicht
				stand={{ stand: 'fehler', status: 403 }}
				frameId="frame:a"
				onNochmal={nochmal}
			/>,
		)
		expect(text(container)).toMatch(/nur für Trainer und Freelancer/)
		expect(container.querySelector('.lf-nochmal')).toBeNull()
		rerender(
			<LeitfadenAnsicht
				stand={{ stand: 'fehler', status: 0 }}
				frameId="frame:a"
				onNochmal={nochmal}
			/>,
		)
		fireEvent.click(container.querySelector('.lf-nochmal')!)
		expect(nochmal).toHaveBeenCalledTimes(1)
	})
})

describe('Leitfaden je Modul', () => {
	it('das Panel holt den Leitfaden des Moduls vom Board', async () => {
		render(<LeitfadenSlot staff offen frameId="frame:a" modul="second" onClose={() => {}} />)
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith('/board/leitfaden/second', {
				credentials: 'same-origin',
			}),
		)
	})

	it('Modul ohne Leitfaden (Server 404): das Panel sagt es, ohne Fehler', async () => {
		fetchMock.mockImplementation(async () =>
			antwort(404, { error: 'Kein Leitfaden für dieses Modul' }),
		)
		const { container } = render(
			<LeitfadenSlot staff offen frameId="frame:a" modul="trail" onClose={() => {}} />,
		)
		await waitFor(() =>
			expect(container.querySelector('.lf-hinweis')?.textContent).toBe(
				'Für dieses Modul gibt es keinen Leitfaden.',
			),
		)
		expect(fetchMock).toHaveBeenCalledWith('/board/leitfaden/trail', {
			credentials: 'same-origin',
		})
		expect(container.querySelector('.lf-nochmal')).toBeNull()
		expect(container.querySelector('[data-leitfaden-text]')).toBeNull()
	})

	it('das Fenster nimmt das Modul aus /auth/status', async () => {
		fetchMock.mockImplementation(async (url: string) =>
			url === '/auth/status'
				? antwort(200, {
						authenticated: true,
						rootFolder: 'primary',
						defaultModul: 'primary',
						user: {
							email: 'e@example.com',
							name: 'Eva',
							role: 'trainer',
							courseId: '010',
							modul: 'second',
						},
					})
				: antwort(200, DATEI),
		)
		render(<LeitfadenFenster />)
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith('/board/leitfaden/second', {
				credentials: 'same-origin',
			}),
		)
		expect(fetchMock).not.toHaveBeenCalledWith('/board/leitfaden/primary', expect.anything())
	})
})

describe('Leitfaden-Fenster (/leitfaden)', () => {
	it('folgt der aktuellen Folie des Boards im selben Browser (BroadcastChannel)', async () => {
		const board = render(<LeitfadenSlot staff offen={false} frameId="frame:a" onClose={() => {}} />)
		const fenster = render(<LeitfadenFenster />)
		// Fenster fragt nach, das Board antwortet mit seiner Folie
		await waitFor(() =>
			expect(fenster.container.querySelector('[data-leitfaden-titel]')?.textContent).toBe(
				'Agenda Tag 1',
			),
		)
		// Titel setzt ein Effekt nach dem Rendern (unter Last einen Takt später)
		await waitFor(() => expect(document.title).toBe('Leitfaden · Agenda Tag 1'))
		board.rerender(<LeitfadenSlot staff offen={false} frameId="frame:b" onClose={() => {}} />)
		await waitFor(() =>
			expect(fenster.container.querySelector('[data-leitfaden-titel]')?.textContent).toBe('Theke'),
		)
		board.rerender(<LeitfadenSlot staff offen={false} frameId={null} onClose={() => {}} />)
		await waitFor(() =>
			expect(fenster.container.querySelector('.lf-hinweis')?.textContent).toMatch(/Steuere/),
		)
	})

	it('Modul aus der Board-Nachricht schlägt das Anmelde-Modul; wechselt das Board, wechselt das Fenster mit', async () => {
		// Anmeldung (Cookie) ist AAE, das Board, das das Fenster geöffnet hat, aber Primary (Board-Wechsel im Menü
		// oder zweiter Tab mit AAE-Invite)
		const AAE_DATEI: LeitfadenDatei = {
			...DATEI,
			modul: 'second',
			folien: [{ ...DATEI.folien[0], frameId: 'frame:x', titel: 'AAE-Intro' }],
		}
		fetchMock.mockImplementation(async (url: string) =>
			url === '/auth/status'
				? antwort(200, {
						authenticated: true,
						rootFolder: 'primary',
						defaultModul: 'primary',
						user: {
							email: 't@example.com',
							name: 'Tina',
							role: 'trainer',
							courseId: '001',
							modul: 'second',
							boards: [
								{ modul: 'primary', name: 'Primary' },
								{ modul: 'second', name: 'Second' },
							],
						},
					})
				: url === '/board/leitfaden/second'
					? antwort(200, AAE_DATEI)
					: antwort(200, DATEI),
		)
		const board = render(
			<LeitfadenSlot staff offen={false} frameId="frame:a" modul="primary" onClose={() => {}} />,
		)
		const fenster = render(<LeitfadenFenster />)
		await waitFor(() =>
			expect(fenster.container.querySelector('[data-leitfaden-titel]')?.textContent).toBe(
				'Agenda Tag 1',
			),
		)
		expect(fetchMock).toHaveBeenCalledWith('/board/leitfaden/primary', {
			credentials: 'same-origin',
		})
		// auch wenn die Anmeldung erst nach der Board-Nachricht ankommt: das Board-Modul bleibt
		await new Promise((r) => setTimeout(r, 50))
		expect(fenster.container.querySelector('[data-leitfaden-titel]')?.textContent).toBe(
			'Agenda Tag 1',
		)

		board.rerender(
			<LeitfadenSlot staff offen={false} frameId="frame:x" modul="second" onClose={() => {}} />,
		)
		await waitFor(() =>
			expect(fenster.container.querySelector('[data-leitfaden-titel]')?.textContent).toBe(
				'AAE-Intro',
			),
		)
	})

	it('Teilnehmer bekommt vom Server 403 und sieht nur den Hinweis', async () => {
		fetchMock.mockImplementation(async () => antwort(403))
		const { container } = render(<LeitfadenFenster />)
		await waitFor(() =>
			expect(container.querySelector('.lf-hinweis')?.textContent).toMatch(
				/nur für Trainer und Freelancer/,
			),
		)
		expect(container.querySelector('[data-leitfaden-text]')).toBeNull()
	})
})

describe('Kanal Board ↔ Fenster', () => {
	it('Nachricht „folie“ mit Modul (Ordnername) oder ohne; Frage ohne Daten', () => {
		expect(istNachricht({ typ: 'folie', frameId: 'frame:a', modul: 'second' })).toBe(true)
		expect(istNachricht({ typ: 'folie', frameId: null, modul: 'primary' })).toBe(true)
		expect(istNachricht({ typ: 'folie', frameId: 'frame:a' })).toBe(true)
		expect(istNachricht({ typ: 'frage' })).toBe(true)
	})

	it('weist ungültige Module und Nachrichten ab', () => {
		for (const modul of ['', '../x', 'A', 'a b', 'x'.repeat(41), 7, null]) {
			expect(istNachricht({ typ: 'folie', frameId: 'frame:a', modul })).toBe(false)
		}
		expect(istNachricht({ typ: 'folie', frameId: 3 })).toBe(false)
		expect(istNachricht({ typ: 'andere' })).toBe(false)
		expect(istNachricht(null)).toBe(false)
	})
})
