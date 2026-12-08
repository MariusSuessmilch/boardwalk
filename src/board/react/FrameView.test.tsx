// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentDoc } from '../content/types'
import FRAGMENT from './__fixtures__/fragment.html?raw'
import { fixtureManifest } from './__fixtures__/manifest'
import { DOC_GAP, DOC_WIDTH, IMAGE_WAIT_MS } from './constants'
import { resetDocCopy } from './doc-copy'
import { FragmentLoader, ImageKeeper } from './fragments'
import { FrameView } from './FrameView'
import { layoutFrame } from './layout'
import { SlideHtml } from './SlideHtml'

function deferred() {
	let resolve!: (text: string) => void
	const promise = new Promise<string>((r) => (resolve = r))
	return { promise, resolve }
}

const nextFrame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())))

afterEach(cleanup)

describe('SlideHtml', () => {
	it('lädt das Fragment in einen offenen Shadow Root und skaliert den Host', async () => {
		const loader = new FragmentLoader(4, async () => FRAGMENT)
		const onReady = vi.fn()
		const { container } = render(
			<SlideHtml
				url="/f.html"
				width={1200}
				height={900}
				scale={3200 / 1200}
				onReady={onReady}
				loader={loader}
			/>,
		)
		const host = container.querySelector('.board-slide-html') as HTMLElement
		expect(host.style.visibility).toBe('hidden')
		await act(async () => {
			await loader.get('/f.html')
		})
		await nextFrame()
		expect(host.shadowRoot?.querySelector('.folie h1')?.textContent).toBe('Check-in')
		expect(host.style.visibility).toBe('')
		expect(host.style.transform).toBe(`scale(${3200 / 1200})`)
		expect(host.style.width).toBe('1200px')
		expect(onReady).toHaveBeenCalledTimes(1)
	})

	it('legt den Host in einen Rahmen außerhalb des Shadow Hosts, der die Folie auf ihr Maß beschneidet', async () => {
		const loader = new FragmentLoader(4, async () => FRAGMENT)
		const { container } = render(
			<SlideHtml
				url="/f.html"
				width={1200}
				height={900}
				scale={0.5}
				onReady={vi.fn()}
				loader={loader}
			/>,
		)
		const host = container.querySelector('.board-slide-html') as HTMLElement
		const clip = host.parentElement as HTMLElement
		expect(clip.className).toBe('board-slide-clip')
		expect(clip.style.width).toBe('600px')
		expect(clip.style.height).toBe('450px')
		// Der Rahmen liegt außerhalb des Shadow Roots: Folien-CSS erreicht ihn nicht.
		expect(host.shadowRoot?.contains(clip)).toBe(false)
	})

	it('macht Links der Folie nach außen zu Links in neuem Tab ohne Opener', async () => {
		const html = FRAGMENT.replace(
			'</h1>',
			'</h1><a id="e" href="https://evil.test/p">x</a><a id="p" href="/board-content/demo/docs/a.pdf" download>y</a>',
		)
		const loader = new FragmentLoader(4, async () => html)
		const { container } = render(
			<SlideHtml
				url="/l.html"
				width={1200}
				height={900}
				scale={1}
				onReady={vi.fn()}
				loader={loader}
			/>,
		)
		await act(async () => {
			await loader.get('/l.html')
		})
		const root = (container.querySelector('.board-slide-html') as HTMLElement).shadowRoot!
		const external = root.querySelector('#e')!
		expect(external.getAttribute('target')).toBe('_blank')
		expect(external.getAttribute('rel')).toBe('noopener noreferrer')
		expect(root.querySelector('#p')!.hasAttribute('target')).toBe(false)
	})

	it('wartet auf die Bilder der Folie, höchstens IMAGE_WAIT_MS', async () => {
		const original = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode')
		const decode = vi.fn(() => new Promise<void>(() => {}))
		Object.defineProperty(HTMLImageElement.prototype, 'decode', {
			value: decode,
			configurable: true,
		})
		const html = FRAGMENT.replace('</h1>', '</h1><img src="/a.png" alt="">')
		const loader = new FragmentLoader(4, async () => html)
		await loader.get('/i.html')
		const onReady = vi.fn()
		const { container } = render(
			<SlideHtml
				url="/i.html"
				width={1200}
				height={900}
				scale={1}
				onReady={onReady}
				loader={loader}
			/>,
		)
		const host = container.querySelector('.board-slide-html') as HTMLElement
		const img = host.shadowRoot?.querySelector('img') as HTMLImageElement
		expect(img.decoding).toBe('async')
		expect(decode).toHaveBeenCalledTimes(1)
		expect(host.style.visibility).toBe('hidden')
		await act(() => new Promise((r) => setTimeout(r, IMAGE_WAIT_MS + 20)))
		await nextFrame()
		expect(host.style.visibility).toBe('')
		expect(onReady).toHaveBeenCalledTimes(1)
		if (original) Object.defineProperty(HTMLImageElement.prototype, 'decode', original)
		else delete (HTMLImageElement.prototype as { decode?: unknown }).decode
	})

	it('leert den Shadow Root beim Entfernen', async () => {
		const loader = new FragmentLoader(4, async () => FRAGMENT)
		await loader.get('/f.html')
		const { container, unmount } = render(
			<SlideHtml
				url="/f.html"
				width={1200}
				height={900}
				scale={1}
				onReady={() => {}}
				loader={loader}
			/>,
		)
		const host = container.querySelector('.board-slide-html') as HTMLElement
		expect(host.shadowRoot?.innerHTML).toContain('class="folie"')
		unmount()
		expect(host.shadowRoot?.innerHTML).toBe('')
	})
})

