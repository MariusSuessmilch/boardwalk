// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoardLoss } from '../../sync'
import { ConnectionNotices } from './ConnectionNotices'

const copyText = vi.hoisted(() => vi.fn<(text: string) => Promise<void>>(async () => {}))
vi.mock('../copy-text', () => ({ copyText }))

afterEach(() => {
	cleanup()
	copyText.mockReset()
	copyText.mockImplementation(async () => {})
})

const noop = () => {}
const notice = (c: HTMLElement, kind: string) => c.querySelector(`[data-notice="${kind}"]`)

describe('ConnectionNotices: Banner ohne Verbindung', () => {
	it('offline: gut sichtbarer Hinweis, dass erst nach dem Wiederverbinden gespeichert wird', () => {
		const { container } = render(
			<ConnectionNotices status="offline" unsent={false} loss={null} onDismissLoss={noop} />,
		)
		const banner = notice(container, 'offline')
		expect(banner?.getAttribute('role')).toBe('status')
		expect(banner?.textContent).toContain('Keine Verbindung zum Server.')
		expect(banner?.textContent).toContain('erst gespeichert, wenn die Verbindung wieder steht')
		expect(container.querySelector('[data-notice-unsent]')).toBeNull()
	})

	it('offline mit nicht gesendeten Änderungen: sagt es dazu', () => {
		const { container } = render(
			<ConnectionNotices status="offline" unsent loss={null} onDismissLoss={noop} />,
		)
		expect(container.querySelector('[data-notice-unsent]')?.textContent).toBe(
			'Es gibt ungespeicherte Änderungen: Seite bitte nicht neu laden oder schließen.',
		)
	})

	it.each(['synced', 'connecting', 'lokal', 'full'] as const)('%s: kein Banner', (status) => {
		const { container } = render(
			<ConnectionNotices status={status} unsent loss={null} onDismissLoss={noop} />,
		)
		expect(notice(container, 'offline')).toBeNull()
	})
})

describe('ConnectionNotices: Meldung über verworfene Arbeit', () => {
	it('Reset ohne offene Texte: Grund in einem Satz, nichts zu kopieren, schließbar', () => {
		const onDismissLoss = vi.fn()
		const loss: BoardLoss = { reason: 'reset', texts: [] }
		const { container } = render(
			<ConnectionNotices
				status="synced"
				unsent={false}
				loss={loss}
				onDismissLoss={onDismissLoss}
			/>,
		)
		const el = notice(container, 'reset')
		expect(el?.getAttribute('role')).toBe('alert')
		expect(el?.textContent).toContain(
			'Das Board wurde zurückgesetzt (vom Trainer oder planmäßig) und ist jetzt leer.',
		)
		expect(container.querySelector('[data-notice-copy]')).toBeNull()
		fireEvent.click(container.querySelector('[data-notice-close]')!)
		expect(onDismissLoss).toHaveBeenCalledTimes(1)
	})

	it('voll: Grund und Angebot, die verworfenen Texte zu kopieren', async () => {
		const loss: BoardLoss = { reason: 'full', texts: ['Idee eins', 'Zeile 1\nZeile 2'] }
		const { container } = render(
			<ConnectionNotices status="full" unsent={false} loss={loss} onDismissLoss={noop} />,
		)
		const el = notice(container, 'full')
		expect(el?.textContent).toContain(
			'Das Board ist voll und speichert keine Änderungen mehr; bitte den Trainer informieren.',
		)
		expect(el?.textContent).toContain('2 Texte waren noch nicht gespeichert.')
		const copy = container.querySelector<HTMLButtonElement>('[data-notice-copy]')!
		expect(copy.textContent).toBe('Texte kopieren')
		await act(async () => {
			fireEvent.click(copy)
		})
		expect(copyText).toHaveBeenCalledWith('Idee eins\n\nZeile 1\nZeile 2')
		expect(copy.textContent).toBe('Kopiert')
	})

	it('zu groß: Grund; ein Text', () => {
		const loss: BoardLoss = { reason: 'too-large', texts: ['nur einer'] }
		const { container } = render(
			<ConnectionNotices status="too-large" unsent loss={loss} onDismissLoss={noop} />,
		)
		const el = notice(container, 'too-large')
		expect(el?.textContent).toContain(
			'Eine Änderung war zu groß und wurde nicht gespeichert; bitte die Seite neu laden.',
		)
		expect(el?.textContent).toContain('Ein Text war noch nicht gespeichert.')
		expect(container.querySelector('[data-notice-copy]')?.textContent).toBe('Text kopieren')
	})

	it('Kopieren scheitert: Text zum Kopieren von Hand anzeigen', async () => {
		copyText.mockImplementation(async () => {
			throw new Error('nein')
		})
		const loss: BoardLoss = { reason: 'reset', texts: ['gerettet'] }
		const { container } = render(
			<ConnectionNotices status="synced" unsent={false} loss={loss} onDismissLoss={noop} />,
		)
		expect(container.querySelector('textarea')).toBeNull()
		await act(async () => {
			fireEvent.click(container.querySelector('[data-notice-copy]')!)
		})
		expect(container.querySelector('textarea')?.value).toBe('gerettet')
		expect(container.querySelector('[data-notice-copy]')?.textContent).toBe(
			'Bitte von Hand kopieren',
		)
	})

	it('offline und Meldung zugleich: beide sichtbar', () => {
		const { container } = render(
			<ConnectionNotices
				status="offline"
				unsent
				loss={{ reason: 'reset', texts: [] }}
				onDismissLoss={noop}
			/>,
		)
		expect(notice(container, 'offline')).not.toBeNull()
		expect(notice(container, 'reset')).not.toBeNull()
	})
})
