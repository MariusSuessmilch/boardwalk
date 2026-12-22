// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { fetchWsToken } from '../../../auth'
import { Awareness } from 'y-protocols/awareness'
import { BoardStore, type AnyShape } from '../../core'
import { note } from '../../core/test-helpers'
import type { BoardStatus } from '../../sync'
import { KursState } from '../../sync/kurs'
import { Presence } from '../../sync/presence'
import FRAGMENT from '../__fixtures__/fragment.html?raw'
import { fixtureManifest } from '../__fixtures__/manifest'
import PrintPage, { PRINT_CONNECT_TIMEOUT_MS } from './PrintPage'

/** Verbindung, deren Status der Test setzt; ihr Arbeitsdokument enthält `shapes`. */
const fake = vi.hoisted(() => ({
	status: 'connecting' as string,
	/** Optionen des letzten connectBoard-Aufrufs (Raum, Modul) */
	options: null as null | { courseId: string; modul?: string },
	/** Token des letzten connectBoard-Aufrufs */
	token: undefined as unknown,
	listeners: new Set<(s: string) => void>(),
	/** Store des letzten connectBoard-Aufrufs (für Shapes im Test) */
	store: null as null | { create: (shape: object) => void },
	/** Shapes, mit denen das Arbeitsdokument startet */
	shapes: [] as unknown[],
	set(next: string) {
		this.status = next
		for (const l of this.listeners) l(next)
	},
}))

vi.mock('../../sync/connection', async (importOriginal) => {
	const real = await importOriginal<typeof import('../../sync/connection')>()
	return {
		...real,
		connectBoard: (options: { courseId: string; modul?: string; token: unknown }) => {
			fake.options = options
			fake.token = options.token
			const doc = new Y.Doc()
			const store = new BoardStore(doc)
			fake.store = store as unknown as typeof fake.store
			for (const shape of fake.shapes as AnyShape[]) store.create(shape)
			return {
				kursDoc: new Y.Doc(),
				arbeitDoc: doc,
				store,
				kurs: new KursState(new Y.Doc()),
				presence: new Presence(new Awareness(doc), { publish: false }),
				generation: 0,
				subscribeArbeit: () => () => {},
				me: new Promise(() => {}),
				status: {
					get: () => fake.status as BoardStatus,
					subscribe: (l: (s: string) => void) => {
						fake.listeners.add(l)
						return () => fake.listeners.delete(l)
					},
				},
				destroy: () => {},
			}
		},
	}
})

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
	})
	fake.status = 'connecting'
	fake.token = undefined
	fake.listeners.clear()
	fake.shapes = []
	window.history.pushState({}, '', '/neu/druck/001/tag01')
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(JSON.stringify(fixtureManifest), { status: 200 })),
	)
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

/** Manifest laden lassen und Effekte (Verbindung) laufen lassen. */
async function mount() {
	const view = render(<PrintPage />)
	for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve())
	expect(fake.listeners.size).toBe(1)
	return view.container.querySelector('[data-testid="druck-status"]')!
}

describe('PrintPage: Anmeldung', () => {
	it('verbindet mit fetchWsToken (Token je Verbindungsaufbau), nicht mit einem Wert aus dem Cookie', async () => {
		await mount()
		expect(fake.token).toBe(fetchWsToken)
	})
})