describe('SlideHtml Keep-alive', () => {
	it('versteckt behält den Shadow Root; wieder gezeigt ist er ohne Neuladen da und meldet sich erneut', async () => {
		let loads = 0
		const loader = new FragmentLoader(4, async () => {
			loads++
			return FRAGMENT
		})
		await loader.get('/f.html')
		const onReady = vi.fn()
		const props = { url: '/f.html', width: 1200, height: 900, scale: 1, onReady, loader }
		const { container, rerender } = render(<SlideHtml {...props} visible />)
		const host = container.querySelector('.board-slide-html') as HTMLElement
		await nextFrame()
		expect(onReady).toHaveBeenCalledTimes(1)
		const heading = host.shadowRoot?.querySelector('.folie h1')

		rerender(<SlideHtml {...props} visible={false} />)
		expect(host.style.display).toBe('none')
		expect(host.style.visibility).toBe('hidden')
		expect(host.shadowRoot?.querySelector('.folie h1')).toBe(heading)

		rerender(<SlideHtml {...props} visible />)
		await nextFrame()
		expect(host.style.display).toBe('')
		expect(host.style.visibility).toBe('')
		expect(host.shadowRoot?.querySelector('.folie h1')).toBe(heading)
		expect(onReady).toHaveBeenCalledTimes(2)
		expect(loads).toBe(1)
	})

	it('decorateShown läuft nur, solange die Folie gezeigt wird (interaktive Bereiche verschwinden beim Verstecken)', async () => {
		const loader = new FragmentLoader(4, async () => FRAGMENT)
		await loader.get('/f.html')
		const weg = vi.fn()
		const decorateShown = vi.fn((root: ShadowRoot) => {
			expect(root.querySelector('.folie h1')).not.toBeNull()
			return weg
		})
		const props = {
			url: '/f.html',
			width: 1200,
			height: 900,
			scale: 1,
			onReady: () => {},
			loader,
			decorateShown,
		}
		const { rerender, unmount } = render(<SlideHtml {...props} visible />)
		await nextFrame()
		expect(decorateShown).toHaveBeenCalledTimes(1)
		rerender(<SlideHtml {...props} visible={false} />)
		expect(weg).toHaveBeenCalledTimes(1)
		rerender(<SlideHtml {...props} visible />)
		expect(decorateShown).toHaveBeenCalledTimes(2)
		unmount()
		expect(weg).toHaveBeenCalledTimes(2)
	})

	it('hält die Bilder der Folie fest (gleiche Ressource beim Wiederkehren)', async () => {
		const html = FRAGMENT.replace(
			'</h1>',
			'</h1><img src="/a.png" alt=""><img src="/b.png" alt=""><svg><image href="/c.webp"></image></svg>',
		)
		const loader = new FragmentLoader(4, async () => html)
		await loader.get('/i.html')
		const keeper = new ImageKeeper(10)
		render(
			<SlideHtml
				url="/i.html"
				width={1200}
				height={900}
				scale={1}
				onReady={() => {}}
				loader={loader}
				keeper={keeper}
			/>,
		)
		expect(keeper.size).toBe(3)
	})
})

