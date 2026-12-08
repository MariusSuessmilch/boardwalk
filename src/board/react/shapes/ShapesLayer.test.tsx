// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnyShape } from '../../core'
import { geo, note } from '../../core/test-helpers'
import { SHAPE_DETAIL_BATCH } from '../constants'
import { BoardEditorProvider } from '../editor/context'
import { click, FRAME, setup } from '../editor/test-utils'
import { ShapesLayer } from './ShapesLayer'
import { shapeViews } from './views'

const AREA = { x: -10000, y: -10000, w: 20000, h: 20000 }
const realGeo = shapeViews.geo

afterEach(() => {
	shapeViews.geo = realGeo
	vi.restoreAllMocks()
	cleanup()
})

function renderLayer(
	editor: ReturnType<typeof setup>['editor'],
	frameIds: string[] = [],
	zoom?: number,
) {
	return render(
		<BoardEditorProvider editor={editor}>
			<ShapesLayer frameIds={frameIds} area={AREA} zoom={zoom} />
		</BoardEditorProvider>,
	)
}

const rendered = (container: HTMLElement, id: string) =>
	container.querySelector(`[data-shape-id="${id}"]`)

describe('Fehler einer Shape-Darstellung', () => {
	it('zeigt an ihrer Stelle einen Platzhalter; die Nachbar-Shapes rendern weiter', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const { editor, store } = setup()
		store.create(note({ id: 'shape:a', x: 100, y: 100, index: 'a1' }))
		store.create(geo({ id: 'shape:kaputt', x: 400, y: 100, index: 'a2' }))
		store.create(note({ id: 'shape:b', x: 800, y: 100, index: 'a3' }))
		shapeViews.geo = (() => {
			throw new Error('kaputte Shape-Daten')
		}) as ComponentType as typeof realGeo

		const { container } = renderLayer(editor)
		expect(rendered(container, 'shape:a')?.classList.contains('board-note')).toBe(true)
		expect(rendered(container, 'shape:b')?.classList.contains('board-note')).toBe(true)
		expect(rendered(container, 'shape:kaputt')?.classList.contains('board-shape-error')).toBe(true)

		// Neue Daten der Shape: neuer Versuch
		shapeViews.geo = realGeo
		act(() => store.update('shape:kaputt', { x: 450 }))
		expect(rendered(container, 'shape:kaputt')?.classList.contains('board-geo')).toBe(true)
	})

	it('eine Shape, deren Geometrie wirft, reißt die Ebene nicht mit (ShapesLayer)', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const { editor, store } = setup()
		store.create(note({ id: 'shape:a', x: 100, y: 100, index: 'a1' }))
		store.create(note({ id: 'shape:kaputt', x: 400, y: 100, index: 'a2' }))
		const bounds = editor.getPageBounds.bind(editor)
		vi.spyOn(editor, 'getPageBounds').mockImplementation((s) => {
			if (s.id === 'shape:kaputt') throw new TypeError('kaputte Geometrie')
			return bounds(s)
		})
		const { container } = renderLayer(editor)
		expect(rendered(container, 'shape:a')).not.toBeNull()
	})
})