describe('PrintPage: welche Folien', () => {
	const STAND = 'upl@0123456789ab'
	/** `/auth/status` mit dem angegebenen Nutzer, jede andere Adresse liefert das Manifest; gibt die geladenen Adressen zurück. */
	function stubServer(user: object) {
		const geladen: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url === '/auth/status') {
					return new Response(
						JSON.stringify({ authenticated: true, rootFolder: null, defaultModul: 'upl', user }),
						{ status: 200 },
					)
				}
				geladen.push(url)
				return new Response(JSON.stringify(fixtureManifest), { status: 200 })
			}),
		)
		return geladen
	}

	it('ein nur hochgeladener Kurs druckt die Fassung, die der Server nennt', async () => {
		const geladen = stubServer({
			name: 'T',
			role: 'trainer',
			courseId: '001',
			modul: 'upl',
			boards: [{ modul: 'upl', name: 'Upl', manifestUrl: `/board/inhalt/${STAND}/manifest.json` }],
		})
		window.history.pushState({}, '', '/neu/druck/001/tag01?modul=upl')
		await mount()
		expect(geladen.filter((u) => u.endsWith('manifest.json'))).toEqual([
			`/board/inhalt/${STAND}/manifest.json`,
		])
	})

	it('ein mitgelieferter Kurs mit hochgeladener aktueller Fassung druckt diese, nicht die mitgelieferten Dateien', async () => {
		const geladen = stubServer({
			name: 'P',
			role: 'teilnehmer',
			courseId: '001',
			modul: 'upl',
			manifestUrl: `/board/inhalt/${STAND}/manifest.json`,
		})
		window.history.pushState({}, '', '/neu/druck/001/tag01?modul=upl')
		await mount()
		expect(geladen.filter((u) => u.endsWith('manifest.json'))).toEqual([
			`/board/inhalt/${STAND}/manifest.json`,
		])
	})

	it('ein Kurs-Board druckt den eigenen Folienstand, auch ohne ?stand=', async () => {
		const geladen = stubServer({
			name: 'G',
			role: 'teilnehmer',
			courseId: 'k-2026-11-19-upl-abcdef',
			modul: 'upl',
			kursBoard: { id: 'k-2026-11-19-upl-abcdef', name: 'x', stand: 'upl@aaaaaaaaaaaa' },
		})
		window.history.pushState({}, '', '/neu/druck/k-2026-11-19-upl-abcdef/tag01?modul=upl')
		await mount()
		expect(geladen.filter((u) => u.endsWith('manifest.json'))).toEqual([
			'/board/inhalt/upl@aaaaaaaaaaaa/manifest.json',
		])
	})

	it('ohne Angabe des Servers bleibt es bei den mitgelieferten Dateien', async () => {
		const geladen = stubServer({ name: 'T', role: 'trainer', courseId: '001', modul: 'upl' })
		window.history.pushState({}, '', '/neu/druck/001/tag01?modul=upl')
		await mount()
		expect(geladen.filter((u) => u.endsWith('manifest.json'))).toEqual([
			'/board-content/upl/manifest.json',
		])
	})
})

describe('PrintPage: Verbindungs-Zeitlimit', () => {
	it('offline/connecting länger als 60 s → error mit Grund', async () => {
		const status = await mount()
		act(() => fake.set('offline'))
		act(() => vi.advanceTimersByTime(PRINT_CONNECT_TIMEOUT_MS - 1000))
		expect(status.getAttribute('data-state')).toBe('loading')
		act(() => fake.set('connecting'))
		act(() => vi.advanceTimersByTime(1000))
		expect(status.getAttribute('data-state')).toBe('error')
		expect(status.textContent).toMatch(/Keine Verbindung.*60 s.*connecting/)
		// ein später Abgleich ändert am Fehler nichts mehr
		act(() => fake.set('synced'))
		expect(status.getAttribute('data-state')).toBe('error')
	})

	it('Abgleich vor Ablauf → kein Zeitlimit-Fehler', async () => {
		const status = await mount()
		act(() => fake.set('synced'))
		act(() => vi.advanceTimersByTime(PRINT_CONNECT_TIMEOUT_MS + 5000))
		expect(status.textContent).not.toMatch(/Keine Verbindung/)
	})
})