describe('ImageKeeper', () => {
	it('hält jede Adresse einmal, höchstens max (LRU)', () => {
		const keeper = new ImageKeeper(2)
		keeper.keep('/a.png')
		keeper.keep('/a.png')
		keeper.keep('')
		expect(keeper.size).toBe(1)
		keeper.keep('/b.png')
		keeper.keep('/c.png')
		expect(keeper.size).toBe(2)
	})
})

describe('FrameView', () => {
	const layout = layoutFrame(fixtureManifest.frames[0])

	it('Vorschaubild bleibt sichtbar, bis das HTML gerendert ist', async () => {
		const pending = deferred()
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
			const text = await pending.promise
			return new Response(text)
		})
		const { container, rerender } = render(
			<FrameView layout={layout} lod="thumb" onOpenDoc={() => {}} />,
		)
		const frame = container.querySelector('.board-frame') as HTMLElement
		const img = frame.querySelector('img') as HTMLImageElement
		expect(img.getAttribute('src')).toBe(layout.frame.slide.thumb)
		expect(img.getAttribute('decoding')).toBe('async')
		expect(img.getAttribute('loading')).toBe('lazy')
		expect(frame.querySelector('.board-slide-html')).toBeNull()

		rerender(<FrameView layout={layout} lod="html" onOpenDoc={() => {}} />)
		expect(frame.querySelector('.board-slide-html')).not.toBeNull()
		expect(img.style.visibility).toBe('')
		expect(frame.dataset.ready).toBeUndefined()

		await act(async () => pending.resolve(FRAGMENT))
		await nextFrame()
		expect(frame.dataset.ready).toBe('1')
		expect(img.style.visibility).toBe('hidden')

		rerender(<FrameView layout={layout} lod="thumb" onOpenDoc={() => {}} />)
		expect(frame.querySelector('.board-slide-html')).toBeNull()
		expect(img.style.visibility).toBe('')
		expect(frame.dataset.ready).toBeUndefined()
		fetchSpy.mockRestore()
	})

	it('versteckt (Keep-alive): bleibt eingehängt, ohne Anzeige; mit keepHtml bleibt das HTML und ist beim Wiederkehren sofort scharf', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => new Response(FRAGMENT))
		const view = (lod: 'thumb' | 'html', hidden = false) => (
			<FrameView layout={layout} lod={lod} hidden={hidden} keepHtml onOpenDoc={() => {}} />
		)
		const { container, rerender } = render(view('html'))
		const frame = container.querySelector('.board-frame') as HTMLElement
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0))
		})
		await nextFrame()
		expect(frame.dataset.ready).toBe('1')
		const host = frame.querySelector('.board-slide-html') as HTMLElement
		const content = host.shadowRoot?.firstElementChild
		const fetches = fetchSpy.mock.calls.length

		rerender(view('thumb', true))
		expect(frame.style.display).toBe('none')
		expect(frame.dataset.ready).toBeUndefined()
		expect(frame.querySelector('.board-slide-html')).toBe(host)
		expect(host.shadowRoot?.firstElementChild).toBe(content)

		rerender(view('html'))
		await nextFrame()
		expect(frame.style.display).toBe('')
		expect(frame.dataset.ready).toBe('1')
		expect(host.shadowRoot?.firstElementChild).toBe(content)
		expect(fetchSpy).toHaveBeenCalledTimes(fetches)
		fetchSpy.mockRestore()
	})

	it('kleines Vorschaubild in der Übersicht; das große erst bei Bedarf, danach bleibt es', () => {
		const small = layoutFrame({
			...fixtureManifest.frames[0],
			slide: { ...fixtureManifest.frames[0].slide, thumbSmall: '/s.webp' },
		})
		const view = (lod: 'thumb-s' | 'thumb') => (
			<FrameView layout={small} lod={lod} onOpenDoc={() => {}} />
		)
		const { container, rerender } = render(view('thumb-s'))
		const srcs = () =>
			[...container.querySelectorAll<HTMLImageElement>('img.board-thumb')]
				.filter((img) => img.style.display !== 'none')
				.map((img) => img.getAttribute('src'))
		expect(srcs()).toEqual(['/s.webp'])
		expect(container.querySelectorAll('img.board-thumb')).toHaveLength(1)

		rerender(view('thumb'))
		// Bis das große geladen ist, liegt das kleine darunter.
		expect(srcs()).toEqual(['/s.webp', small.frame.slide.thumb])
		const large = container.querySelectorAll<HTMLImageElement>('img.board-thumb')[1]
		act(() => large.dispatchEvent(new Event('load')))
		expect(srcs()).toEqual([small.frame.slide.thumb])

		rerender(view('thumb-s'))
		expect(srcs()).toEqual(['/s.webp'])
		expect(container.querySelectorAll('img.board-thumb')[1]).toBe(large)
	})

	it('Pillen sind Links in neuem Tab, Karten öffnen den Kopiertext', () => {
		const onOpenDoc = vi.fn()
		const { container } = render(<FrameView layout={layout} lod="thumb" onOpenDoc={onOpenDoc} />)
		const pills = [...container.querySelectorAll<HTMLAnchorElement>('a.board-pill')]
		expect(pills.map((a) => a.href)).toContain('https://github.com/example')
		expect(pills.every((a) => a.target === '_blank' && a.rel.includes('noopener'))).toBe(true)
		const cards = container.querySelectorAll<HTMLButtonElement>('.board-doc')
		expect(cards).toHaveLength(2)
		act(() => cards[1].querySelector<HTMLButtonElement>('.board-doc-open')!.click())
		expect(onOpenDoc).toHaveBeenCalledWith(layout.frame.kopiertexte[1])
	})
})

