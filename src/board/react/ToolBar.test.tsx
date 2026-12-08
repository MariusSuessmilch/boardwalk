// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BoardEditorProvider } from './editor/context'
import { setup } from './editor/test-utils'
import { ToolBar } from './ToolBar'
import { SelectionToolbar } from './ui/SelectionToolbar'

afterEach(cleanup)

const renderBar = (editor: ReturnType<typeof setup>['editor']) =>
	render(
		<BoardEditorProvider editor={editor}>
			<ToolBar />
			<SelectionToolbar />
		</BoardEditorProvider>,
	)

const toolIds = (container: HTMLElement) =>
	[
		...container.querySelectorAll('.board-tools > .board-tool > [data-tool], [data-tool-group]'),
	].map((b) => b.getAttribute('data-tool') ?? `group:${b.getAttribute('data-tool-group')}`)

describe('ToolBar (links, senkrecht)', () => {
	it('Reihenfolge wie auf Miro, Formen als Gruppe, Emoji am Ende; Teilnehmer ohne Laser', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		expect(toolIds(container)).toEqual([
			'select',
			'hand',
			'note',
			'text',
			'group:shapes',
			'draw',
			'arrow',
			'eraser',
		])
		expect(container.querySelector('[data-tool="laser"]')).toBeNull()
		const emoji = container.querySelector('[aria-label="Emoji einfügen"]')!
		expect(emoji.closest('.board-tools')).not.toBeNull()
		expect(container.querySelector('[data-tool="select"]')?.getAttribute('title')).toBe(
			'Auswahl (V)',
		)
	})

	it('Staff hat den Laser (K)', () => {
		const { editor } = setup('trainer')
		const { container } = renderBar(editor)
		expect(toolIds(container)).toContain('laser')
		expect(container.querySelector('[data-tool="laser"]')?.getAttribute('title')).toBe('Laser (K)')
	})

	it('Formen-Flyout zeigt Rechteck/Ellipse und die Stiloptionen, solange ein Formen-Werkzeug aktiv ist', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		expect(container.querySelector('[data-tool-options]')).toBeNull()
		fireEvent.click(container.querySelector('[data-tool-group="shapes"]')!)
		expect(editor.state.toolId).toBe('rectangle')
		const flyout = container.querySelector('[data-tool-options="shapes"]')!
		expect(flyout.querySelector('[data-tool="rectangle"]')?.getAttribute('aria-pressed')).toBe(
			'true',
		)
		expect(flyout.querySelectorAll('[data-color]').length).toBeGreaterThan(0)
		expect(flyout.querySelectorAll('[data-fill]')).toHaveLength(3)
		fireEvent.click(flyout.querySelector('[data-tool="ellipse"]')!)
		expect(editor.state.toolId).toBe('ellipse')
		// Gruppenknopf merkt sich die Form (per Taste gewählt ebenso)
		expect(
			container.querySelector('[data-tool-group="shapes"]')?.getAttribute('aria-pressed'),
		).toBe('true')
		act(() => editor.setTool('select'))
		expect(container.querySelector('[data-tool-options]')).toBeNull()
	})

	it('Notiz-Flyout: Notiz und Notizblock zur Wahl, dazu Farbe und Größe; Notiz-Knopf bleibt gedrückt', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		fireEvent.click(container.querySelector('.board-tools > .board-tool > [data-tool="note"]')!)
		expect(editor.state.toolId).toBe('note')
		const flyout = container.querySelector('[data-tool-options="note"]')!
		expect(flyout.querySelector('[data-tool="note"]')?.getAttribute('aria-pressed')).toBe('true')
		expect(flyout.querySelectorAll('[data-color]').length).toBeGreaterThan(0)
		expect(flyout.querySelectorAll('[data-size]')).toHaveLength(4)
		const pad = flyout.querySelector('[data-tool="note-pad"]')!
		expect(pad.getAttribute('title')).toBe('Notizblock')
		fireEvent.click(pad)
		expect(editor.state.toolId).toBe('note-pad')
		expect(
			container
				.querySelector('.board-tools > .board-tool > [data-tool="note"]')
				?.getAttribute('aria-pressed'),
		).toBe('true')
		expect(
			container
				.querySelector('[data-tool-options="note"] [data-tool="note-pad"]')
				?.getAttribute('aria-pressed'),
		).toBe('true')
		act(() => editor.setTool('select'))
		expect(container.querySelector('[data-tool-options]')).toBeNull()
	})

	it('Stift: Farbe und Größe neben dem Knopf; Auswahl eines Stils gilt für neue Shapes', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		act(() => editor.setTool('draw'))
		const flyout = container.querySelector('[data-tool-options="draw"]')!
		expect(flyout).not.toBeNull()
		fireEvent.click(flyout.querySelector('[data-color="red"]')!)
		expect(editor.styles.color).toBe('red')
		fireEvent.click(flyout.querySelector('[data-size="l"]')!)
		expect(editor.styles.size).toBe('l')
	})
})

