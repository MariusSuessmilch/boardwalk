// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContentDoc } from '../content/types'
import { CopyNotice } from './CopyNotice'
import { COPY_NOTICE_MS, resetDocCopy } from './doc-copy'
import { DocPanel } from './DocPanel'
import { fixtureManifest } from './__fixtures__/manifest'
import { FrameView } from './FrameView'
import { layoutFrame } from './layout'

const layout = layoutFrame(fixtureManifest.frames[0])
const [txt, md] = layout.frame.kopiertexte as [ContentDoc, ContentDoc]
const markdown: ContentDoc = { ...md, format: 'markdown', titel: 'Pfad A' }

let written: string[]
let failWrite = false

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))))

beforeEach(() => {
	written = []
	failWrite = false
	Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
	vi.stubGlobal('navigator', {
		clipboard: {
			writeText: vi.fn(async (t: string) => {
				if (failWrite) throw new Error('verweigert')
				written.push(t)
			}),
		},
	})
	vi.spyOn(globalThis, 'fetch').mockImplementation(
		async (url) =>
			new Response(String(url).includes('checkin-1') ? 'Kopiere alles.' : '# Pfad A\n\nText'),
	)
})

afterEach(() => {
	cleanup()
	resetDocCopy()
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
	vi.useRealTimers()
})

const view = (onOpenDoc = vi.fn()) =>
	render(
		<>
			<FrameView layout={layout} lod="html" onOpenDoc={onOpenDoc} />
			<CopyNotice />
		</>,
	)

describe('Kopiertext-Karte', () => {
	it('Kopieren legt den Text sofort ab, Knopf wird grün und die Meldung erscheint', async () => {
		const onOpenDoc = vi.fn()
		const { container } = view(onOpenDoc)
		await flush()
		const card = container.querySelectorAll('.board-doc')[0]
		const button = card.querySelector<HTMLButtonElement>('.board-doc-copy')!
		expect(button.textContent).toBe('Kopieren')
		await act(async () => button.click())
		expect(written).toEqual(['Kopiere alles.'])
		expect(button.textContent).toBe('Kopiert')
		expect(card.getAttribute('data-copied')).toBe('ok')
		expect(screen.getByRole('status').textContent).toContain(
			'Beispiel-Prompt kopiert. Jetzt mit Strg+V einfügen, auf dem Mac Cmd+V.',
		)
		expect(onOpenDoc).not.toHaveBeenCalled()
	})

	it('die Rückmeldung verschwindet nach 2,5 Sekunden', async () => {
		vi.useFakeTimers()
		const { container } = view()
		await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
		await act(async () => container.querySelector<HTMLButtonElement>('.board-doc-copy')!.click())
		expect(screen.getByRole('status').textContent).toContain('kopiert')
		await act(async () => void (await vi.advanceTimersByTimeAsync(COPY_NOTICE_MS + 10)))
		expect(screen.getByRole('status').textContent).toBe('')
		expect(container.querySelector('.board-doc-copy')!.textContent).toBe('Kopieren')
	})

	it('Klick auf den Rest der Karte öffnet das Panel und kopiert nicht', async () => {
		const onOpenDoc = vi.fn()
		const { container } = view(onOpenDoc)
		await flush()
		await act(async () =>
			container.querySelectorAll<HTMLButtonElement>('.board-doc-open')[0].click(),
		)
		expect(onOpenDoc).toHaveBeenCalledWith(txt)
		expect(written).toEqual([])
	})

	it('beide Bedienelemente sind Knöpfe, keiner steckt im anderen', () => {
		const { container } = view()
		const card = container.querySelector('.board-doc')!
		expect(card.tagName).toBe('DIV')
		expect(card.querySelectorAll('button')).toHaveLength(2)
		expect(card.querySelector('button button')).toBeNull()
	})

	it('Markdown wird ohne wiederholte Titelzeile kopiert', async () => {
		const frame = { ...fixtureManifest.frames[0], kopiertexte: [markdown] }
		const { container } = render(
			<FrameView layout={layoutFrame(frame)} lod="html" onOpenDoc={() => {}} />,
		)
		await flush()
		await act(async () => container.querySelector<HTMLButtonElement>('.board-doc-copy')!.click())
		expect(written).toEqual(['Text'])
	})

	it('Fehler zeigt eine klare Meldung mit dem Ausweg', async () => {
		failWrite = true
		const { container } = view()
		await flush()
		const button = container.querySelector<HTMLButtonElement>('.board-doc-copy')!
		await act(async () => button.click())
		expect(button.textContent).toBe('Nicht kopiert')
		const msg = screen.getByRole('status')
		expect(msg.textContent).toContain('konnte nicht kopiert werden')
		expect(msg.textContent).toContain('Öffne die Karte und markiere den Text von Hand')
	})

	it('ohne geladenen Text: ClipboardItem mit Promise in der Geste', async () => {
		const write = vi.fn(async (...args: unknown[]) => void args)
		vi.stubGlobal('navigator', { clipboard: { write, writeText: vi.fn() } })
		vi.stubGlobal(
			'ClipboardItem',
			class {
				items: Record<string, Promise<Blob>>
				constructor(items: Record<string, Promise<Blob>>) {
					this.items = items
				}
			},
		)
		const { container } = view()
		// Text noch nicht im Speicher: frischer Ablauf ohne Vorabladen
		resetDocCopy()
		await act(async () => container.querySelector<HTMLButtonElement>('.board-doc-copy')!.click())
		expect(write).toHaveBeenCalledOnce()
		const item = (write.mock.calls[0][0] as { items: Record<string, Promise<Blob>> }[])[0]
		expect(await (await item.items['text/plain']).text()).toBe('Kopiere alles.')
		expect(screen.getByRole('status').textContent).toContain('kopiert')
	})
})

describe('DocPanel', () => {
	it('Kopieren zeigt den Erfolg genauso: grün, Haken, gleiche Meldung', async () => {
		render(
			<>
				<DocPanel doc={txt} onClose={() => {}} />
				<CopyNotice />
			</>,
		)
		await flush()
		const button = screen.getByRole('button', { name: 'Kopieren' })
		await act(async () => void fireEvent.click(button))
		expect(written).toEqual(['Kopiere alles.'])
		expect(button.textContent).toBe('Kopiert')
		expect(button.getAttribute('data-status')).toBe('ok')
		expect(button.querySelector('path')!.getAttribute('d')).toContain('L16 5.8')
		expect(screen.getByRole('status').textContent).toContain(
			'Beispiel-Prompt kopiert. Jetzt mit Strg+V einfügen, auf dem Mac Cmd+V.',
		)
	})
})