describe('PrintPage: Modul', () => {
	const manifestUrls = () =>
		(fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
			.map(([url]) => String(url))
			.filter((url) => url.endsWith('manifest.json'))

	it('ohne ?modul= Manifest und Board von primary, mit ?modul= die des Moduls', async () => {
		await mount()
		expect(manifestUrls()).toEqual(['/board-content/primary/manifest.json'])
		expect(fake.options).toMatchObject({ courseId: '001', modul: 'primary' })
		cleanup()
		vi.mocked(fetch).mockClear()
		window.history.pushState({}, '', '/neu/druck/001/tag01?modul=second')
		await mount()
		expect(manifestUrls()).toEqual(['/board-content/second/manifest.json'])
		// verbindet mit dem Board dieses Moduls (001/second/…)
		expect(fake.options).toMatchObject({ courseId: '001', modul: 'second' })
	})

	it('?drucken=1: Leiste am Bildschirm und Druckdialog, sobald die Seiten fertig sind; sonst nichts davon', async () => {
		const print = vi.spyOn(window, 'print').mockImplementation(() => {})
		await mount()
		expect(document.querySelector('.druck-leiste')).toBeNull()
		expect(print).not.toHaveBeenCalled()
		cleanup()
		window.history.pushState({}, '', '/neu/druck/001/tag01?drucken=1')
		await mount()
		await vi.waitFor(() => expect(print).toHaveBeenCalledTimes(1))
		expect(document.querySelector('.druck-leiste')?.textContent).toContain('PDF')
	})

	it('?stand= lädt das Manifest des eingefrorenen Standes', async () => {
		const stand = 'trail@0123456789ab'
		window.history.pushState(
			{},
			'',
			`/neu/druck/k-2026-11-19-trail-3f9a1c/tag01?modul=trail&stand=${encodeURIComponent(stand)}`,
		)
		await mount()
		expect(manifestUrls()).toEqual(['/board/inhalt/trail@0123456789ab/manifest.json'])
		expect(fake.options).toMatchObject({
			courseId: 'k-2026-11-19-trail-3f9a1c',
			modul: 'trail',
		})
	})

	it('ungültiger ?stand=: error, es wird nichts geladen', async () => {
		window.history.pushState({}, '', '/neu/druck/001/tag01?stand=../../x')
		const view = render(<PrintPage />)
		for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve())
		const status = view.container.querySelector('[data-testid="druck-status"]')!
		expect(status.getAttribute('data-state')).toBe('error')
		expect(status.textContent).toMatch(/Folienstand in der Adresse ist ungültig/)
		expect(manifestUrls()).toEqual([])
	})

	it('fehlendes Manifest: error mit verständlicher Meldung', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('', { status: 404 })),
		)
		window.history.pushState({}, '', '/neu/druck/001/tag01?modul=second')
		const view = render(<PrintPage />)
		for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve())
		const status = view.container.querySelector('[data-testid="druck-status"]')!
		expect(status.getAttribute('data-state')).toBe('error')
		expect(status.textContent).toMatch(/Für den Kurs „second“ liegt noch kein/)
	})
})

describe('PrintPage: Kopier-Symbole', () => {
	it('druckt verankerte Kopiertexte ohne Kopier-Symbol (nur der Text der Folie)', async () => {
		vi.useRealTimers()
		const manifest = structuredClone(fixtureManifest)
		manifest.frames[0].kopiertexte[0].anker = 1
		// eigene Adresse: Der Fragment-Cache des Moduls kennt die Fixture-Folien schon aus den Tests oben.
		manifest.frames[0].slide.html = '/board-content/fixture/slides/druck-kopiertext.html'
		const slide = FRAGMENT.replace(
			'</h1>',
			'</h1><pre data-miro="code" data-kopiertext="1">Prompt zum Kopieren</pre>',
		)
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('manifest.json')
					? new Response(JSON.stringify(manifest), { status: 200 })
					: url.endsWith('.html')
						? new Response(slide, { status: 200 })
						: new Response('Text', { status: 200 }),
			),
		)
		const status = await mount()
		act(() => fake.set('synced'))
		for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 10)))
		const root = status.parentElement!
		const hosts = [...root.querySelectorAll<HTMLElement>('.board-slide-html')]
		expect(hosts.length).toBeGreaterThan(0)
		const box = hosts[0].shadowRoot!.querySelector('[data-kopiertext="1"]')
		expect(box?.textContent).toBe('Prompt zum Kopieren')
		for (const host of hosts) expect(host.shadowRoot!.querySelector('button')).toBeNull()
		expect(root.querySelector('[data-kopier-symbol]')).toBeNull()
	})
})