describe('Laufende Textbearbeitung', () => {
	/** Note per Werkzeug setzen (startet die Bearbeitung) und Text über den TipTap-Editor eintippen. */
	function typeIntoNewNote(editor: ReturnType<typeof setup>['editor'], x: number, y: number) {
		act(() => {
			editor.setTool('note')
			click(editor, x, y)
		})
		act(() => {
			editor.textEditor!.commands.insertContent('Hallo')
		})
		return editor.state.editingId!
	}

	it('bleibt gerendert, wenn sie aus dem sichtbaren Bereich fällt (kein Neu-Einhängen)', () => {
		const { editor, store } = setup()
		store.create(note({ id: 'shape:frame-kind', parentId: FRAME.id, x: 100, y: 100, index: 'a0' }))
		const frei = (area: typeof AREA | null, frameIds: string[]) => (
			<BoardEditorProvider editor={editor}>
				<ShapesLayer frameIds={frameIds} area={area} />
			</BoardEditorProvider>
		)
		const { container, rerender } = render(frei(AREA, [FRAME.id]))
		const id = typeIntoNewNote(editor, 500, 500)
		const tiptap = editor.textEditor

		// Freie Note außerhalb des Bereichs
		rerender(frei({ x: 20000, y: 20000, w: 10, h: 10 }, []))
		expect(rendered(container, id)?.hasAttribute('data-editing')).toBe(true)
		expect(editor.textEditor).toBe(tiptap)

		// Note im Frame, Frame außerhalb des Bildes: nur die bearbeitete Shape bleibt
		act(() => editor.stopEditing())
		act(() => {
			editor.select([])
			editor.setTool('note')
			click(editor, 6000, 1000)
		})
		const inFrame = editor.state.editingId!
		expect(store.get(inFrame)!.parentId).toBe(FRAME.id)
		const tiptap2 = editor.textEditor
		rerender(frei(AREA, []))
		expect(rendered(container, inFrame)?.hasAttribute('data-editing')).toBe(true)
		expect(rendered(container, 'shape:frame-kind')).toBeNull()
		rerender(frei(AREA, [FRAME.id]))
		expect(editor.textEditor).toBe(tiptap2)
		expect(rendered(container, 'shape:frame-kind')).not.toBeNull()
	})

	it('verliert beim Neu-Einhängen (anderer Eltern-Frame) keine ungeschriebenen Zeichen', () => {
		const { editor, store } = setup()
		const { container } = renderLayer(editor, [FRAME.id])
		const id = typeIntoNewNote(editor, 4600, 500)
		const before = editor.textEditor
		expect(JSON.stringify(store.get(id)!.props)).not.toContain('Hallo')

		// Jemand anderes zieht die Note in den Frame: neuer Container → neuer Texteditor
		act(() => {
			store.transact(() => store.update(id, { parentId: FRAME.id, x: 100, y: 100 }), 'remote')
		})
		expect(rendered(container, id)?.hasAttribute('data-editing')).toBe(true)
		expect(editor.textEditor).not.toBe(before)
		expect(editor.textEditor!.getText()).toContain('Hallo')
		act(() => editor.stopEditing())
		expect(JSON.stringify(store.get(id)!.props)).toContain('Hallo')
	})
})