describe('FrameView: Kopier-Symbole', () => {
	const base = fixtureManifest.frames[0]
	const frame = {
		...base,
		slide: { ...base.slide, html: '/kopier.html' },
		kopiertexte: [{ ...base.kopiertexte[0], anker: 1 }, base.kopiertexte[1]],
	}
	const html = FRAGMENT.replace(
		'</h1>',
		'</h1><pre data-miro="code" data-kopiertext="1">{{ $json.betrag }}</pre>',
	)
	const zoom = { camera: { z: 0.5 }, subscribe: () => () => {} }
	const mount = async (props: { copyZoom?: typeof zoom }) => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async (url) =>
				String(url).endsWith('.html') ? new Response(html) : new Response('{{ $json.betrag }}'),
			)
		const view = render(
			<FrameView layout={layoutFrame(frame)} lod="html" onOpenDoc={() => {}} {...props} />,
		)
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0))
		})
		await nextFrame()
		const host = view.container.querySelector('.board-slide-html') as HTMLElement
		fetchSpy.mockRestore()
		return { ...view, host }
	}

	it('mit Kamera: Symbol im Textfeld der Folie, Karte nur für den Kopiertext ohne Box', async () => {
		const { container, host } = await mount({ copyZoom: zoom })
		const box = host.shadowRoot!.querySelector('[data-kopiertext="1"]')!
		expect(box.querySelector('button.kt-knopf')).not.toBeNull()
		expect(host.style.getPropertyValue('--kt-s')).toBe(String(1 / ((3200 / 1200) * 0.5)))
		const cards = [...container.querySelectorAll('.board-doc')]
		expect(cards.map((c) => c.textContent)).toEqual(['Ohne TitelKopiertextKopieren'])
	})

	it('ohne Kamera (Druckansicht): kein Symbol, Anker und Text der Folie bleiben', async () => {
		const { host } = await mount({})
		const box = host.shadowRoot!.querySelector('[data-kopiertext="1"]')!
		expect(box.textContent).toBe('{{ $json.betrag }}')
		expect(host.shadowRoot!.querySelector('button, style[data-kt-stil]')).toBeNull()
	})
})