describe('PrintPage: Datei-Karten', () => {
	it('druckt die Karte mit Titel und Unterzeile, ohne Knopf „Herunterladen“; die Datei wird nicht geladen', async () => {
		vi.useRealTimers()
		const manifest = structuredClone(fixtureManifest)
		const url = '/board-content/fixture/docs/tag01-05-checkin-3.csv'
		manifest.frames[0].kopiertexte.push({
			titel: 'Kundenliste',
			url,
			herkunft: 'quelle',
			art: 'datei',
			dateiname: 'kunden.csv',
			bytes: 2048,
		})
		manifest.frames[0].slide.html = '/board-content/fixture/slides/druck-datei.html'
		vi.stubGlobal(
			'fetch',
			vi.fn(async (u: string) =>
				u.endsWith('manifest.json')
					? new Response(JSON.stringify(manifest), { status: 200 })
					: u.endsWith('.html')
						? new Response(FRAGMENT, { status: 200 })
						: new Response('Text', { status: 200 }),
			),
		)
		// print.css wirkt in jsdom nur, wenn er im Dokument steht (Vitest lädt CSS-Importe nicht, auch nicht mit ?raw)
		const stil = document.createElement('style')
		stil.textContent = readFileSync(resolve(__dirname, 'print.css'), 'utf8')
		document.head.append(stil)
		try {
			const status = await mount()
			act(() => fake.set('synced'))
			for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 10)))
			const root = status.parentElement!
			const karte = root.querySelector<HTMLAnchorElement>('.druck-seite a.board-doc-datei')!
			expect(karte).not.toBeNull()
			expect(karte.querySelector('.board-doc-title')!.textContent).toBe('Kundenliste')
			expect(karte.querySelector('.board-doc-kind')!.textContent).toBe('CSV-Datei · 2 KB')
			expect(getComputedStyle(karte.querySelector('.board-doc-title')!).display).not.toBe('none')
			const knopf = karte.querySelector<HTMLElement>('.board-doc-download')!
			expect(knopf.textContent).toBe('Herunterladen')
			expect(getComputedStyle(knopf).display).toBe('none')
			// wie bei den Kopiertext-Karten: auch deren Knopf fehlt im Ausdruck
			const kopieren = root.querySelector<HTMLElement>(
				'.board-doc:not(.board-doc-datei) .board-doc-copy',
			)!
			expect(getComputedStyle(kopieren).display).toBe('none')
			const geladen = vi.mocked(fetch).mock.calls.map(([u]) => String(u))
			expect(geladen).not.toContain(url)
		} finally {
			stil.remove()
		}
	})
})

describe('PrintPage: Quiz', () => {
	it('druckt nur das Standbild der Folie: keine Quiz-Karte', async () => {
		vi.useRealTimers()
		const manifest = structuredClone(fixtureManifest)
		manifest.frames[0].slide.html = '/board-content/fixture/slides/druck-quiz.html'
		manifest.frames[0].quiz = [
			{
				nr: 1,
				titel: 'Quiz',
				url: '/board-content/fixture/quiz/druck-quiz-1.json',
				hash: '0a1b2c3d4e5f',
				anzahl: 2,
				box: { x: 100, y: 100, w: 1000, h: 600 },
			},
		]
		const slide = FRAGMENT.replace(
			'</h1>',
			'</h1><div data-quiz="1"><p>Die Kursleitung startet das Quiz.</p></div>',
		)
		const abgerufen: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				abgerufen.push(url)
				return url.endsWith('manifest.json')
					? new Response(JSON.stringify(manifest), { status: 200 })
					: new Response(slide, { status: 200 })
			}),
		)
		const status = await mount()
		act(() => fake.set('synced'))
		for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 10)))
		const root = status.parentElement!
		const hosts = [...root.querySelectorAll<HTMLElement>('.board-slide-html')]
		expect(hosts.length).toBeGreaterThan(0)
		expect(hosts[0].shadowRoot!.querySelector('[data-quiz="1"]')?.textContent).toContain(
			'Die Kursleitung startet das Quiz.',
		)
		expect(root.querySelector('[data-board-quiz]')).toBeNull()
		expect(abgerufen.some((u) => u.includes('/quiz/'))).toBe(false)
	})
})

