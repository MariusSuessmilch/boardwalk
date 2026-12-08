// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnyShape, ShapeOf } from '../../core'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import { leereVorschauCache } from '../media/preview'
import { DruckModus } from './druck-modus'
import { FileShape } from './FileShape'
import { VideoShape } from './VideoShape'

const ASSET = `/board/assets/k1/${'b'.repeat(64)}`
const BAD = [
	'/board/assets/../../auth/invite?token=angreifer',
	'https://tracker.example/x.csv',
	'javascript:alert(1)',
	`${ASSET}.png`,
]

function datei<T extends 'file' | 'video'>(
	type: T,
	src: string,
	name: string,
	bytes = 1234 * 1024,
): ShapeOf<T> {
	return {
		id: `shape:${type}`,
		type,
		pageId: 'page:automation',
		parentId: null,
		x: 0,
		y: 0,
		index: 'a1',
		props: { w: 960, h: type === 'file' ? 800 : 600, src, name, bytes },
		meta: {},
	} as AnyShape as ShapeOf<T>
}

function renderShape(node: React.ReactNode, druck = false) {
	const { editor } = setup()
	return render(
		<BoardEditorProvider editor={editor}>
			<DruckModus.Provider value={druck}>{node}</DruckModus.Provider>
		</BoardEditorProvider>,
	)
}

const fetchMock = vi.fn()

function antwort(text: string) {
	return () => Promise.resolve(new Response(text, { status: 206 }))
}

beforeEach(() => {
	fetchMock.mockReset()
	fetchMock.mockImplementation(antwort(''))
	vi.stubGlobal('fetch', fetchMock)
	leereVorschauCache()
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

describe('Datei-Karte: Höhe', () => {
	it('die Karte folgt der Höhe der Shape: halb so hohe Shape, halb so hohe Karte im Grundmaß', () => {
		const shape = datei('file', `${ASSET}.py`, 'a.py')
		shape.props.h = 440
		const { container } = renderShape(<FileShape shape={shape} editing={false} />)
		const card = container.querySelector<HTMLElement>('.board-file-card')!
		expect(card.style.height).toBe('440px')
	})
})

describe('Datei-Karte: Office', () => {
	it('zeigt Kürzel, Name, Art und Größe, Hinweis und Link mit ?download, ohne Request', () => {
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.xlsx`, 'Budget März.xlsx')} editing={false} />,
		)
		expect(container.querySelector('.board-file-kuerzel')?.textContent).toBe('XLSX')
		expect(container.querySelector('.board-file-name')?.textContent).toBe('Budget März.xlsx')
		expect(container.querySelector('.board-file-art')?.textContent).toBe('Excel-Datei · 1,2 MB')
		expect(container.textContent).toContain('als PDF ablegen')
		const link = container.querySelector<HTMLAnchorElement>('a[data-testid="datei-herunterladen"]')!
		expect(link.getAttribute('href')).toBe(
			`${ASSET}.xlsx?download=${encodeURIComponent('Budget März.xlsx')}`,
		)
		expect(link.getAttribute('download')).toBe('Budget März.xlsx')
		expect(link.textContent).toContain('Herunterladen')
		expect(container.querySelector('[data-testid="datei-vorschau"]')).toBeNull()
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('der hintere Teil des Namens trägt die Endung samt vier Zeichen davor', () => {
		const name = `${'Sehr langer Dateiname '.repeat(5)}Bericht.docx`
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.docx`, name)} editing={false} />,
		)
		expect(container.querySelector('.board-file-name-hinten')?.textContent).toBe('icht.docx')
		expect(container.querySelector('.board-file-name-vorn')?.textContent?.length).toBeGreaterThan(
			50,
		)
	})
})