describe('FrameView: Datei-Karten (Herunterladen)', () => {
	const base = fixtureManifest.frames[0]
	const datei: ContentDoc = {
		titel: 'Kundenliste',
		url: '/board-content/fixture/docs/tag01-05-checkin-3.csv',
		herkunft: 'quelle',
		art: 'datei',
		dateiname: 'kunden.csv',
		bytes: 700,
	}
	const frame = { ...base, kopiertexte: [...base.kopiertexte, datei] }

	/** Kamera mit Zoom z, die der Test ändern kann. */
	function kamera(z: number) {
		const listeners = new Set<(c: { z: number }) => void>()
		return {
			camera: { z },
			subscribe(l: (c: { z: number }) => void) {
				listeners.add(l)
				return () => listeners.delete(l)
			},
			set(next: number) {
				this.camera = { z: next }
				for (const l of listeners) l(this.camera)
			},
			listeners,
		}
	}

	it('ein Link mit href und download (Name aus der Quelle), Unterzeile mit Typ und Größe, kein Kopier-Knopf', async () => {
		resetDocCopy()
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async (url) =>
				String(url).endsWith('.html') ? new Response(FRAGMENT) : new Response('Text'),
			)
		const zoom = kamera(0.25)
		const { container } = render(
			<FrameView
				layout={layoutFrame(frame)}
				lod="html"
				onOpenDoc={() => {}}
				copyZoom={zoom}
				interaktiv
			/>,
		)
		await act(async () => {
			await new Promise((r) => setTimeout(r, 0))
		})
		const karten = [...container.querySelectorAll<HTMLElement>('.board-doc')]
		expect(karten).toHaveLength(3)
		const karte = container.querySelector<HTMLAnchorElement>('a.board-doc-datei')!
		expect(karten[2]).toBe(karte)
		expect(karte.getAttribute('href')).toBe(datei.url)
		expect(karte.getAttribute('download')).toBe('kunden.csv')
		expect(karte.getAttribute('draggable')).toBe('false')
		expect(karte.textContent).toBe('KundenlisteCSV-Datei · 1 KBHerunterladen')
		expect(karte.getAttribute('aria-label')).toBe('Kundenliste herunterladen (CSV-Datei · 1 KB)')
		expect(karte.querySelector('button, .board-doc-open[type]')).toBeNull()
		expect(karte.textContent).not.toMatch(/Kopier/)
		// in der Reihe hinter den beiden Kopiertexten
		expect(karte.style.left).toBe(`${2 * (DOC_WIDTH + DOC_GAP)}px`)
		// Kein Laden vorab: nur Folie und Kopiertexte, nie die Datei
		const geladen = fetchSpy.mock.calls.map(([u]) => String(u))
		expect(geladen.some((u) => u.endsWith('.txt'))).toBe(true)
		expect(geladen).not.toContain(datei.url)
		// Touch-Trefferfläche: 1 / Zoom am Link, nur bei Zoomänderung neu
		expect(karte.style.getPropertyValue('--inv-z')).toBe('4')
		act(() => zoom.set(0.5))
		expect(karte.style.getPropertyValue('--inv-z')).toBe('2')
		fetchSpy.mockRestore()
	})

	it('Klick: kein Panel; ohne Kamera (Druckansicht) kein --inv-z', () => {
		const onOpenDoc = vi.fn()
		const zoom = kamera(1)
		const { container, unmount } = render(
			<FrameView layout={layoutFrame(frame)} lod="thumb" onOpenDoc={onOpenDoc} copyZoom={zoom} />,
		)
		const karte = container.querySelector<HTMLAnchorElement>('a.board-doc-datei')!
		// jsdom kann nicht herunterladen: die Standardaktion hier abfangen (Reacts Handler läuft trotzdem)
		karte.addEventListener('click', (e) => e.preventDefault())
		act(() => karte.click())
		expect(onOpenDoc).not.toHaveBeenCalled()
		unmount()
		expect(zoom.listeners.size).toBe(0)
		const druck = render(<FrameView layout={layoutFrame(frame)} lod="html" onOpenDoc={() => {}} />)
		const ohne = druck.container.querySelector<HTMLAnchorElement>('a.board-doc-datei')!
		expect(ohne.style.getPropertyValue('--inv-z')).toBe('')
	})
})

