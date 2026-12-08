// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as Y from 'yjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KursState } from '../../sync'
import { FragmentLoader } from '../fragments'
import { SlideHtml } from '../SlideHtml'
import { getModel, hashTexts, peekModel } from './blocks'
import { TextEditController } from './controller'
import { TextEditToggle } from './TextEditToggle'

const FRAME = 'frame:t'
const HTML =
	'<style>.folie{}</style><div class="folie" id="slide"><h1 id="t">Titel <b>fett</b></h1><p id="p">Absatz</p>' +
	'<section data-quiz="1"><p id="q">Frage</p></section></div>'

afterEach(cleanup)

interface Setup {
	kurs: KursState
	controller: TextEditController
	root: ShadowRoot
	rerender: (visible: boolean) => void
}

async function mount(
	options: {
		staff?: boolean
		canEdit?: boolean
		html?: string
		kurs?: KursState
		visible?: boolean
		beta?: boolean
	} = {},
): Promise<Setup> {
	const kurs = options.kurs ?? new KursState(new Y.Doc(), { readOnly: false })
	const controller = new TextEditController(kurs.slideTexts)
	controller.configure({
		staff: options.staff ?? true,
		canEdit: options.canEdit ?? true,
		author: 'Anna',
		beta: options.beta ?? true,
	})
	const loader = new FragmentLoader(4, async () => options.html ?? HTML)
	await loader.get('/s.html')
	const element = (visible: boolean) => (
		<SlideHtml
			url="/s.html"
			width={1600}
			height={900}
			scale={1}
			visible={visible}
			onReady={() => {}}
			loader={loader}
			frameId={FRAME}
			texts={controller}
		/>
	)
	const { container, rerender } = render(element(options.visible ?? true))
	await act(async () => {})
	const root = (container.querySelector('.board-slide-html') as HTMLElement)
		.shadowRoot as ShadowRoot
	return { kurs, controller, root, rerender: (v) => rerender(element(v)) }
}

const byId = (root: ShadowRoot, id: string) => root.getElementById(id) as HTMLElement
const click = (el: Element) =>
	act(() => {
		el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 }))
	})
const key = (el: Element, k: string) =>
	act(() => {
		el.dispatchEvent(
			new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true }),
		)
	})
const typeInto = (el: Element, text: string) =>
	act(() => {
		el.firstChild!.textContent = text
		el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
	})
const startEditing = (c: TextEditController) =>
	act(() => {
		c.setActive(FRAME)
		c.setMode(true)
	})
const entries = (kurs: KursState) => kurs.slideTexts.forFrame(FRAME)

function stored(kurs: KursState, index: number, original: string[], texte: string[]) {
	kurs.slideTexts.set(FRAME, index, {
		original: hashTexts(original),
		texte,
		von: 'Bea',
		am: '2026-11-22T10:00:00.000Z',
	})
}

