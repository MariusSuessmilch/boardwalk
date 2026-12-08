// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_TEXT_WIDTH_EM, FONT_SIZES } from '../../core'
import type { AnyShape, RichText, ShapeOf } from '../../core'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import { usePdfPage } from '../media/pdf'
import { emptyDoc, textDoc } from '../richtext/doc'
import { DruckModus } from './druck-modus'
import { EmbedShape } from './EmbedShape'
import { ImageShape } from './ImageShape'
import { PdfViewerShape } from './PdfViewerShape'
import { TextShape } from './TextShape'

vi.mock('../media/pdf', () => ({ usePdfPage: vi.fn(() => ({})) }))

const ASSET = `/board/assets/k1/${'b'.repeat(64)}`
const BAD = [
	'/board/assets/../../auth/invite?token=angreifer',
	'https://tracker.example/x.png',
	'javascript:alert(1)',
	'data:image/png;base64,iVBORw0KGgo=',
]

function media<T extends 'image' | 'pdf-viewer'>(type: T, src: string): ShapeOf<T> {
	return {
		id: 'shape:m',
		type,
		pageId: 'page:automation',
		parentId: null,
		x: 0,
		y: 0,
		index: 'a1',
		props: type === 'image' ? { w: 100, h: 100, src } : { w: 100, h: 100, src, page: 1 },
		meta: {},
	} as AnyShape as ShapeOf<T>
}

function renderShape(node: React.ReactNode, editor = setup().editor) {
	return render(<BoardEditorProvider editor={editor}>{node}</BoardEditorProvider>)
}

afterEach(cleanup)
beforeEach(() => vi.mocked(usePdfPage).mockClear())

describe('Bild-Shape: nur geprüfte Quellen', () => {
	it('lädt eigene Assets', () => {
		const { container } = renderShape(
			<ImageShape shape={media('image', `${ASSET}.png`)} editing={false} />,
		)
		expect(container.querySelector('img')?.getAttribute('src')).toBe(`${ASSET}.png`)
	})

	it('zeigt bei ungültiger Quelle einen Platzhalter statt eines Requests', () => {
		for (const src of BAD) {
			const { container, unmount } = renderShape(
				<ImageShape shape={media('image', src)} editing={false} />,
			)
			expect(container.querySelector('img'), src).toBeNull()
			expect(container.textContent).toContain('Bild nicht ladbar')
			unmount()
		}
	})
})

describe('PDF-Viewer: nur geprüfte Quellen', () => {
	it('lädt eigene Assets und bietet sie zum Herunterladen an', () => {
		const { container } = renderShape(
			<PdfViewerShape shape={media('pdf-viewer', `${ASSET}.pdf`)} editing={false} />,
		)
		expect(vi.mocked(usePdfPage).mock.calls[0][0]).toBe(`${ASSET}.pdf`)
		const link = container.querySelector('a')!
		expect(link.getAttribute('href')).toBe(`${ASSET}.pdf?download=Dokument.pdf`)
		expect(link.hasAttribute('target')).toBe(false)
		expect(link.getAttribute('data-testid')).toBe('datei-herunterladen')
	})

	it('zeigt den Namen links und lädt unter diesem Namen', () => {
		const shape = media('pdf-viewer', `${ASSET}.pdf`)
		const named = { ...shape, props: { ...shape.props, name: 'Skript März.pdf' } } as typeof shape
		const { container } = renderShape(<PdfViewerShape shape={named} editing={false} />)
		expect(container.querySelector('.board-pdf-title')?.textContent).toBe('Skript März.pdf')
		const link = container.querySelector('a')!
		expect(link.getAttribute('href')).toBe(
			`${ASSET}.pdf?download=${encodeURIComponent('Skript März.pdf')}`,
		)
		expect(link.getAttribute('download')).toBe('Skript März.pdf')
	})

	it('lädt ungültige Quellen nicht und zeigt keinen Download-Link', () => {
		for (const src of BAD) {
			vi.mocked(usePdfPage).mockClear()
			const { container, unmount } = renderShape(
				<PdfViewerShape shape={media('pdf-viewer', src)} editing={false} />,
			)
			expect(vi.mocked(usePdfPage).mock.calls[0][0], src).toBe('')
			expect(container.querySelector('a'), src).toBeNull()
			expect(container.textContent).toContain('PDF nicht ladbar')
			unmount()
		}
	})
})

describe('Bild-Shape: Download-Knopf', () => {
	it('ohne Namen heißt der Download Bild.png, mit Namen so', () => {
		const { container } = renderShape(
			<ImageShape shape={media('image', `${ASSET}.png`)} editing={false} />,
		)
		const link = container.querySelector('a[data-testid="datei-herunterladen"]')!
		expect(link.getAttribute('href')).toBe(`${ASSET}.png?download=Bild.png`)
		expect(link.getAttribute('title')).toBe('Herunterladen')

		const shape = media('image', `${ASSET}.png`)
		const named = { ...shape, props: { ...shape.props, name: 'Foto Küche.png' } } as typeof shape
		const second = renderShape(<ImageShape shape={named} editing={false} />)
		expect(
			second.container.querySelector('a[data-testid="datei-herunterladen"]')?.getAttribute('href'),
		).toBe(`${ASSET}.png?download=${encodeURIComponent('Foto Küche.png')}`)
	})

	it('ungültige Quelle: kein Link; ausgewählt trägt data-selected', () => {
		for (const src of BAD) {
			const { container, unmount } = renderShape(
				<ImageShape shape={media('image', src)} editing={false} />,
			)
			expect(container.querySelector('a'), src).toBeNull()
			unmount()
		}
		const { container } = renderShape(
			<ImageShape shape={media('image', `${ASSET}.png`)} editing={false} selected />,
		)
		expect(container.querySelector('[data-shape-id]')?.hasAttribute('data-selected')).toBe(true)
	})

	it('Druckmodus: kein Link', () => {
		const { editor } = setup()
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<DruckModus.Provider value>
					<ImageShape shape={media('image', `${ASSET}.png`)} editing={false} />
				</DruckModus.Provider>
			</BoardEditorProvider>,
		)
		expect(container.querySelector('a')).toBeNull()
	})
})