describe('FrameView: Quiz-Karte', () => {
	const quizFrame = () => ({
		...fixtureManifest.frames[0]!,
		quiz: [
			{
				nr: 1,
				titel: 'Quiz',
				url: '/board-content/fixture/quiz/a-1.json',
				hash: '0a1b2c3d4e5f',
				anzahl: 2,
				box: { x: 200, y: 300, w: 1600, h: 900 },
			},
		],
	})

	const mountFetch = () =>
		vi.spyOn(globalThis, 'fetch').mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						titel: 'Quiz',
						fragen: [1, 2].map((n) => ({
							frage: `F${n}`,
							antworten: ['a', 'b', 'c', 'd'],
							richtig: 0,
							begruendung: 'weil',
						})),
					}),
				),
		)

	const karte = (c: HTMLElement) => c.querySelector('[data-board-quiz]') as HTMLElement | null
	const ansicht = async (props: {
		interaktiv?: boolean
		lod?: 'html' | 'thumb' | 'thumb-s'
		hidden?: boolean
	}) => {
		const layout = layoutFrame(quizFrame())
		const r = render(
			<FrameView
				layout={layout}
				lod={props.lod ?? 'html'}
				hidden={props.hidden}
				interaktiv={props.interaktiv}
				onOpenDoc={() => {}}
			/>,
		)
		await act(async () => {
			await new Promise((res) => setTimeout(res, 20))
		})
		return r
	}

	it('liegt mit interaktiv an der Box des Frames', async () => {
		const spy = mountFetch()
		const { container } = await ansicht({ interaktiv: true })
		await waitFor(() => expect(karte(container)).not.toBeNull())
		const el = karte(container)!
		expect(el.dataset.boardQuiz).toBe(`${fixtureManifest.frames[0]!.id}#1`)
		expect(el.style.left).toBe('200px')
		expect(el.style.top).toBe('300px')
		expect(el.style.width).toBe('1600px')
		expect(el.style.height).toBe('900px')
		spy.mockRestore()
	})

	it('fehlt ohne interaktiv (Druck), in der kleinsten Detailstufe und aus dem Bild gecullt', async () => {
		const spy = mountFetch()
		// Gegenprobe zuerst: mit interaktiv kommt die Karte, damit „fehlt“ unten etwas heißt
		const mit = await ansicht({ interaktiv: true })
		await waitFor(() => expect(karte(mit.container)).not.toBeNull())
		cleanup()
		expect(karte((await ansicht({})).container)).toBeNull()
		cleanup()
		expect(karte((await ansicht({ interaktiv: true, lod: 'thumb-s' })).container)).toBeNull()
		cleanup()
		expect(karte((await ansicht({ interaktiv: true, hidden: true })).container)).toBeNull()
		spy.mockRestore()
	})
})