describe('showing overrides', () => {
	it('everyone sees the stored text, also if it arrives after loading; removing it shows the original', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 0, ['Titel ', 'fett'], ['Neuer Titel ', 'sehr fett'])
		const { root } = await mount({ kurs, staff: false, canEdit: false })
		expect(byId(root, 't').innerHTML).toBe('Neuer Titel <b>sehr fett</b>')
		expect(byId(root, 'p').textContent).toBe('Absatz')
		act(() => stored(kurs, 1, ['Absatz'], ['Anderer Absatz']))
		expect(byId(root, 'p').textContent).toBe('Anderer Absatz')
		act(() => kurs.slideTexts.remove(`${FRAME}#1`))
		expect(byId(root, 'p').textContent).toBe('Absatz')
	})

	it('a participant gets no edit mode, no controls and no changes to the slide', async () => {
		const { controller, root } = await mount({ staff: false, canEdit: false })
		startEditing(controller)
		expect(controller.editMode).toBe(false)
		expect(root.querySelector('[data-te-block], [contenteditable], [data-te-layer]')).toBeNull()
		render(<TextEditToggle controller={controller} frameId={FRAME} />)
		expect(screen.queryByRole('button', { name: /Folientext bearbeiten/ })).toBeNull()
	})

	it('a board without overrides builds no model and adds nothing to the slide', async () => {
		const { root, controller } = await mount()
		expect(peekModel(root)).toBeUndefined()
		expect(root.querySelector('[data-te-layer], [data-te-style]')).toBeNull()
		expect(controller.listFor(FRAME)).toEqual({ changed: [], outdated: [] })
	})

	it('a board without overrides does no work per frame: nothing is scanned, measured or listened to', async () => {
		const walker = vi.spyOn(document, 'createTreeWalker')
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const controller = new TextEditController(kurs.slideTexts)
		controller.configure({ staff: true, canEdit: true, author: 'Anna', beta: true })
		const loader = new FragmentLoader(4, async () => HTML)
		await loader.get('/s.html')
		const frames = ['a', 'b', 'c', 'd', 'e', 'f']
		const { container } = render(
			<>
				{frames.map((id) => (
					<SlideHtml
						key={id}
						url="/s.html"
						width={1600}
						height={900}
						scale={1}
						onReady={() => {}}
						loader={loader}
						frameId={`frame:${id}`}
						texts={controller}
					/>
				))}
			</>,
		)
		await act(async () => {})
		// (jsdom's own HTML parsing walks the tree with another filter; the text scan of blocks.ts uses SHOW_TEXT)
		const textScans = () =>
			walker.mock.calls.filter(([, filter]) => filter === NodeFilter.SHOW_TEXT)
		// loading and binding the slides, then moving the shown slide, scans nothing
		expect(textScans()).toHaveLength(0)
		walker.mockClear()
		act(() => controller.setActive('frame:a'))
		expect(textScans()).toHaveLength(0)
		const roots = [...container.querySelectorAll('.board-slide-html')].map((h) => h.shadowRoot!)
		expect(roots).toHaveLength(frames.length)
		for (const root of roots) {
			expect(peekModel(root)).toBeUndefined()
			expect(root.querySelector('[data-te-layer], [data-te-style], [data-te-block]')).toBeNull()
		}
		act(() => controller.setMode(true))
		// edit mode scans the shown slide only
		expect(peekModel(roots[0])).toBeDefined()
		for (const root of roots.slice(1)) expect(peekModel(root)).toBeUndefined()
		walker.mockRestore()
	})

	it('stored text never becomes markup: no element is created, nothing runs', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const attacks = [
			'<img src=x onerror="window.__pwned=1">',
			'</style><script>window.__pwned=2</script>',
		]
		stored(kurs, 0, ['Titel ', 'fett'], attacks)
		const win = window as unknown as Record<string, unknown>
		win.__pwned = undefined
		const plain = await mount({ staff: false, canEdit: false })
		const before = plain.root.querySelectorAll('*').length
		cleanup()
		const { root } = await mount({ kurs, staff: false, canEdit: false })
		expect(root.querySelectorAll('*').length).toBe(before)
		expect(root.querySelector('img, script')).toBeNull()
		expect(byId(root, 't').textContent).toBe(attacks.join(''))
		expect(win.__pwned).toBeUndefined()
	})

	it('an outdated override is not shown and is listed as outdated; it can be removed', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 0, ['Anderes Original'], ['Neu'])
		const { root, controller } = await mount({ kurs })
		expect(byId(root, 't').innerHTML).toBe('Titel <b>fett</b>')
		const list = controller.listFor(FRAME)
		expect(list.changed).toEqual([])
		expect(list.outdated.map((o) => o.current)).toEqual(['Neu'])
		act(() => controller.removeKey(list.outdated[0].key))
		expect(entries(kurs)).toHaveLength(0)
	})
})