describe('Bild-Shape: Vorschau bei kleiner Darstellung', () => {
	const PREVIEW = `/board/assets/k1/${'c'.repeat(64)}.webp`
	const withPreview = (previewSrc: string) =>
		({
			...media('image', `${ASSET}.png`),
			props: { w: 100, h: 100, src: `${ASSET}.png`, previewSrc },
		}) as ShapeOf<'image'>
	const srcs = (container: HTMLElement) =>
		[...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))

	it('klein nur die Vorschau; groß das Bild, die Vorschau darunter, bis es geladen ist', () => {
		const shape = withPreview(PREVIEW)
		const { container, rerender } = renderShape(<ImageShape shape={shape} editing={false} small />)
		expect(srcs(container)).toEqual([PREVIEW])

		const { editor } = setup()
		const big = (small: boolean) => (
			<BoardEditorProvider editor={editor}>
				<ImageShape shape={shape} editing={false} small={small} />
			</BoardEditorProvider>
		)
		rerender(big(false))
		expect(srcs(container)).toEqual([PREVIEW, `${ASSET}.png`])
		fireEvent.load(container.querySelector('img.board-image-full')!)
		expect(srcs(container)).toEqual([`${ASSET}.png`])
		rerender(big(true))
		expect(srcs(container)).toEqual([PREVIEW])
	})

	it('ungültige Vorschau wird nie geladen (dann immer das Bild)', () => {
		for (const bad of BAD) {
			const { container, unmount } = renderShape(
				<ImageShape shape={withPreview(bad)} editing={false} small />,
			)
			expect(srcs(container), bad).toEqual([`${ASSET}.png`])
			unmount()
		}
	})
})

describe('Embed: iframe nur groß genug im Bild', () => {
	const embed = (x: number): ShapeOf<'embed'> =>
		({
			id: 'shape:e',
			type: 'embed',
			pageId: 'page:automation',
			parentId: null,
			x,
			y: 0,
			index: 'a1',
			props: { w: 800, h: 500, url: 'https://www.youtube.com/embed/dQw4w9WgXcQ' },
			meta: {},
		}) as ShapeOf<'embed'>

	it('lädt im Bild ab EMBED_LIVE_PX, entlädt beim Verlassen und beim Herauszoomen', async () => {
		const { editor } = setup()
		const move = (camera: { x: number; y: number; z: number }) =>
			act(async () => {
				editor.camera.set(camera)
				await new Promise<void>((r) => requestAnimationFrame(() => r()))
			})
		const { container } = renderShape(<EmbedShape shape={embed(100)} editing={false} />, editor)
		expect(container.querySelector('iframe')).not.toBeNull()

		await move({ x: 50000, y: 0, z: 1 })
		expect(container.querySelector('iframe')).toBeNull()
		expect(container.querySelector('.board-embed-placeholder')?.textContent).toContain('YouTube')

		// 800 Einheiten bei Zoom 0,2 = 160 px < EMBED_LIVE_PX
		await move({ x: 0, y: 0, z: 0.2 })
		expect(container.querySelector('iframe')).toBeNull()

		await move({ x: 0, y: 0, z: 1 })
		expect(container.querySelector('iframe')?.getAttribute('src')).toBe(
			'https://www.youtube.com/embed/dQw4w9WgXcQ',
		)
	})
})

describe('Text-Shape: leerer Text zeigt einen Platzhalter', () => {
	const text = (richText: RichText): ShapeOf<'text'> =>
		({
			id: 'shape:t',
			type: 'text',
			pageId: 'page:automation',
			parentId: null,
			x: 0,
			y: 0,
			index: 'a1',
			props: { w: 0, color: 'black', size: 'm', richText, autoSize: true },
			meta: {},
		}) as ShapeOf<'text'>

	it('leer: grauer Platzhalter in der Breite der Geometrie, nicht als Inhalt', () => {
		const { container } = renderShape(<TextShape shape={text(emptyDoc())} editing={false} />)
		const el = container.querySelector<HTMLElement>('[data-shape-id="shape:t"]')!
		expect(el.hasAttribute('data-empty')).toBe(true)
		expect(el.style.minWidth).toBe(`${FONT_SIZES.m * EMPTY_TEXT_WIDTH_EM}px`)
		const placeholder = el.querySelector('.board-text-placeholder')!
		expect(placeholder.textContent).toBe('Text')
		expect(placeholder.getAttribute('aria-hidden')).toBe('true')
		expect(el.querySelector('.board-rich-text')).toBeNull()
	})

	it('mit Inhalt und beim Bearbeiten kein Platzhalter', () => {
		const filled = renderShape(<TextShape shape={text(textDoc('Hallo'))} editing={false} />)
		expect(filled.container.querySelector('.board-text-placeholder')).toBeNull()
		expect(filled.container.querySelector('[data-empty]')).toBeNull()
		expect(filled.container.querySelector('.board-rich-text')?.textContent).toBe('Hallo')
		filled.unmount()

		const { editor } = setup()
		editor.store.create(text(emptyDoc()))
		editor.startEditing('shape:t')
		const editing = renderShape(<TextShape shape={text(emptyDoc())} editing />, editor)
		expect(editing.container.querySelector('.board-text-placeholder')).toBeNull()
		expect(editing.container.querySelector('[data-empty]')).toBeNull()
	})
})