describe('PrintPage: Datei-Karten und Videos', () => {
	it('erscheinen als Karte mit Name und Art, ohne Download-Link, Vorschau und Player', async () => {
		vi.useRealTimers()
		const status = await mount()
		const frame = fixtureManifest.frames[0].id
		const asset = (ext: string) => `/board/assets/k1/${'a'.repeat(64)}.${ext}`
		const shape = (id: string, type: string, props: object) => ({
			id,
			type,
			pageId: fixtureManifest.page.id,
			parentId: frame,
			x: 100,
			y: type === 'file' ? 100 : 1200,
			index: type === 'file' ? 'a1' : 'a2',
			props,
			meta: {},
		})
		act(() => {
			fake.store!.create(
				shape('shape:csv', 'file', {
					w: 960,
					h: 800,
					src: asset('csv'),
					name: 'liste.csv',
					bytes: 2048,
				}),
			)
			fake.store!.create(
				shape('shape:film', 'video', {
					w: 960,
					h: 600,
					src: asset('mp4'),
					name: 'film.mp4',
					bytes: 3 * 1024 * 1024,
				}),
			)
			fake.set('synced')
		})
		for (let i = 0; i < 3; i++) await act(() => new Promise((r) => setTimeout(r, 10)))
		const root = status.parentElement!
		expect(root.querySelector('.board-file')?.textContent).toContain('liste.csv')
		expect(root.querySelector('.board-file-art')?.textContent).toBe('CSV-Datei · 2 KB')
		expect(root.querySelector('.board-videoshape')?.textContent).toContain('film.mp4')
		expect(root.querySelector('[data-testid="datei-herunterladen"]')).toBeNull()
		expect(root.querySelector('.board-file a, .board-videoshape a')).toBeNull()
		expect(root.querySelector('video')).toBeNull()
		expect(root.querySelector('[data-testid="datei-vorschau"]')).toBeNull()
	})
})