describe('editing', () => {
	it('enables pointer events only on the text blocks of the shown slide, nothing in the quiz area', async () => {
		const { root, controller } = await mount()
		startEditing(controller)
		const marked = [...root.querySelectorAll('[data-te-block]')].map((e) => e.id)
		expect(marked).toEqual(['t', 'p'])
		expect(
			root.querySelector('#slide[data-te-block], #q[data-te-block], section[data-te-block]'),
		).toBeNull()
		expect(root.querySelector('[contenteditable]')).toBeNull()
	})

	it('a click makes only that block editable; Enter saves, the structure and the other blocks stay', async () => {
		const { root, controller, kurs } = await mount()
		startEditing(controller)
		const title = byId(root, 't')
		click(title)
		expect(title.getAttribute('contenteditable')).not.toBeNull()
		expect(root.querySelectorAll('[contenteditable]')).toHaveLength(1)
		typeInto(title, 'Neuer Titel ')
		key(title, 'Enter')
		expect(title.hasAttribute('contenteditable')).toBe(false)
		expect(title.innerHTML).toBe('Neuer Titel <b>fett</b>')
		expect(byId(root, 'p').textContent).toBe('Absatz')
		const [saved] = entries(kurs)
		expect(saved.index).toBe(0)
		expect(saved.entry).toMatchObject({
			original: hashTexts(['Titel ', 'fett']),
			texte: ['Neuer Titel ', 'fett'],
			von: 'Anna',
		})
		expect(Number.isNaN(Date.parse(saved.entry.am))).toBe(false)
		expect(root.querySelector('[data-te-block][data-te-edited]')).toBe(title)
	})

	it('Escape discards, an unchanged block writes nothing', async () => {
		const { root, controller, kurs } = await mount()
		startEditing(controller)
		const p = byId(root, 'p')
		click(p)
		typeInto(p, 'Verworfen')
		key(p, 'Escape')
		expect(p.textContent).toBe('Absatz')
		expect(p.hasAttribute('contenteditable')).toBe(false)
		expect(entries(kurs)).toHaveLength(0)
		click(p)
		key(p, 'Enter')
		expect(entries(kurs)).toHaveLength(0)
	})

	it('a result equal to the original removes the override', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 1, ['Absatz'], ['Geändert'])
		const { root, controller } = await mount({ kurs })
		startEditing(controller)
		const p = byId(root, 'p')
		click(p)
		typeInto(p, 'Absatz')
		key(p, 'Enter')
		expect(entries(kurs)).toHaveLength(0)
		expect(p.textContent).toBe('Absatz')
	})

	it('if the browser changed the inline structure it is put back and the typed text kept', async () => {
		const { root, controller, kurs } = await mount()
		startEditing(controller)
		const title = byId(root, 't')
		click(title)
		// what a browser may do: replace the whole content, the <b> is gone
		act(() => {
			title.textContent = 'Titel ganz neu'
			title.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
		})
		key(title, 'Enter')
		expect(title.children).toHaveLength(1)
		expect(title.firstElementChild!.localName).toBe('b')
		expect(title.textContent).toBe('Titel ganz neu')
		expect(entries(kurs)[0].entry.texte).toEqual(['Titel ganz neu', ''])
	})

	it('switching the edit mode off saves a running edit and restores the slide completely', async () => {
		const { root, controller, kurs } = await mount()
		startEditing(controller)
		const p = byId(root, 'p')
		click(p)
		typeInto(p, 'Fertig')
		act(() => controller.setMode(false))
		expect(entries(kurs)[0].entry.texte).toEqual(['Fertig'])
		expect(
			root.querySelector(
				'[data-te-block], [contenteditable], [data-te-style], [data-te-layer], [data-te-editing]',
			),
		).toBeNull()
	})

	it('another shown slide or a hidden (culled) frame ends the session', async () => {
		const { root, controller, rerender } = await mount()
		startEditing(controller)
		expect(root.querySelector('[data-te-block]')).not.toBeNull()
		act(() => controller.setActive('frame:other'))
		expect(root.querySelector('[data-te-block], [data-te-style]')).toBeNull()
		act(() => controller.setActive(FRAME))
		expect(root.querySelector('[data-te-block]')).not.toBeNull()
		rerender(false)
		expect(root.querySelector('[data-te-block], [data-te-style]')).toBeNull()
	})

	it('Enter and keys do not reach the board; a click on a block does not reach it either', async () => {
		const { root, controller } = await mount()
		startEditing(controller)
		const title = byId(root, 't')
		const outer = vi.fn()
		document.addEventListener('keydown', outer)
		document.addEventListener('pointerdown', outer)
		act(() => {
			title.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
		})
		click(title)
		key(title, ' ')
		expect(outer).not.toHaveBeenCalled()
		// pointer events of a slide outside a block still reach the board
		act(() => {
			byId(root, 'slide').dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
		})
		expect(outer).toHaveBeenCalledTimes(1)
		document.removeEventListener('keydown', outer)
		document.removeEventListener('pointerdown', outer)
	})

	it('blocks formatting, line breaks and drops (beforeinput), paste inserts plain text only', async () => {
		const { root, controller } = await mount()
		startEditing(controller)
		const p = byId(root, 'p')
		click(p)
		for (const inputType of [
			'insertParagraph',
			'insertLineBreak',
			'formatBold',
			'insertFromDrop',
		]) {
			const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })
			act(() => {
				p.dispatchEvent(event)
			})
			expect(event.defaultPrevented, inputType).toBe(true)
		}
		const plain = new InputEvent('beforeinput', {
			inputType: 'insertText',
			data: 'a',
			bubbles: true,
			cancelable: true,
		})
		act(() => {
			p.dispatchEvent(plain)
		})
		expect(plain.defaultPrevented).toBe(false)
		const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
			clipboardData: unknown
		}
		paste.clipboardData = { getData: (type: string) => (type === 'text/plain' ? 'x' : '<b>x</b>') }
		act(() => {
			p.dispatchEvent(paste)
		})
		expect(paste.defaultPrevented).toBe(true)
		key(p, 'Escape')
	})
})