describe('SelectionToolbar (Kontext-Leiste an der Auswahl)', () => {
	it('erscheint mit Auswahl: Farb-Chip klappt die Palette auf, ein Klick färbt die Note', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		expect(container.querySelector('.board-context-bar')).toBeNull()
		let id = ''
		act(() => {
			id = editor.createNote({ x: 400, y: 400 })!
			editor.stopEditing()
			editor.select([id])
		})
		const bar = container.querySelector('.board-context-bar')!
		expect(bar).not.toBeNull()
		// Werkzeug-Flyout weicht der Auswahl
		expect(container.querySelector('[data-tool-options]')).toBeNull()
		fireEvent.click(bar.querySelector('[data-style="color"]')!)
		fireEvent.click(bar.querySelector('[data-color="light-violet"]')!)
		expect(editor.getShape(id)?.props).toMatchObject({ color: 'light-violet' })
		// Palette schließt nach der Wahl
		expect(bar.querySelector('[data-color]')).toBeNull()
		fireEvent.click(bar.querySelector('[data-action="delete"]')!)
		expect(editor.getShape(id)).toBeUndefined()
	})

	it('Notizblock: Farbe (als Notiz-Farbe), Größe, Duplizieren und Löschen wie bei Notizen', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		let id = ''
		act(() => {
			id = editor.createNotePad({ x: 400, y: 400 })!
		})
		const bar = container.querySelector('.board-context-bar')!
		expect(bar.querySelector('[data-style="color"]')).not.toBeNull()
		expect(bar.querySelector('[data-style="size"]')).not.toBeNull()
		expect(bar.querySelector('[data-style="fill"]')).toBeNull()
		fireEvent.click(bar.querySelector('[data-style="color"]')!)
		const swatch = bar.querySelector<HTMLElement>('[data-color="light-violet"]')!
		expect(swatch.style.background).toBe('rgb(249, 220, 233)')
		fireEvent.click(swatch)
		expect(editor.getShape(id)?.props).toMatchObject({ color: 'light-violet' })
		fireEvent.click(bar.querySelector('[data-action="duplicate"]')!)
		expect(editor.store.getAll().filter((s) => s.type === 'note-pad')).toHaveLength(2)
		fireEvent.click(container.querySelector('[data-action="delete"]')!)
		expect(editor.store.getAll().filter((s) => s.type === 'note-pad')).toHaveLength(1)
	})

	it('Schreibschutz: weder Kontext-Leiste noch Stil-Flyout', () => {
		const { editor } = setup('teilnehmer')
		let id = ''
		act(() => {
			id = editor.createNote({ x: 400, y: 400 })!
			editor.stopEditing()
			editor.select([id])
			editor.setReadOnly(true)
		})
		const { container } = renderBar(editor)
		expect(container.querySelector('.board-context-bar')).toBeNull()
		expect(container.querySelector('[data-tool-options]')).toBeNull()
		expect((container.querySelector('[data-tool="note"]') as HTMLButtonElement).disabled).toBe(true)
	})
})

describe('Farbpalette', () => {
	const swatches = (root: Element) =>
		[...root.querySelectorAll<HTMLElement>('[data-color]')].map((b) => [
			b.dataset.color,
			b.getAttribute('aria-label'),
		])

	it('8 Farben mit deutschen Namen; Namen je Kontext (Notiz gelb, Stift schwarz)', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		act(() => editor.setTool('note'))
		const note = container.querySelector('[data-tool-options="note"]')!
		expect(swatches(note)).toEqual([
			['black', 'Gelb'],
			['light-red', 'Koralle'],
			['light-violet', 'Hellrosa'],
			['red', 'Rosa'],
			['grey', 'Grau'],
			['light-green', 'Grün'],
			['light-blue', 'Helltürkis'],
			['green', 'Türkis'],
		])
		act(() => editor.setTool('draw'))
		const draw = container.querySelector('[data-tool-options="draw"]')!
		expect(swatches(draw).map(([, label]) => label)).toEqual([
			'Schwarz',
			'Rot',
			'Rosa',
			'Beere',
			'Grau',
			'Grün',
			'Helltürkis',
			'Dunkeltürkis',
		])
		expect(draw.querySelector('[data-color="black"]')?.getAttribute('title')).toBe('Schwarz')
	})

	it('Shape in einer ausgeblendeten Farbe: Chip zeigt sie mit Namen, kein Feld gedrückt, Wechsel geht', () => {
		const { editor } = setup('teilnehmer')
		const { container } = renderBar(editor)
		let id = ''
		act(() => {
			id = editor.createNote({ x: 400, y: 400 })!
			editor.stopEditing()
			editor.select([id])
			editor.setStyle('color', 'violet')
		})
		expect(editor.getShape(id)?.props).toMatchObject({ color: 'violet' })
		const bar = container.querySelector('.board-context-bar')!
		const chip = bar.querySelector<HTMLElement>('[data-style="color"]')!
		expect(chip.getAttribute('aria-label')).toBe('Farbe: Pink')
		expect(chip.querySelector<HTMLElement>('.board-swatch')!.style.background).toBe(
			'rgb(245, 208, 226)',
		)
		fireEvent.click(chip)
		expect(bar.querySelectorAll('[data-color]')).toHaveLength(8)
		expect(bar.querySelectorAll('[data-color][aria-pressed="true"]')).toHaveLength(0)
		fireEvent.click(bar.querySelector('[data-color="green"]')!)
		expect(editor.getShape(id)?.props).toMatchObject({ color: 'green' })
	})
})