describe('PrintPage: freie Fläche', () => {
	const onPage = (shape: AnyShape): AnyShape => ({ ...shape, pageId: fixtureManifest.page.id })
	/** Auf der Folie „Check-in“ (Tag 1), frame-lokal. */
	const aufFolie = onPage(
		note({ id: 'shape:auf-folie', parentId: 'frame:tag01-05-checkin', x: 100, y: 100 }),
	)
	/** 300 über „Check-in“ (Tag 1). */
	const freiTag01 = onPage(note({ id: 'shape:frei-tag01', x: 61000, y: 58500 }))
	/** 400 unter der Ergebniswand (Tag 2). */
	const freiTag02 = onPage(note({ id: 'shape:frei-tag02', x: 61000, y: 78200 }))
	/** Rechts oben neben „Erwartung“ (Tag 1), weit weg von `freiTag01`. */
	const freiWeit = onPage(note({ id: 'shape:frei-weit', x: 70000, y: 58500 }))

	/** Druckansicht der Gruppe nach dem Abgleich (ohne auf das Fertig-Signal zu warten). */
	async function printGroup(gruppe: string) {
		fake.status = 'connecting'
		window.history.pushState({}, '', `/neu/druck/001/${gruppe}`)
		const status = await mount()
		act(() => fake.set('synced'))
		return status.parentElement!
	}
	const sections = (root: Element) => [...root.querySelectorAll<HTMLElement>('.druck-seite')]
	const freeSections = (root: Element) => [
		...root.querySelectorAll<HTMLElement>('.druck-seite[data-druck-frei]'),
	]
	const shapeIds = (root: Element) =>
		[...root.querySelectorAll('[data-shape-id]')].map((el) => el.getAttribute('data-shape-id'))

	it('freie Shape erscheint auf einer Zusatzseite am Ende des PDFs der nächsten Gruppe', async () => {
		fake.shapes = [aufFolie, freiTag01, freiTag02]
		const tag01 = await printGroup('tag01')
		const seiten01 = sections(tag01)
		expect(seiten01).toHaveLength(3)
		const [frei01] = freeSections(tag01)
		expect(seiten01.at(-1)).toBe(frei01)
		expect(frei01.querySelector('[data-shape-id="shape:frei-tag01"]')).not.toBeNull()
		expect(frei01.textContent).toContain('Tag01 · Freie Fläche')
		expect(frei01.textContent).toContain('Folie tag01-05-checkin')
		expect(tag01.querySelector('[data-shape-id="shape:frei-tag02"]')).toBeNull()
		// Shapes auf der Folie bleiben auf der Folienseite
		expect(
			tag01.querySelector(
				'[data-druck-frame="frame:tag01-05-checkin"] [data-shape-id="shape:auf-folie"]',
			),
		).not.toBeNull()
		cleanup()

		const tag02 = await printGroup('tag02')
		const [frei02] = freeSections(tag02)
		expect(sections(tag02)).toHaveLength(2)
		expect(frei02.querySelector('[data-shape-id="shape:frei-tag02"]')).not.toBeNull()
		expect(frei02.textContent).toContain('Tag02 · Freie Fläche')
		expect(tag02.querySelector('[data-shape-id="shape:frei-tag01"]')).toBeNull()
	})

	it('ohne freie Shapes keine Zusatzseite: so viele Seiten wie Folien', async () => {
		fake.shapes = [aufFolie]
		const root = await printGroup('tag01')
		expect(sections(root)).toHaveLength(2)
		expect(freeSections(root)).toHaveLength(0)
		expect(root.querySelectorAll('style')).toHaveLength(1)
	})

	it('weit auseinander liegende freie Shapes kommen auf getrennte Seiten', async () => {
		fake.shapes = [freiWeit, freiTag01]
		const root = await printGroup('tag01')
		const frei = freeSections(root)
		expect(frei).toHaveLength(2)
		expect(frei.map(shapeIds)).toEqual([['shape:frei-tag01'], ['shape:frei-weit']])
		expect(frei[0].textContent).toContain('Freie Fläche 1 von 2')
		expect(frei[1].textContent).toContain('Freie Fläche 2 von 2')
	})

	it('jede Shape erscheint in genau einem PDF und dort genau einmal', async () => {
		// Reihe dicht an dicht, zu breit für eine Seite; dazu eine Shape mit unbekanntem Frame (zählt als frei)
		const reihe = Array.from({ length: 24 }, (_, i) =>
			onPage(note({ id: `shape:reihe-${i}`, x: 60300 + i * 220, y: 58000, index: `a${i}` })),
		)
		const waise = onPage(
			note({ id: 'shape:waise', parentId: 'frame:gibt-es-nicht', x: 64000, y: 62000 }),
		)
		const aufWand = onPage(
			note({ id: 'shape:auf-wand', parentId: 'frame:tag02-23-ergebniswand', x: 500, y: 500 }),
		)
		fake.shapes = [aufFolie, aufWand, freiTag01, freiTag02, freiWeit, waise, ...reihe]
		const printed: (string | null)[] = []
		for (const gruppe of ['tag01', 'tag02']) {
			const root = await printGroup(gruppe)
			printed.push(...shapeIds(root))
			cleanup()
		}
		expect(printed.sort()).toEqual(fake.shapes.map((s) => (s as AnyShape).id).sort())
	})

	it('mit Zusatzseiten meldet die Druckansicht weiter „ready“, der Status zählt alle Seiten', async () => {
		vi.useRealTimers()
		Object.defineProperty(document, 'fonts', {
			configurable: true,
			value: { ready: Promise.resolve(), status: 'loaded' },
		})
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('manifest.json')
					? new Response(JSON.stringify(fixtureManifest), { status: 200 })
					: new Response(FRAGMENT, { status: 200 }),
			),
		)
		try {
			fake.shapes = [aufFolie, freiTag01]
			const root = await printGroup('tag01')
			const status = root.querySelector('[data-testid="druck-status"]')!
			for (let i = 0; i < 40 && status.getAttribute('data-state') === 'loading'; i++) {
				await act(() => new Promise((r) => setTimeout(r, 25)))
			}
			expect(status.getAttribute('data-state')).toBe('ready')
			expect(status.textContent).toBe('3 Seiten')
		} finally {
			Reflect.deleteProperty(document, 'fonts')
		}
	})
})
