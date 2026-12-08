// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	ANTWORT_DATEIEN,
	ANTWORT_FEHLEN,
	ANTWORT_FORTSCHRITT,
	baueSrcdoc,
	CSP,
	CSP_WASM,
	installInteraktiv,
	ladeDateien,
	ladeSchriften,
	NACHRICHT_DATEIEN_BITTE,
	NACHRICHT_ENDE,
	NACHRICHT_RAD,
	RAD_MAX,
	SANDBOX,
} from './interaktiv'
import { ATKINSON_FONTS } from '../content/schriften'

const SPIEL =
	'<!DOCTYPE html><html lang="de"><head><title>Spiel</title></head><body><svg id="feld"></svg></body></html>'
const FRAME = {
	id: 'frame:trail-tag03-20-zugabe',
	interaktiv: [
		{ nr: 1, titel: 'Bergab im Nebel', url: '/board-content/trail/interaktiv/x-1.html' },
	],
}
const FOLIE =
	'<div class="folie"><h1>Bergab</h1><div class="spielfeld" data-interaktiv="1"><svg></svg>' +
	'<button type="button" data-interaktiv-start>Spielen</button></div></div>'

/** Wie im Board: Bildausschnitt mit Host und Shadow Root, Zeiger-Ereignisse am Bildausschnitt gezählt. */
function setup(html = FOLIE) {
	const viewport = document.createElement('div')
	viewport.className = 'board-viewport'
	const host = document.createElement('div')
	viewport.appendChild(host)
	document.body.appendChild(viewport)
	const root = host.attachShadow({ mode: 'open' })
	root.innerHTML = html
	const seen: string[] = []
	for (const type of ['pointerdown', 'mousedown', 'dblclick'])
		viewport.addEventListener(type, () => seen.push(type))
	return { viewport, host, root, seen }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const fire = (target: EventTarget, type: string, init: MouseEventInit = {}) =>
	target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, ...init }))

async function gestartet(root: ShadowRoot, laden = vi.fn(async () => SPIEL)) {
	const aufraeumen = installInteraktiv(root, {
		frame: FRAME,
		laden,
		schriften: async () => "@font-face{font-family:'Test Sans'}",
	})
	fire(root.querySelector('[data-interaktiv-start]')!, 'click')
	await flush()
	await flush()
	return { aufraeumen, laden }
}

