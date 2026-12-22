// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as Y from 'yjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KursState } from '../../sync'
import { BoardHeader } from '../chrome/BoardHeader'
import { SettingsDialog } from '../chrome/SettingsDialog'
import { FragmentLoader } from '../fragments'
import { SlideHtml } from '../SlideHtml'
import { BETA_KEY, readBeta, writeBeta } from './beta'
import { hashTexts } from './blocks'
import { TextEditController } from './controller'
import { TextEditToggle } from './TextEditToggle'

const FRAME = 'frame:t'
const HTML = '<div class="folie" id="slide"><h1 id="t">Titel</h1><p id="p">Absatz</p></div>'

afterEach(() => {
	cleanup()
	localStorage.clear()
	vi.restoreAllMocks()
})

function setup(options: { staff?: boolean; canEdit?: boolean; beta?: boolean } = {}) {
	const kurs = new KursState(new Y.Doc(), { readOnly: false })
	const controller = new TextEditController(kurs.slideTexts)
	const apply = (beta: boolean) =>
		controller.configure({
			staff: options.staff ?? true,
			canEdit: options.canEdit ?? true,
			author: 'Anna',
			beta,
		})
	apply(options.beta ?? false)
	return { kurs, controller, apply }
}

async function slide(controller: TextEditController) {
	const loader = new FragmentLoader(4, async () => HTML)
	await loader.get('/s.html')
	const { container } = render(
		<SlideHtml
			url="/s.html"
			width={1600}
			height={900}
			scale={1}
			onReady={() => {}}
			loader={loader}
			frameId={FRAME}
			texts={controller}
		/>,
	)
	await act(async () => {})
	return (container.querySelector('.board-slide-html') as HTMLElement).shadowRoot as ShadowRoot
}

const store = (kurs: KursState, index: number, original: string[], texte: string[]) =>
	kurs.slideTexts.set(FRAME, index, {
		original: hashTexts(original),
		texte,
		von: 'Bea',
		am: '2026-11-22T10:00:00.000Z',
	})

describe('beta storage', () => {
	it('is off by default, survives a reload, and is off without storage', () => {
		expect(readBeta()).toEqual({ folientext: false })
		writeBeta({ folientext: true })
		expect(localStorage.getItem(BETA_KEY)).toContain('folientext')
		expect(readBeta()).toEqual({ folientext: true })
		localStorage.setItem(BETA_KEY, '{kaputt')
		expect(readBeta()).toEqual({ folientext: false })
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('blocked')
		})
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked')
		})
		expect(readBeta()).toEqual({ folientext: false })
		expect(() => writeBeta({ folientext: true })).not.toThrow()
	})
})

describe('beta off: no editing, but the edits are still data', () => {
	it('shows no switch and edit mode cannot be entered', async () => {
		const { controller } = setup({ beta: false })
		const root = await slide(controller)
		render(<TextEditToggle controller={controller} frameId={FRAME} />)
		expect(screen.queryByRole('button', { name: /Folientext bearbeiten/ })).toBeNull()
		act(() => {
			controller.setActive(FRAME)
			controller.setMode(true)
		})
		expect(controller.editMode).toBe(false)
		expect(root.querySelector('[data-te-block], [contenteditable]')).toBeNull()
	})

	it('turning the beta on shows the switch', () => {
		const { controller, apply } = setup({ beta: false })
		render(<TextEditToggle controller={controller} frameId={FRAME} />)
		expect(screen.queryByRole('button', { name: 'Folientext bearbeiten' })).toBeNull()
		act(() => apply(true))
		fireEvent.click(screen.getByRole('button', { name: 'Folientext bearbeiten' }))
		expect(controller.editMode).toBe(true)
	})

	it('turning the beta off leaves edit mode and saves a running edit', async () => {
		const { controller, apply, kurs } = setup({ beta: true })
		const root = await slide(controller)
		act(() => {
			controller.setActive(FRAME)
			controller.setMode(true)
		})
		const p = root.getElementById('p')!
		act(() => {
			p.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }))
		})
		act(() => {
			p.firstChild!.textContent = 'Neu'
			p.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
		})
		act(() => apply(false))
		expect(controller.editMode).toBe(false)
		expect(kurs.slideTexts.forFrame(FRAME)[0].entry.texte).toEqual(['Neu'])
		expect(root.querySelector('[data-te-block], [contenteditable], [data-te-style]')).toBeNull()
		// switching the beta on again does not re-enter edit mode by itself
		act(() => apply(true))
		expect(controller.editMode).toBe(false)
	})

	it('overrides apply and the list works with the beta off', async () => {
		const { controller, kurs } = setup({ beta: false })
		store(kurs, 1, ['Absatz'], ['Geändert'])
		const root = await slide(controller)
		expect(root.getElementById('p')!.textContent).toBe('Geändert')
		expect(controller.listFor(FRAME).changed).toHaveLength(1)
	})
})