describe('Detailstufen', () => {
	it('winzige Notes als Rechtecke in einem SVG je Ebene, ab der Schwelle als volle Note', () => {
		const { editor, store } = setup()
		// 200 × 200 Einheiten: bei Zoom 0,1 → 20 px (Block), bei 0,2 → 40 px (voll)
		store.create(note({ id: 'shape:frei', x: 100, y: 100, index: 'a1', color: 'blue' }))
		store.create(note({ id: 'shape:kind', parentId: FRAME.id, x: 50, y: 50, index: 'a2' }))
		store.create(geo({ id: 'shape:form', x: 600, y: 100, index: 'a3' }))
		const { container, rerender } = renderLayer(editor, [FRAME.id], 0.1)
		const blocks = container.querySelectorAll('svg.board-note-blocks')
		expect(blocks).toHaveLength(2)
		expect(container.querySelector('.board-note')).toBeNull()
		const rect = container.querySelector('rect[data-shape-id="shape:frei"]')!
		expect(rect.getAttribute('width')).toBe('200')
		expect(rect.getAttribute('fill')).toBeTruthy()
		// Andere Shape-Typen bleiben voll
		expect(rendered(container, 'shape:form')?.classList.contains('board-geo')).toBe(true)

		rerender(
			<BoardEditorProvider editor={editor}>
				<ShapesLayer frameIds={[FRAME.id]} area={AREA} zoom={0.2} />
			</BoardEditorProvider>,
		)
		expect(container.querySelector('svg.board-note-blocks')).toBeNull()
		expect(rendered(container, 'shape:frei')?.classList.contains('board-note')).toBe(true)
		expect(rendered(container, 'shape:kind')?.classList.contains('board-note')).toBe(true)
	})

	it('viele Notes wechseln gestaffelt (je Bild höchstens SHAPE_DETAIL_BATCH), die übrigen folgen', async () => {
		const { editor, store } = setup()
		const n = SHAPE_DETAIL_BATCH * 2 + 10
		store.transact(() => {
			for (let i = 0; i < n; i++) {
				const x = (i % 15) * 210
				const y = Math.floor(i / 15) * 210
				store.create(note({ id: `shape:n${i}`, x, y, index: `a${i}` }))
			}
		})
		const layer = (zoom: number) => (
			<BoardEditorProvider editor={editor}>
				<ShapesLayer frameIds={[]} area={AREA} zoom={zoom} />
			</BoardEditorProvider>
		)
		// Neu und winzig: alle sofort als Rechtecke
		const { container, rerender } = render(layer(0.1))
		const full = () => container.querySelectorAll('.board-note').length
		const rects = () => container.querySelectorAll('rect[data-shape-id]').length
		expect(rects()).toBe(n)
		// Über die Schwelle: erst ein Teil voll, der Rest bleibt Rechteck und folgt in den nächsten Bildern
		rerender(layer(0.2))
		expect(full()).toBe(SHAPE_DETAIL_BATCH)
		expect(rects()).toBe(n - SHAPE_DETAIL_BATCH)
		await waitFor(() => expect(full()).toBe(n))
		expect(rects()).toBe(0)
	})

	it('Hysterese: eine Zoom-Stufe unter der Schwelle bleiben volle Notes voll', () => {
		const { editor, store } = setup()
		store.create(note({ id: 'shape:a', x: 100, y: 100, index: 'a1' }))
		const layer = (zoom: number) => (
			<BoardEditorProvider editor={editor}>
				<ShapesLayer frameIds={[]} area={AREA} zoom={zoom} />
			</BoardEditorProvider>
		)
		// 200 Einheiten: 0,1 → 20 px (Block), 0,14 → 28 px (voll), 0,12 → 24 px (bleibt voll), 0,1 → Block
		const { container, rerender } = render(layer(0.12))
		expect(container.querySelector('.board-note')).toBeNull()
		rerender(layer(0.14))
		expect(rendered(container, 'shape:a')?.classList.contains('board-note')).toBe(true)
		rerender(layer(0.12))
		expect(rendered(container, 'shape:a')?.classList.contains('board-note')).toBe(true)
		rerender(layer(0.1))
		expect(container.querySelector('.board-note')).toBeNull()
	})

	it('ohne Zoom-Angabe (Druckansicht) alle Notes sofort voll', () => {
		const { editor, store } = setup()
		store.transact(() => {
			for (let i = 0; i < SHAPE_DETAIL_BATCH + 20; i++)
				store.create(
					note({
						id: `shape:n${i}`,
						x: (i % 15) * 210,
						y: Math.floor(i / 15) * 210,
						index: `a${i}`,
					}),
				)
		})
		const { container } = renderLayer(editor)
		expect(container.querySelectorAll('.board-note')).toHaveLength(SHAPE_DETAIL_BATCH + 20)
	})

	it('die bearbeitete Note bleibt voll (Texteditor), auch winzig', () => {
		const { editor, store } = setup()
		store.create(note({ id: 'shape:a', x: 100, y: 100, index: 'a1' }))
		store.create(note({ id: 'shape:b', x: 400, y: 100, index: 'a2' }))
		const { container } = renderLayer(editor, [], 0.05)
		act(() => editor.startEditing('shape:a'))
		expect(rendered(container, 'shape:a')?.hasAttribute('data-editing')).toBe(true)
		expect(container.querySelector('rect[data-shape-id="shape:b"]')).not.toBeNull()
	})
})

describe('Auswahl', () => {
	it('die ausgewählte Shape trägt data-selected, die anderen nicht', () => {
		const { editor, store } = setup()
		const bild = (id: string, x: number): AnyShape => ({
			id,
			type: 'image',
			pageId: 'page:automation',
			parentId: null,
			x,
			y: 100,
			index: x > 500 ? 'a2' : 'a1',
			props: { w: 200, h: 100, src: `/board/assets/k1/${'a'.repeat(64)}.png` },
			meta: {},
		})
		store.create(bild('shape:eins', 100))
		store.create(bild('shape:zwei', 600))
		const { container } = renderLayer(editor)
		expect(rendered(container, 'shape:eins')?.hasAttribute('data-selected')).toBe(false)
		act(() => editor.select(['shape:eins']))
		expect(rendered(container, 'shape:eins')?.hasAttribute('data-selected')).toBe(true)
		expect(rendered(container, 'shape:zwei')?.hasAttribute('data-selected')).toBe(false)
	})
})