afterEach(() => {
	document.body.innerHTML = ''
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

describe('baueSrcdoc', () => {
	it('stellt Doctype, Policy ohne Netz, Board-Skript und Schriften vor den Inhalt der Datei', () => {
		const doc = baueSrcdoc(SPIEL, '@font-face{}')
		expect(
			doc.startsWith(`<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${CSP}">`),
		).toBe(true)
		expect(doc.endsWith(SPIEL)).toBe(true)
		expect(doc).toContain(`'${NACHRICHT_RAD}'`)
		expect(doc).toContain(`'${NACHRICHT_ENDE}'`)
		expect(doc.indexOf('@font-face{}')).toBeLessThan(doc.indexOf(SPIEL))
	})

	it('die Policy erlaubt nichts aus dem Netz: kein connect, keine Bilder, Schriften oder Medien von Adressen', () => {
		expect(CSP).toContain("default-src 'none'")
		expect(CSP).not.toMatch(/connect-src|https?:|'self'|\*/)
		expect(CSP).toContain('font-src data:')
		expect(CSP).toContain("form-action 'none'")
		expect(SANDBOX).toBe('allow-scripts')
	})

	it('mit Dateien vom Board: dieselbe Policy plus nur WebAssembly übersetzen, kein eval, weiter kein Netz', () => {
		expect(CSP_WASM).toBe(
			CSP.replace("script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'wasm-unsafe-eval'"),
		)
		expect(CSP_WASM).not.toMatch(/'unsafe-eval'|connect-src|https?:|'self'|\*/)
		expect(baueSrcdoc(SPIEL, '', { wasm: true })).toContain(`content="${CSP_WASM}"`)
		expect(baueSrcdoc(SPIEL, '')).not.toContain('wasm-unsafe-eval')
	})

	it('Esc fürs Spiel: das Skript im iframe meldet bei Esc kein Ende, Rad geht weiter ans Board', () => {
		const spiel = baueSrcdoc(SPIEL, '', { escImSpiel: true })
		expect(spiel).not.toContain(`'${NACHRICHT_ENDE}'`)
		expect(spiel).toContain(`'${NACHRICHT_RAD}'`)
		expect(baueSrcdoc(SPIEL, '')).toContain("if (e.key === 'Escape')")
	})
})

const antwort = (
	inhalt: Uint8Array<ArrayBuffer> | string,
	typ = 'application/octet-stream',
	status = 200,
) => new Response(inhalt, { status, headers: { 'content-type': typ } })

describe('ladeDateien', () => {
	const DATEIEN = [
		{ name: 'a.js', url: '/x/a.js', bytes: 3 },
		{ name: 'b.wad', url: '/x/b.wad', bytes: 2 },
	]

	it('lädt nacheinander, meldet den Fortschritt in Bytes und gibt die Inhalte nach Namen zurück', async () => {
		const stand: [number, number][] = []
		const inhalte = await ladeDateien(
			DATEIEN,
			(g, s) => stand.push([g, s]),
			async (url) =>
				antwort(url.endsWith('a.js') ? new Uint8Array([1, 2, 3]) : new Uint8Array([4, 5])),
		)
		expect(Object.keys(inhalte!)).toEqual(['a.js', 'b.wad'])
		expect([...new Uint8Array(inhalte!['b.wad'])]).toEqual([4, 5])
		expect(stand.at(-1)).toEqual([5, 5])
	})

	it.each([
		['404', () => antwort('', 'text/plain', 404)],
		[
			'Ersatzseite (index.html mit 200)',
			() => antwort('<!doctype html>', 'text/html; charset=utf-8'),
		],
		['andere Länge als im Manifest', () => antwort(new Uint8Array([1]))],
		[
			'Netzfehler',
			() => {
				throw new TypeError('Failed to fetch')
			},
		],
	])('null bei %s', async (_, holen) => {
		expect(
			await ladeDateien(
				DATEIEN,
				() => {},
				async () => holen(),
			),
		).toBeNull()
	})
})

describe('ladeSchriften', () => {
	const stubFetch = (urls: string[]) =>
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				urls.push(url)
				return new Response(new Uint8Array([1, 2, 3]))
			}),
		)
	const THEME = [
		{ familie: 'Theme Sans', url: '/theme/fonts/sans-400.woff2', gewicht: '400' },
		{ familie: 'Theme Sans', url: '/theme/fonts/sans-700.woff2', gewicht: '700', stil: 'italic' },
	]

	it('ohne Modul- und Theme-Schriften: die Schrift der Engine (Atkinson) als data:-URLs', async () => {
		const urls: string[] = []
		stubFetch(urls)
		const css = await ladeSchriften([], async () => [])
		expect(urls).toEqual(ATKINSON_FONTS.map((s) => s.url))
		expect(css.split('\n')).toHaveLength(ATKINSON_FONTS.length)
		expect(css).toContain('font-family: "Atkinson Hyperlegible Next"')
		expect(css).toContain('src: url("data:font/woff2;base64,AQID") format(\'woff2\')')
	})

	it('ohne Modulschriften, mit Theme: die Schriften des Themes', async () => {
		const urls: string[] = []
		stubFetch(urls)
		const css = await ladeSchriften([], async () => THEME)
		expect(urls).toEqual(THEME.map((s) => s.url))
		expect(css).toContain('font-family: "Theme Sans"')
		expect(css).toContain('font-style: italic')
		expect(css).not.toContain('Atkinson')
	})

	it('mit Modulschriften: nur diese, das Theme wird nicht einmal gefragt', async () => {
		stubFetch([])
		const theme = vi.fn(async () => THEME)
		const css = await ladeSchriften(
			[{ familie: 'Own', url: '/fonts-ofl/own.woff2', gewicht: '400' }],
			theme,
		)
		expect(theme).not.toHaveBeenCalled()
		expect(css).toContain('font-family: "Own"')
		expect(css).not.toContain('Theme Sans')
	})

	it('nimmt bei einem Modul mit eigenen Schriften (Manifest schriften) diese statt der Engine-Schrift', async () => {
		const urls: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				urls.push(url)
				return url.includes('fehlt')
					? new Response('', { status: 404 })
					: new Response(new Uint8Array([1, 2, 3]))
			}),
		)
		const css = await ladeSchriften([
			{ familie: 'Sans', url: '/fonts-ofl/sans-400.woff2', gewicht: '400', bereich: 'U+0000-00FF' },
			{ familie: 'Sans', url: '/fonts-ofl/fehlt.woff2', gewicht: '700' },
		])
		expect(urls).toEqual(['/fonts-ofl/sans-400.woff2', '/fonts-ofl/fehlt.woff2'])
		expect(css).toBe(
			`@font-face { font-family: "Sans"; src: url("data:font/woff2;base64,AQID") format('woff2'); font-weight: 400; font-style: normal; font-display: swap; unicode-range: U+0000-00FF; }`,
		)
	})
})