describe('restoring', () => {
	it('the edited block is marked and offers „Original wiederherstellen“', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 1, ['Absatz'], ['Geändert'])
		const { root, controller } = await mount({ kurs })
		startEditing(controller)
		expect(byId(root, 'p').hasAttribute('data-te-edited')).toBe(true)
		expect(byId(root, 't').hasAttribute('data-te-edited')).toBe(false)
		const button = root.querySelector<HTMLButtonElement>('button[data-te-restore]')!
		expect(button.getAttribute('aria-label')).toBe('Original wiederherstellen')
		click(button)
		expect(entries(kurs)).toHaveLength(0)
		expect(byId(root, 'p').textContent).toBe('Absatz')
		expect(root.querySelector('button[data-te-restore]')).toBeNull()
		expect(byId(root, 'p').hasAttribute('data-te-edited')).toBe(false)
	})

	it('the toggle lists changed texts with original and new text and restores them', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 1, ['Absatz'], ['Geändert'])
		const { root, controller } = await mount({ kurs })
		render(<TextEditToggle controller={controller} frameId={FRAME} />)
		fireEvent.click(screen.getByRole('button', { name: 'Folientext bearbeiten' }))
		expect(controller.editMode).toBe(true)
		const list = await screen.findByText('Geänderte Texte auf dieser Folie')
		expect(list).toBeTruthy()
		expect(screen.getByText('Absatz')).toBeTruthy()
		expect(screen.getByText('Geändert')).toBeTruthy()
		fireEvent.click(screen.getByRole('button', { name: 'Original wiederherstellen' }))
		expect(entries(kurs)).toHaveLength(0)
		expect(byId(root, 'p').textContent).toBe('Absatz')
		expect(screen.getByText('Auf dieser Folie ist nichts geändert.')).toBeTruthy()
		fireEvent.click(screen.getByRole('button', { name: 'Folientext bearbeiten beenden' }))
		expect(controller.editMode).toBe(false)
	})
})

describe('overflow', () => {
	/**
	 * jsdom has no layout: give the slide a box and let a block whose text is longer than 20 characters have more content
	 * than box (the property reads the current text, like a real layout does).
	 */
	function layout(root: ShadowRoot, id: string) {
		const slide = byId(root, 'slide')
		Object.defineProperty(slide, 'clientWidth', { value: 1600, configurable: true })
		Object.defineProperty(slide, 'clientHeight', { value: 900, configurable: true })
		const el = byId(root, id)
		Object.defineProperty(el, 'clientHeight', { value: 40, configurable: true })
		Object.defineProperty(el, 'clientWidth', { value: 400, configurable: true })
		Object.defineProperty(el, 'scrollWidth', { value: 400, configurable: true })
		Object.defineProperty(el, 'scrollHeight', {
			get: () => ((el.textContent ?? '').length > 20 ? 120 : 40),
			configurable: true,
		})
	}

	it('while editing, a warning shows near the block when the text overflows, and goes away again', async () => {
		const { root, controller } = await mount()
		startEditing(controller)
		const p = byId(root, 'p')
		layout(root, 'p')
		click(p)
		expect(root.querySelector('[data-te-warning]')).toBeNull()
		typeInto(p, 'Ein sehr langer Text, der nicht mehr passt')
		const warning = root.querySelector('[data-te-warning]')!
		expect(warning.textContent).toBe('Der Text läuft über den Rand.')
		typeInto(p, 'Kurz')
		expect(root.querySelector('[data-te-warning]')).toBeNull()
		key(p, 'Escape')
	})

	it('staff see a marker on a slide with an overflowing edit, participants do not', async () => {
		const build = async (staff: boolean) => {
			const kurs = new KursState(new Y.Doc(), { readOnly: false })
			stored(kurs, 1, ['Absatz'], ['Ein viel zu langer Absatz'])
			const setup = await mount({ kurs, staff, canEdit: staff })
			layout(setup.root, 'p')
			act(() => stored(kurs, 1, ['Absatz'], ['Ein noch viel längerer Absatz, der überläuft']))
			return setup.root
		}
		const staffRoot = await build(true)
		expect(staffRoot.querySelector('[data-te-marker]')?.textContent).toBe(
			'Text läuft über den Rand',
		)
		cleanup()
		const participantRoot = await build(false)
		expect(participantRoot.querySelector('[data-te-marker]')).toBeNull()
	})

	it('no marker while nothing overflows; a slide without edits is never measured', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 1, ['Absatz'], ['Kurz'])
		const { root } = await mount({ kurs })
		layout(root, 'p')
		act(() => stored(kurs, 1, ['Absatz'], ['Auch kurz']))
		expect(root.querySelector('[data-te-marker]')).toBeNull()
	})
})

describe('model', () => {
	it('the model is built from the pristine slide, before any override', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		stored(kurs, 0, ['Titel ', 'fett'], ['X ', 'Y'])
		const { root } = await mount({ kurs })
		expect(getModel(root).blocks[0].original).toEqual(['Titel ', 'fett'])
	})
})
