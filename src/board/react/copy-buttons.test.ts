// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContentDoc } from '../content/types'
import {
	COPY_FEEDBACK_MS,
	COPY_MAX_SCALE,
	installCopyButtons,
	resetCopyTextCache,
	type ZoomSource,
} from './copy-buttons'

const TEXTE: Record<string, string> = {
	'/docs/s-1.txt': '# AUFGABE\nOrdne die E-Mail ein.',
	'/docs/s-2.txt': '{\n  "a": 1\n}',
	'/docs/s-3.txt': 'Datei ohne Box',
}

const doc = (n: number, anker?: number): ContentDoc => ({
	titel: `Text ${n}`,
	url: `/docs/s-${n}.txt`,
	herkunft: 'quelle',
	format: 'text',
	...(anker ? { anker } : {}),
})

const FRAME = {
	id: 'frame:lokal-test',
	gruppe: 'tag10',
	kopiertexte: [doc(1, 1), doc(2, 2), doc(3)],
}

const FOLIE =
	'<div class="folie"><pre class="box" data-kopiertext="1">Ordne die E-Mail ein.</pre>' +
	'<div class="box" style="position: absolute" data-kopiertext="2">{ "a": 1 }</div><p>Text</p></div>'

/** Wie im Board: Host mit Shadow Root, darüber ein Element mit den Zeiger-Listenern des Bildausschnitts. */
function setupSlide(html = FOLIE) {
	const viewport = document.createElement('div')
	const host = document.createElement('div')
	viewport.appendChild(host)
	document.body.appendChild(viewport)
	const root = host.attachShadow({ mode: 'open' })
	root.innerHTML = html
	const seen: string[] = []
	for (const type of [
		'pointerdown',
		'pointerup',
		'pointercancel',
		'dblclick',
		'mousedown',
		'click',
	])
		viewport.addEventListener(type, () => seen.push(type))
	return { viewport, host, root, seen }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const fire = (target: Element, type: string, init: MouseEventInit = {}) =>
	target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, ...init }))

let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
	resetCopyTextCache()
	Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
	writeText = vi.fn(async () => {})
	vi.stubGlobal('navigator', { clipboard: { writeText } })
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) =>
			url in TEXTE ? new Response(TEXTE[url]) : new Response('', { status: 404 }),
		),
	)
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
	document.body.innerHTML = ''
})