describe('installInteraktiv', () => {
	it('ohne Klick: nur der Knopf nimmt Zeiger an, kein iframe, nichts geladen; das Board startet am Knopf nichts', () => {
		const { root, seen } = setup()
		const laden = vi.fn(async () => SPIEL)
		installInteraktiv(root, { frame: FRAME, laden, schriften: async () => '' })
		expect(root.querySelector('style[data-ia-stil]')?.textContent).toContain(
			'[data-interaktiv-start] { pointer-events: auto',
		)
		expect(root.querySelector('iframe')).toBeNull()
		const knopf = root.querySelector('[data-interaktiv-start]')!
		fire(knopf, 'pointerdown')
		fire(knopf, 'mousedown')
		expect(seen).toEqual([])
		expect(laden).not.toHaveBeenCalled()
		fire(root.querySelector('svg')!, 'pointerdown')
		expect(seen).toEqual(['pointerdown'])
	})

	it('Klick auf Spielen: Datei im iframe mit sandbox allow-scripts über dem Bereich, dazu Fertig', async () => {
		const { root } = setup()
		const { laden } = await gestartet(root)
		expect(laden).toHaveBeenCalledWith(FRAME.interaktiv[0].url)
		const iframe = root.querySelector<HTMLIFrameElement>('.spielfeld iframe.ia-rahmen')!
		expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
		expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer')
		expect(iframe.title).toBe('Bergab im Nebel')
		expect(iframe.srcdoc).toBe(baueSrcdoc(SPIEL, "@font-face{font-family:'Test Sans'}"))
		expect(root.querySelector('.spielfeld .ia-fertig')?.textContent).toBe('Fertig')
		expect(root.querySelector<HTMLElement>('.spielfeld')!.style.position).toBe('relative')
	})

	it('Fertig räumt das iframe weg, die Folie ist wieder wie vorher und lässt sich neu starten', async () => {
		const { root } = setup()
		await gestartet(root)
		fire(root.querySelector('.ia-fertig')!, 'click')
		expect(root.querySelector('iframe')).toBeNull()
		expect(root.querySelector('.ia-fertig')).toBeNull()
		expect(root.querySelector('.spielfeld')!.hasAttribute('style')).toBe(false)
		fire(root.querySelector('[data-interaktiv-start]')!, 'click')
		await flush()
		await flush()
		expect(root.querySelectorAll('iframe')).toHaveLength(1)
	})

	it('Nachricht „Ende“ nur vom eigenen iframe beendet; Esc auf dem Board beendet auch', async () => {
		const { root } = setup()
		await gestartet(root)
		const iframe = root.querySelector('iframe')!
		window.dispatchEvent(
			new MessageEvent('message', { data: { typ: NACHRICHT_ENDE }, source: window }),
		)
		expect(root.querySelector('iframe')).not.toBeNull()
		window.dispatchEvent(
			new MessageEvent('message', { data: { typ: NACHRICHT_ENDE }, source: iframe.contentWindow }),
		)
		expect(root.querySelector('iframe')).toBeNull()

		fire(root.querySelector('[data-interaktiv-start]')!, 'click')
		await flush()
		await flush()
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		expect(root.querySelector('iframe')).toBeNull()
	})

	it('Rad aus dem iframe kommt als Rad-Ereignis am Board an (begrenzt), das Spiel läuft weiter', async () => {
		const { root, viewport } = setup()
		await gestartet(root)
		const iframe = root.querySelector('iframe')!
		const raeder: WheelEvent[] = []
		viewport.addEventListener('wheel', (e) => raeder.push(e))
		window.dispatchEvent(
			new MessageEvent('message', {
				data: {
					typ: NACHRICHT_RAD,
					x: 40,
					y: 30,
					dx: 0,
					dy: 99999,
					modus: 0,
					strg: true,
					meta: false,
					shift: false,
				},
				source: iframe.contentWindow,
			}),
		)
		window.dispatchEvent(
			new MessageEvent('message', {
				data: { typ: NACHRICHT_RAD, x: 'x', y: 0, dx: 0, dy: 1, modus: 0 },
				source: iframe.contentWindow,
			}),
		)
		expect(raeder).toHaveLength(1)
		expect([raeder[0].clientX, raeder[0].clientY, raeder[0].deltaY, raeder[0].ctrlKey]).toEqual([
			40,
			30,
			RAD_MAX,
			true,
		])
		expect(root.querySelector('iframe')).toBe(iframe)
	})

	it('Klick daneben (primäre Taste im Bildausschnitt) beendet, rechte Taste nicht', async () => {
		const { root, viewport } = setup()
		await gestartet(root)
		fire(viewport, 'pointerdown', { button: 2 })
		expect(root.querySelector('iframe')).not.toBeNull()
		fire(viewport, 'pointerdown', { button: 0 })
		expect(root.querySelector('iframe')).toBeNull()
	})

	it('Aufräumen (Folie versteckt oder weg) beendet ein laufendes Spiel und nimmt Stil und Listener mit', async () => {
		const { root, seen } = setup()
		const { aufraeumen, laden } = await gestartet(root)
		aufraeumen()
		expect(root.querySelector('iframe, .ia-fertig, style[data-ia-stil]')).toBeNull()
		fire(root.querySelector('[data-interaktiv-start]')!, 'click')
		fire(root.querySelector('[data-interaktiv-start]')!, 'pointerdown')
		await flush()
		expect(laden).toHaveBeenCalledTimes(1)
		expect(seen).toEqual(['pointerdown'])
	})

	it('Datei nicht ladbar: kein iframe, kein Fertig, Hinweis in der Konsole', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const { root } = setup()
		await gestartet(
			root,
			vi.fn(async () => {
				throw new Error('HTTP 404')
			}),
		)
		expect(root.querySelector('iframe, .ia-fertig')).toBeNull()
		expect(warn).toHaveBeenCalled()
	})

	describe('Dateien vom Board', () => {
		const MIT_DATEIEN = {
			id: 'frame:beispiel-grosse-dateien',
			interaktiv: [
				{
					nr: 1,
					titel: 'Spiel mit großer Datei',
					url: '/board-content/beispiel/interaktiv/d-1.html',
					dateien: [
						{
							name: 'doom.wasm',
							url: '/board-content/beispiel/interaktiv/d-1/doom.wasm',
							bytes: 2,
						},
					],
					escImSpiel: true as const,
				},
			],
		}
		async function mitDateien(holen: (url: string) => Promise<Response>) {
			const { root } = setup()
			installInteraktiv(root, {
				frame: MIT_DATEIEN,
				laden: async () => SPIEL,
				schriften: async () => '',
				holen,
			})
			fire(root.querySelector('[data-interaktiv-start]')!, 'click')
			await flush()
			await flush()
			const iframe = root.querySelector('iframe')!
			// jsdom lädt srcdoc nicht, contentWindow ist null: Die Bitte kommt mit source null (passt dazu), danach steht
			// ein Fenster da, das die Antworten sammelt.
			const gesendet: unknown[] = []
			let fenster: { postMessage: (n: unknown) => void } | null = null
			Object.defineProperty(iframe, 'contentWindow', { configurable: true, get: () => fenster })
			const bitte = () =>
				window.dispatchEvent(
					new MessageEvent('message', { data: { typ: NACHRICHT_DATEIEN_BITTE }, source: null }),
				)
			const verbinde = () => {
				fenster = { postMessage: (n: unknown) => gesendet.push(n) }
			}
			return { root, iframe, gesendet, bitte, verbinde }
		}

		it('erst auf Bitte der Datei: laden, Fortschritt melden, Inhalte hereingeben; Policy mit WebAssembly, Esc fürs Spiel', async () => {
			const holen = vi.fn(async () => antwort(new Uint8Array([7, 8])))
			const { root, iframe, gesendet, bitte, verbinde } = await mitDateien(holen)
			expect(holen).not.toHaveBeenCalled()
			expect(iframe.srcdoc).toContain('wasm-unsafe-eval')
			expect(iframe.srcdoc).not.toContain(`'${NACHRICHT_ENDE}'`)
			expect(root.querySelector('.ia-fertig')!.getAttribute('title')).toBe('Fertig')
			bitte()
			bitte()
			verbinde()
			await vi.waitFor(() => expect(gesendet.at(-1)).toMatchObject({ typ: ANTWORT_DATEIEN }))
			expect(holen).toHaveBeenCalledTimes(1)
			expect(holen).toHaveBeenCalledWith('/board-content/beispiel/interaktiv/d-1/doom.wasm')
			expect(gesendet[0]).toEqual({ typ: ANTWORT_FORTSCHRITT, geladen: 2, gesamt: 2 })
			const { dateien } = gesendet.at(-1) as { dateien: Record<string, ArrayBuffer> }
			expect([...new Uint8Array(dateien['doom.wasm'])]).toEqual([7, 8])
		})

		it('fehlt eine Datei, bekommt die Datei die Meldung statt der Inhalte', async () => {
			vi.spyOn(console, 'warn').mockImplementation(() => {})
			const { gesendet, bitte, verbinde } = await mitDateien(async () =>
				antwort('', 'text/plain', 404),
			)
			bitte()
			verbinde()
			await vi.waitFor(() => expect(gesendet).toEqual([{ typ: ANTWORT_FEHLEN }]))
		})

		it('Bereich ohne Dateien: eine Bitte lädt nichts', async () => {
			const { root } = setup()
			const holen = vi.fn(async () => antwort(new Uint8Array([1])))
			installInteraktiv(root, {
				frame: FRAME,
				laden: async () => SPIEL,
				schriften: async () => '',
				holen,
			})
			fire(root.querySelector('[data-interaktiv-start]')!, 'click')
			await flush()
			await flush()
			const iframe = root.querySelector('iframe')!
			expect(iframe.srcdoc).not.toContain('wasm-unsafe-eval')
			window.dispatchEvent(
				new MessageEvent('message', {
					data: { typ: NACHRICHT_DATEIEN_BITTE },
					source: iframe.contentWindow,
				}),
			)
			await flush()
			expect(holen).not.toHaveBeenCalled()
		})
	})

	it('Bereich ohne Element oder Knopf: nichts installiert', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		const { root } = setup('<div class="folie"><div data-interaktiv="1"></div></div>')
		installInteraktiv(root, { frame: FRAME, laden: async () => SPIEL, schriften: async () => '' })
		expect(root.querySelector('style')).toBeNull()
	})
})