describe('settings dialog', () => {
	const open = (controller: TextEditController, onBeta = vi.fn(), onClose = vi.fn()) =>
		render(
			<SettingsDialog
				textEdit={controller}
				frameId={FRAME}
				beta={{ folientext: controller.betaOn }}
				onBeta={onBeta}
				onClose={onClose}
			/>,
		)

	it('staff who may write see „Beta-Funktionen“ with the switch and both lines', () => {
		const { controller } = setup()
		const onBeta = vi.fn()
		open(controller, onBeta)
		expect(screen.getByText('Beta-Funktionen')).toBeTruthy()
		const sw = screen.getByRole('switch', { name: /Folientext bearbeiten/ })
		expect(sw.getAttribute('aria-checked')).toBe('false')
		expect(
			screen.getByText(/Texte auf Folien direkt ändern. Alle auf dem Board sehen die Änderung./),
		).toBeTruthy()
		expect(
			screen.getByText(
				/Beta: noch nicht jeder Text ist bearbeitbar, Vorschaubilder zeigen den alten Text./,
			),
		).toBeTruthy()
		fireEvent.click(sw)
		expect(onBeta).toHaveBeenCalledWith({ folientext: true })
	})

	it('a participant and staff without write access see only the plain line', () => {
		for (const options of [
			{ staff: false, canEdit: false },
			{ staff: true, canEdit: false },
		]) {
			const { controller } = setup(options)
			const { unmount } = open(controller)
			expect(screen.getByRole('button', { name: 'Deutsch', pressed: true })).toBeTruthy()
			expect(screen.queryByText('Beta-Funktionen')).toBeNull()
			unmount()
		}
		render(
			<SettingsDialog
				textEdit={null}
				frameId={null}
				beta={{ folientext: false }}
				onBeta={vi.fn()}
				onClose={vi.fn()}
			/>,
		)
		expect(screen.getByRole('button', { name: 'Deutsch', pressed: true })).toBeTruthy()
	})

	it('lists the edits of the shown slide with the beta off and restores one', async () => {
		const { controller, kurs } = setup({ beta: false })
		const root = await slide(controller)
		open(controller)
		expect(screen.queryByText('Geänderte Texte auf dieser Folie')).toBeNull()
		act(() => store(kurs, 1, ['Absatz'], ['Geändert']))
		expect(screen.getByText('Geänderte Texte auf dieser Folie')).toBeTruthy()
		fireEvent.click(screen.getByRole('button', { name: 'Original wiederherstellen' }))
		expect(kurs.slideTexts.forFrame(FRAME)).toHaveLength(0)
		expect(root.getElementById('p')!.textContent).toBe('Absatz')
	})

	it('closes with Escape and with the close button', () => {
		const { controller } = setup()
		const onClose = vi.fn()
		open(controller, vi.fn(), onClose)
		fireEvent.keyDown(window, { key: 'Escape' })
		fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))
		expect(onClose).toHaveBeenCalledTimes(2)
	})
})

describe('menu entry', () => {
	it('„Einstellungen …“ is in the menu for every role', () => {
		for (const staff of [false, true]) {
			const onSettings = vi.fn()
			const { unmount } = render(
				<BoardHeader
					boardName="Test"
					raum="r"
					status="synced"
					staff={staff}
					onShowAll={() => {}}
					onHelp={() => {}}
					onSettings={onSettings}
					modul="intro"
				/>,
			)
			fireEvent.click(document.querySelector('[data-board-menu]')!)
			fireEvent.click(screen.getByRole('menuitem', { name: 'Einstellungen …' }))
			expect(onSettings).toHaveBeenCalledTimes(1)
			unmount()
		}
	})
})