describe('Datei-Karte: Text und Code', () => {
	it('holt den Anfang mit Range und zeigt HTML wörtlich als Text', async () => {
		fetchMock.mockImplementation(antwort('<b>fett</b>\n<script>window.__boese = 1</script>\n'))
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.html`, 'seite.html')} editing={false} />,
		)
		await waitFor(() => expect(container.querySelector('.board-file-code')).not.toBeNull())
		const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
		expect(fetchMock.mock.calls[0][0]).toBe(`${ASSET}.html`)
		expect(init.headers).toEqual({ Range: 'bytes=0-65535' })
		expect(container.querySelector('b')).toBeNull()
		expect(container.querySelector('script')).toBeNull()
		expect(container.querySelector('.board-file-code')?.textContent).toContain('<b>fett</b>')
		expect((window as unknown as { __boese?: number }).__boese).toBeUndefined()
	})

	it('zeigt zuerst „Vorschau wird geladen“', () => {
		fetchMock.mockImplementation(() => new Promise(() => {}))
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.py`, 'x.py')} editing={false} />,
		)
		expect(container.querySelector('[data-testid="datei-vorschau"]')?.textContent).toContain(
			'Vorschau wird geladen',
		)
	})

	it('CSV mit ; wird zur Tabelle mit höchstens 8 Zeilen, erste Zeile fett', async () => {
		const zeilen = Array.from({ length: 20 }, (_, i) => (i === 0 ? 'Name;Ort' : `Anna ${i};Köln`))
		fetchMock.mockImplementation(antwort(zeilen.join('\n') + '\n'))
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.csv`, 'liste.csv')} editing={false} />,
		)
		await waitFor(() => expect(container.querySelector('table')).not.toBeNull())
		const rows = container.querySelectorAll('tr')
		expect(rows).toHaveLength(8)
		expect(rows[0].hasAttribute('data-kopf')).toBe(true)
		expect(rows[0].querySelectorAll('td')).toHaveLength(2)
		expect(rows[1].textContent).toBe('Anna 1Köln')
		expect(container.querySelector('.board-file-kuerzel')?.textContent).toBe('CSV')
	})

	it('Fehler beim Holen: „Keine Vorschau“', async () => {
		fetchMock.mockImplementation(() => Promise.resolve(new Response('', { status: 404 })))
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.txt`, 'x.txt')} editing={false} />,
		)
		await waitFor(() => expect(container.textContent).toContain('Keine Vorschau'))
	})

	it('klein: nur Kürzel und Name, kein Request, kein Link', () => {
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.csv`, 'liste.csv')} editing={false} small />,
		)
		expect(fetchMock).not.toHaveBeenCalled()
		expect(container.querySelector('a')).toBeNull()
		expect(container.querySelector('.board-file-kuerzel')?.textContent).toBe('CSV')
		expect(container.querySelector('.board-file-name')?.textContent).toBe('liste.csv')
	})
})

describe('Datei-Karte: ungültige Quelle', () => {
	it('kein Request, kein Link, „Datei nicht ladbar“', () => {
		for (const src of BAD) {
			const { container, unmount } = renderShape(
				<FileShape shape={datei('file', src, 'x.csv')} editing={false} />,
			)
			expect(container.querySelector('a'), src).toBeNull()
			expect(container.textContent).toContain('Datei nicht ladbar')
			unmount()
		}
		expect(fetchMock).not.toHaveBeenCalled()
	})
})

describe('Datei-Karte: Druckansicht', () => {
	it('Name und Art sichtbar, kein Link, keine Vorschau, kein Request', () => {
		const { container } = renderShape(
			<FileShape shape={datei('file', `${ASSET}.csv`, 'liste.csv')} editing={false} />,
			true,
		)
		expect(container.querySelector('a')).toBeNull()
		expect(container.querySelector('[data-testid="datei-vorschau"]')).toBeNull()
		expect(container.querySelector('.board-file-name')?.textContent).toBe('liste.csv')
		expect(container.querySelector('.board-file-art')?.textContent).toBe('CSV-Datei · 1,2 MB')
		expect(fetchMock).not.toHaveBeenCalled()
	})
})

describe('Video', () => {
	const video = () => datei('video', `${ASSET}.mp4`, 'Erklärung.mp4', 30 * 1024 * 1024)

	it('vor dem Klick kein video-Element, danach eines mit src; Aushängen leert src', () => {
		const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
		vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
		const { container, unmount } = renderShape(<VideoShape shape={video()} editing={false} />)
		expect(container.querySelector('video')).toBeNull()
		fireEvent.click(container.querySelector('[data-testid="video-start"]')!)
		const el = container.querySelector('video')!
		expect(el.getAttribute('src')).toBe(`${ASSET}.mp4`)
		expect(el.getAttribute('preload')).toBe('none')
		expect(play).toHaveBeenCalled()
		unmount()
		expect(el.hasAttribute('src')).toBe(false)
		vi.restoreAllMocks()
	})

	it('klein hängt den Player aus', () => {
		vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
		vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
		const { editor } = setup()
		const tree = (small: boolean) => (
			<BoardEditorProvider editor={editor}>
				<VideoShape shape={video()} editing={false} small={small} />
			</BoardEditorProvider>
		)
		const { container, rerender } = render(tree(false))
		fireEvent.click(container.querySelector('[data-testid="video-start"]')!)
		expect(container.querySelector('video')).not.toBeNull()
		act(() => rerender(tree(true)))
		expect(container.querySelector('video')).toBeNull()
		vi.restoreAllMocks()
	})

	it('Leiste mit Name, Art und Größe und dem Download-Link', () => {
		const { container } = renderShape(<VideoShape shape={video()} editing={false} />)
		const bar = container.querySelector('.board-videoshape-bar')!
		expect(bar.textContent).toContain('Erklärung.mp4')
		expect(bar.textContent).toContain('MP4-Video · 30,0 MB')
		const link = bar.querySelector('a[data-testid="datei-herunterladen"]')!
		expect(link.getAttribute('href')).toBe(
			`${ASSET}.mp4?download=${encodeURIComponent('Erklärung.mp4')}`,
		)
	})

	it('ungültige Quelle: kein Start, kein Link', () => {
		const { container } = renderShape(
			<VideoShape shape={datei('video', BAD[1], 'x.mp4')} editing={false} />,
		)
		expect(container.querySelector('a')).toBeNull()
		expect(container.querySelector('[data-testid="video-start"]')).toBeNull()
	})

	it('Druckansicht: Karte mit Name und Art, kein Player, kein Link', () => {
		const { container } = renderShape(<VideoShape shape={video()} editing={false} />, true)
		expect(container.querySelector('video')).toBeNull()
		expect(container.querySelector('a')).toBeNull()
		expect(container.querySelector('button')).toBeNull()
		expect(container.querySelector('.board-file-name')?.textContent).toBe('Erklärung.mp4')
		expect(container.querySelector('.board-file-art')?.textContent).toBe('MP4-Video · 30,0 MB')
	})
})