describe('installCopyButtons', () => {
	it('setzt je verankertem Kopiertext einen Knopf oben rechts in sein Element, Dateien ohne Box nicht', () => {
		const { root } = setupSlide()
		installCopyButtons(root, { frame: FRAME, scale: 1 })
		const buttons = [...root.querySelectorAll<HTMLButtonElement>('button.kt-knopf')]
		expect(buttons.map((b) => b.dataset.kopierSymbol)).toEqual(['1', '2'])
		expect(buttons[0].parentElement!.getAttribute('data-kopiertext')).toBe('1')
		expect(buttons[0].getAttribute('aria-label')).toBe('Kopieren: Text 1')
		expect(buttons[0].type).toBe('button')
		// statische Box wird Bezugsrahmen, eine schon positionierte bleibt
		const [pre, div] = [...root.querySelectorAll<HTMLElement>('[data-kopiertext]')]
		expect(pre.style.position).toBe('relative')
		expect(div.style.position).toBe('absolute')
		expect(root.querySelectorAll('style[data-kt-stil]')).toHaveLength(1)
		expect(fetch).toHaveBeenCalledTimes(2)
	})

	it('Klick kopiert genau den Kopiertext (Datei), zeigt „Kopiert“ ~1,5 s', async () => {
		const { root } = setupSlide()
		installCopyButtons(root, { frame: FRAME, scale: 1 })
		await flush()
		vi.useFakeTimers()
		const button = root.querySelector<HTMLButtonElement>('[data-kopier-symbol="2"]')!
		fire(button, 'click', { detail: 1 })
		// Text lag vor: synchron im Klick kopiert
		expect(writeText).toHaveBeenCalledWith('{\n  "a": 1\n}')
		await vi.advanceTimersByTimeAsync(0)
		expect(button.dataset.state).toBe('ok')
		expect(button.textContent).toBe('Kopiert')
		await vi.advanceTimersByTimeAsync(COPY_FEEDBACK_MS + 10)
		expect(button.dataset.state).toBeUndefined()
		expect(button.textContent).toBe('')
	})

	it('Fehler beim Kopieren: Zustand „Nicht kopiert“', async () => {
		writeText.mockRejectedValueOnce(new Error('NotAllowedError'))
		const { root } = setupSlide()
		installCopyButtons(root, { frame: FRAME, scale: 1 })
		await flush()
		const button = root.querySelector<HTMLButtonElement>('[data-kopier-symbol="1"]')!
		fire(button, 'click', { detail: 1 })
		await flush()
		expect(button.dataset.state).toBe('fehler')
		expect(button.textContent).toBe('Nicht kopiert')
	})

	it('Text noch nicht geladen: lädt und kopiert dann', async () => {
		const { root } = setupSlide()
		installCopyButtons(root, { frame: FRAME, scale: 1 })
		const button = root.querySelector<HTMLButtonElement>('[data-kopier-symbol="1"]')!
		fire(button, 'click', { detail: 1 })
		await flush()
		await flush()
		expect(writeText).toHaveBeenCalledWith(TEXTE['/docs/s-1.txt'])
		expect(button.dataset.state).toBe('ok')
	})

	it('Zeiger-Ereignisse am Symbol erreichen den Bildausschnitt nicht (kein Werkzeug, kein Auswahlrahmen, kein Pan)', () => {
		const { root, seen } = setupSlide()
		installCopyButtons(root, { frame: FRAME, scale: 1 })
		const button = root.querySelector<HTMLButtonElement>('[data-kopier-symbol="1"]')!
		const icon = button.querySelector('svg')!
		for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'])
			fire(icon, type, { detail: 1 })
		expect(seen).toEqual([])
		// pointerup läuft weiter: Ein Zug, der auf dem Board begann, muss dort enden.
		fire(icon, 'pointerup')
		expect(seen).toEqual(['pointerup'])
		seen.length = 0
		// daneben auf der Folie geht alles weiter ans Board
		fire(root.querySelector('p')!, 'pointerdown')
		fire(root.querySelector('pre')!, 'dblclick')
		expect(seen).toEqual(['pointerdown', 'dblclick'])
	})

	it('mehrere Knöpfe gleichzeitig: jeder kopiert seinen eigenen Text, nichts sperrt', async () => {
		const { root } = setupSlide()
		installCopyButtons(root, { frame: FRAME, scale: 1 })
		await flush()
		const [a, b] = [...root.querySelectorAll<HTMLButtonElement>('button.kt-knopf')]
		fire(a, 'click', { detail: 1 })
		fire(b, 'click', { detail: 1 })
		fire(a, 'click', { detail: 1 })
		expect(writeText.mock.calls.map((c) => c[0])).toEqual([
			TEXTE['/docs/s-1.txt'],
			TEXTE['/docs/s-2.txt'],
			TEXTE['/docs/s-1.txt'],
		])
		await flush()
		expect([a.dataset.state, b.dataset.state]).toEqual(['ok', 'ok'])
	})

	it('Bildschirmgröße über --kt-s = Folien-px je Bildschirm-px, gedeckelt; folgt dem Zoom', () => {
		const { root, host } = setupSlide()
		let listener: ((c: { z: number }) => void) | null = null
		const unsubscribe = vi.fn()
		const zoom: ZoomSource = {
			camera: { z: 0.25 },
			subscribe: (l) => {
				listener = l
				return unsubscribe
			},
		}
		const cleanup = installCopyButtons(root, { frame: FRAME, scale: 8 / 3, zoom })
		expect(Number(host.style.getPropertyValue('--kt-s'))).toBeCloseTo(1.5)
		listener!({ z: 1 })
		expect(Number(host.style.getPropertyValue('--kt-s'))).toBeCloseTo(0.375)
		listener!({ z: 0.05 })
		expect(Number(host.style.getPropertyValue('--kt-s'))).toBe(COPY_MAX_SCALE)
		cleanup()
		expect(unsubscribe).toHaveBeenCalledTimes(1)
		expect(host.style.getPropertyValue('--kt-s')).toBe('')
	})

	it('Aufräumen: Knöpfe, Stil und Listener weg, Elemente wie vorher', () => {
		const { root, seen } = setupSlide()
		const vorher = root.innerHTML
		const cleanup = installCopyButtons(root, { frame: FRAME, scale: 1 })
		cleanup()
		expect(root.innerHTML).toBe(vorher)
		expect(root.querySelector('button')).toBeNull()
		fire(root.querySelector('pre')!, 'pointerdown')
		expect(seen).toEqual(['pointerdown'])
	})

	it('ohne verankerte Kopiertexte passiert nichts; fehlt das Element, bleibt es bei einer Warnung', () => {
		const { root } = setupSlide()
		const leer = installCopyButtons(root, {
			frame: { ...FRAME, kopiertexte: [doc(3)] },
			scale: 1,
		})
		expect(root.querySelector('button, style')).toBeNull()
		leer()
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		installCopyButtons(root, { frame: { ...FRAME, kopiertexte: [doc(1, 9)] }, scale: 1 })
		expect(warn).toHaveBeenCalledWith(
			'[board] Kopiertext ohne Element auf der Folie:',
			'frame:lokal-test',
			9,
		)
		expect(root.querySelector('button')).toBeNull()
		warn.mockRestore()
	})
})
