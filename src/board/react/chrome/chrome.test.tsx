// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useCallback, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { KursState, type BoardIdentity, type PresenceUser } from '../../sync'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import { BoardHeader } from './BoardHeader'
import { FrameNav } from './FrameNav'
import { ShortcutHelp } from './ShortcutHelp'
import { TopRightPanel } from './TopRightPanel'
import { UndoRedo } from './UndoRedo'
import { ZoomBar, ZOOM_STEP } from './ZoomBar'

afterEach(cleanup)

const trainer: BoardIdentity = { userId: 'u-tr', name: 'Tina Trainer', role: 'trainer' }
const teil: BoardIdentity = { userId: 'u-tn', name: 'Anna Teil', role: 'teilnehmer' }
const people: PresenceUser[] = [{ id: 'u-tr', name: 'Tina Trainer', color: '#87cdcb' }]
const localKurs = () => new KursState(new Y.Doc(), { readOnly: false })
const noop = () => {}

describe('BoardHeader (oben links)', () => {
	const open = (c: HTMLElement) => fireEvent.click(c.querySelector('[data-board-menu]')!)

	it('zeigt Board-Name und Verbindungsstatus, den Raum nur im Tooltip', () => {
		const { container } = render(
			<BoardHeader
				boardName="Primary Modul"
				raum="001"
				status="synced"
				staff={false}
				onShowAll={noop}
				onHelp={noop}
				onSettings={noop}
			/>,
		)
		const title = container.querySelector('.board-header-title')
		expect(title?.textContent).toBe('Primary Modul')
		expect(title?.getAttribute('title')).toBe('Primary Modul · Raum 001')
		expect(container.querySelector('.board-status')?.getAttribute('data-status')).toBe('synced')
	})

	it('„… als PDF speichern“ nur mit `drucken`, öffnet die Druckansicht in einem neuen Tab', () => {
		const oeffne = vi.spyOn(window, 'open').mockReturnValue(null)
		const kopf = (drucken?: { name: string; url: string }) =>
			render(
				<BoardHeader
					boardName="B"
					raum={null}
					status="synced"
					staff
					onShowAll={noop}
					drucken={drucken}
					onHelp={noop}
					onSettings={noop}
				/>,
			).container
		const ohne = kopf()
		open(ohne)
		expect(ohne.querySelector('[data-menu="print"]')).toBeNull()
		const mit = kopf({ name: 'Tour', url: '/neu/druck/vorlage/tour?drucken=1' })
		open(mit)
		const knopf = mit.querySelector('[data-menu="print"]')!
		expect(knopf.textContent).toBe('„Tour“ als PDF speichern')
		fireEvent.click(knopf)
		expect(oeffne).toHaveBeenCalledWith('/neu/druck/vorlage/tour?drucken=1', '_blank', 'noopener')
	})

	it('Staff: „Ideen und Prompts“ öffnet die Bildanleitung in einem neuen Tab, Teilnehmende sehen es nicht', () => {
		const oeffne = vi.spyOn(window, 'open').mockReturnValue(null)
		const kopf = (staff: boolean) =>
			render(
				<BoardHeader
					boardName="B"
					raum={null}
					status="synced"
					staff={staff}
					onShowAll={noop}
					onHelp={noop}
					onSettings={noop}
				/>,
			).container
		const teilnehmer = kopf(false)
		open(teilnehmer)
		expect(teilnehmer.querySelector('[data-menu="guide"]')).toBeNull()
		const trainer = kopf(true)
		open(trainer)
		fireEvent.click(trainer.querySelector('[data-menu="guide"]')!)
		expect(oeffne).toHaveBeenCalledWith('/guide/index.html', '_blank', 'noopener')
	})

	it('Teilnehmer: Menü ohne Staff-Einträge, „Alles zeigen“ ruft den Handler', () => {
		const onShowAll = vi.fn()
		const { container } = render(
			<BoardHeader
				boardName="B"
				raum={null}
				status="synced"
				staff={false}
				onShowAll={onShowAll}
				onHelp={noop}
				onSettings={noop}
				onOpenAdmin={noop}
			/>,
		)
		expect(container.querySelector('[role="menu"]')).toBeNull()
		open(container)
		expect(container.querySelectorAll('[data-kurs-staff]')).toHaveLength(0)
		expect(container.querySelector('[data-menu="admin"]')).toBeNull()
		fireEvent.click(container.querySelector('[data-menu="show-all"]')!)
		expect(onShowAll).toHaveBeenCalledTimes(1)
		// Menü schließt nach dem Klick
		expect(container.querySelector('[role="menu"]')).toBeNull()
	})

	it('Staff: Nutzerverwaltung im Menü', () => {
		const onOpenAdmin = vi.fn()
		const { container } = render(
			<BoardHeader
				boardName="B"
				raum="001"
				status="synced"
				staff
				onShowAll={noop}
				onHelp={noop}
				onSettings={noop}
				onOpenAdmin={onOpenAdmin}
			/>,
		)
		open(container)
		expect(container.querySelectorAll('[data-kurs-staff]')).toHaveLength(1)
		fireEvent.click(container.querySelector('[data-menu="admin"]')!)
		expect(onOpenAdmin).toHaveBeenCalledTimes(1)
	})

	describe('Kurs-Boards, Vorlagen und Marken', () => {
		const boards = [
			{ modul: 'primary', name: 'Primary' },
			{ modul: 'trail', name: 'Trail' },
		]
		const renderArt = (
			staff: boolean,
			art: 'raum' | 'vorlage' | 'kurs-board',
			extra: Partial<React.ComponentProps<typeof BoardHeader>> = {},
		) =>
			render(
				<BoardHeader
					boardName="Trail"
					raum="001"
					status="synced"
					staff={staff}
					onShowAll={noop}
					onHelp={noop}
					onSettings={noop}
					boards={boards}
					modul="trail"
					art={art}
					onSelectVorlage={noop}
					onOpenKursBoards={noop}
					onCopyGruppenlink={async () => {}}
					{...extra}
				/>,
			)

		it('kein Abschnitt „Boards“ mehr: Staff sieht „Kurs-Boards …“ und darunter nur die Vorlagen', () => {
			for (const art of ['raum', 'vorlage', 'kurs-board'] as const) {
				const { container, unmount } = renderArt(true, art)
				open(container)
				expect(container.querySelector('[data-menu="board"]')).toBeNull()
				const gruppen = [...container.querySelectorAll('[role="group"]')]
				expect(
					gruppen.map(
						(g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent,
					),
				).toEqual(['Vorlagen'])
				const reihenfolge = [...container.querySelectorAll('[data-menu]')].map((e) =>
					e.getAttribute('data-menu'),
				)
				expect(reihenfolge.indexOf('kurs-boards')).toBeLessThan(reihenfolge.indexOf('vorlage'))
				unmount()
			}
		})

		it('im eigenen Raum (Adresse ?modul=) hat keine Vorlage das Häkchen', () => {
			const { container } = renderArt(true, 'raum')
			open(container)
			const eintraege = [...container.querySelectorAll('[data-menu="vorlage"]')]
			expect(eintraege.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false'])
		})

		it('Vorlagen: je Modul ein Eintrag, die offene hat das Häkchen, Klick öffnet sie', () => {
			const onSelectVorlage = vi.fn()
			const { container } = renderArt(true, 'vorlage', { onSelectVorlage })
			open(container)
			const eintraege = [...container.querySelectorAll('[data-menu="vorlage"]')]
			expect(eintraege.map((b) => b.textContent)).toEqual(['Primary', 'Trail'])
			expect(eintraege.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true'])
			expect(eintraege[1].querySelector('svg')).not.toBeNull()
			fireEvent.click(eintraege[0])
			expect(onSelectVorlage).toHaveBeenCalledWith('primary')
			open(container)
			fireEvent.click(container.querySelector('[data-vorlage-modul="trail"]')!)
			expect(onSelectVorlage).toHaveBeenCalledTimes(1)
		})

		it('Marke und Hinweis: Vorlage, Kurs-Board, nichts im eigenen Raum', () => {
			const vorlage = renderArt(true, 'vorlage')
			expect(vorlage.container.querySelector('.board-header-marke')?.textContent).toBe('Vorlage')
			open(vorlage.container)
			expect(vorlage.container.querySelector('[data-menu-hinweis]')?.textContent).toBe(
				'Was hier liegt, kommt in jedes neue Kurs-Board.',
			)
			vorlage.unmount()
			const lesend = renderArt(true, 'vorlage', { nurLesen: true })
			open(lesend.container)
			expect(lesend.container.querySelector('[data-menu-hinweis]')?.textContent).toBe(
				'Was hier liegt, kommt in jedes neue Kurs-Board. Nur Trainer bearbeiten die Vorlage.',
			)
			lesend.unmount()
			const kurs = renderArt(true, 'kurs-board')
			expect(kurs.container.querySelector('.board-header-marke')?.textContent).toBe('Kurs-Board')
			kurs.unmount()
			const raum = renderArt(true, 'raum')
			expect(raum.container.querySelector('.board-header-marke')).toBeNull()
		})

		it('Kurs-Board: Der Name ist geteilt, damit beim Kürzen die Gruppe am Ende stehen bleibt', () => {
			const name = '2026-11-19 Trail Mara Gruppe 3'
			const kurs = renderArt(false, 'kurs-board', { boardName: name })
			const titel = kurs.container.querySelector('.board-header-title')!
			expect(titel.querySelector('.board-header-name-anfang')?.textContent).toBe(
				'2026-11-19 Trail Mara ',
			)
			expect(titel.textContent).toBe(name)
			expect(titel.querySelector('.board-header-name-ende')?.textContent).toBe('Gruppe 3')
			expect(titel.getAttribute('title')).toContain(name)
			kurs.unmount()
			// Trainername mit „Gruppe“ darin: geteilt wird an der letzten Stelle
			const doppelt = renderArt(false, 'kurs-board', {
				boardName: '2026-11-19 Trail Team Gruppe Nord Gruppe 2',
			})
			expect(doppelt.container.querySelector('.board-header-name-ende')?.textContent).toBe(
				'Gruppe 2',
			)
			doppelt.unmount()
			// Name von `npm start`: „<Kurs> · <Gruppe>“
			const kurz = renderArt(false, 'kurs-board', { boardName: 'Sourdough at home · Tuesday' })
			expect(kurz.container.querySelector('.board-header-name-ende')?.textContent).toBe('· Tuesday')
			kurz.unmount()
			// eigener Raum und Vorlage: ungeteilt
			const raum = renderArt(true, 'raum', { boardName: 'Trail Gruppe 1' })
			expect(raum.container.querySelector('.board-header-name-ende')).toBeNull()
			expect(raum.container.querySelector('.board-header-title')?.textContent).toBe(
				'Trail Gruppe 1',
			)
		})

		it('Teilnehmende und Gäste sehen weder Marken noch Staff-Einträge', () => {
			for (const art of ['vorlage', 'kurs-board'] as const) {
				const { container, unmount } = renderArt(false, art)
				expect(container.querySelector('.board-header-marke')).toBeNull()
				open(container)
				for (const sel of ['vorlage', 'kurs-boards', 'gruppenlink', 'board']) {
					expect(container.querySelector(`[data-menu="${sel}"]`)).toBeNull()
				}
				expect(container.querySelector('[data-menu-hinweis]')).toBeNull()
				unmount()
			}
		})

		it('„Kurs-Boards …“ nur für Staff mit Handler; Klick schließt das Menü und ruft ihn', () => {
			const onOpenKursBoards = vi.fn()
			const { container } = renderArt(true, 'raum', { onOpenKursBoards })
			open(container)
			const eintrag = container.querySelector('[data-menu="kurs-boards"]')!
			expect(eintrag.textContent).toBe('Kurs-Boards …')
			fireEvent.click(eintrag)
			expect(onOpenKursBoards).toHaveBeenCalledTimes(1)
			expect(container.querySelector('[role="menu"]')).toBeNull()
			expect(document.activeElement).toBe(container.querySelector('[data-board-menu]'))
		})

		it('„Gruppenlink kopieren“ nur im Kurs-Board, mit sichtbarer Rückmeldung', async () => {
			const raum = renderArt(true, 'raum')
			open(raum.container)
			expect(raum.container.querySelector('[data-menu="gruppenlink"]')).toBeNull()
			raum.unmount()

			const onCopyGruppenlink = vi.fn(async () => {})
			const { container } = renderArt(true, 'kurs-board', { onCopyGruppenlink })
			open(container)
			const eintrag = container.querySelector('[data-menu="gruppenlink"]')!
			expect(eintrag.textContent).toBe('Gruppenlink kopieren')
			await act(async () => {
				fireEvent.click(eintrag)
			})
			expect(onCopyGruppenlink).toHaveBeenCalledTimes(1)
			expect(container.querySelector('[data-menu="gruppenlink"]')?.textContent).toBe(
				'Gruppenlink kopiert',
			)
			expect(container.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe(
				'Gruppenlink kopiert',
			)
		})

		it('„Gruppenlink kopieren“ meldet einen Fehler', async () => {
			const { container } = renderArt(true, 'kurs-board', {
				onCopyGruppenlink: async () => {
					throw new Error('x')
				},
			})
			open(container)
			await act(async () => {
				fireEvent.click(container.querySelector('[data-menu="gruppenlink"]')!)
			})
			expect(container.querySelector('[data-menu="gruppenlink"]')?.textContent).toBe(
				'Kopieren nicht möglich',
			)
			expect(container.querySelector('[role="alert"]')?.textContent).toContain('nicht kopiert')
		})
	})
})

describe('TopRightPanel (oben rechts)', () => {
	const renderPanel = (me: BoardIdentity, staff: boolean, praesentieren?: boolean) =>
		render(
			<TopRightPanel
				me={me}
				people={me === teil ? people : [{ id: 'u-tn', name: 'Anna Teil', color: '#db73a6' }]}
				staff={staff}
				following={null}
				onFollow={noop}
				onStopFollow={noop}
				kurs={localKurs()}
				broadcast={null}
				frameId="frame:a"
				hidden={new Set()}
				praesentieren={praesentieren}
			/>,
		)

	it('Teilnehmer: Anwesende, aber weder Ausblenden noch Präsentieren', () => {
		const { container } = renderPanel(teil, false)
		expect(container.querySelector('.kurs-people-count')?.textContent).toBe('2')
		expect(container.querySelectorAll('[data-kurs-staff]')).toHaveLength(0)
		expect(container.querySelector('[data-kurs-hide]')).toBeNull()
		expect(container.querySelector('[data-kurs-follow-all]')).toBeNull()
	})

	it('Staff: Ausblenden und Präsentieren (▶) mit Trennstrich', () => {
		const { container } = renderPanel(trainer, true)
		expect(container.querySelector('[data-kurs-hide]')).not.toBeNull()
		const present = container.querySelector('[data-kurs-follow-all]')!
		expect(present.getAttribute('aria-label')).toBe('Präsentieren')
		expect(container.querySelector('.ui-sep')).not.toBeNull()
	})

	it('Präsentieren aus: Staff sieht den Knopf nicht, Ausblenden bleibt', () => {
		const { container } = renderPanel(trainer, true, false)
		expect(container.querySelector('[data-kurs-follow-all]')).toBeNull()
		expect(container.querySelector('[data-kurs-hide]')).not.toBeNull()
	})

	it('Leitfaden-Knopf nur für Staff mit Handler; zeigt den Zustand, Klick schaltet', () => {
		const leitfaden = (me: BoardIdentity, staff: boolean, open: boolean, onToggle?: () => void) =>
			render(
				<TopRightPanel
					me={me}
					people={people}
					staff={staff}
					following={null}
					onFollow={noop}
					onStopFollow={noop}
					kurs={null}
					broadcast={null}
					frameId="frame:a"
					hidden={new Set()}
					leitfadenOpen={open}
					onToggleLeitfaden={onToggle}
				/>,
			).container
		// Teilnehmer: nie, auch wenn ein Handler käme
		expect(leitfaden(teil, false, false, noop).querySelector('[data-leitfaden]')).toBeNull()
		cleanup()
		// Staff ohne Anmeldung (kein Handler): kein Knopf
		expect(leitfaden(trainer, true, false).querySelector('[data-leitfaden]')).toBeNull()
		cleanup()
		const onToggle = vi.fn()
		const c = leitfaden(trainer, true, true, onToggle)
		const button = c.querySelector('[data-leitfaden]')!
		expect(button.getAttribute('aria-label')).toBe('Leitfaden')
		expect(button.getAttribute('aria-pressed')).toBe('true')
		expect(button.hasAttribute('data-kurs-staff')).toBe(true)
		// Trennstrich auch ohne Kurs-Zustand (Ausblenden/Präsentieren fehlen dann)
		expect(c.querySelector('.ui-sep')).not.toBeNull()
		fireEvent.click(button)
		expect(onToggle).toHaveBeenCalledTimes(1)
	})

	it('Leitfaden-Knopf bei öffentlichem Leitfaden des Kurses auch für Teilnehmer, Gäste und die lokale Vorschau', () => {
		const panel = (me: BoardIdentity | null, oeffentlich: boolean, onToggle?: () => void) =>
			render(
				<TopRightPanel
					me={me}
					people={people}
					staff={false}
					following={null}
					onFollow={noop}
					onStopFollow={noop}
					kurs={null}
					broadcast={null}
					frameId="frame:a"
					hidden={new Set()}
					onToggleLeitfaden={onToggle}
					leitfadenOeffentlich={oeffentlich}
				/>,
			).container
		const onToggle = vi.fn()
		const c = panel(teil, true, onToggle)
		const button = c.querySelector('[data-leitfaden]')!
		expect(button.getAttribute('title')).toBe(
			'Leitfaden zur aktuellen Folie (in diesem Kurs für alle sichtbar)',
		)
		expect(button.hasAttribute('data-kurs-staff')).toBe(false)
		expect(c.querySelector('.ui-sep')).not.toBeNull()
		fireEvent.click(button)
		expect(onToggle).toHaveBeenCalledTimes(1)
		cleanup()
		// lokale Vorschau: keine Identität
		expect(panel(null, true, noop).querySelector('[data-leitfaden]')).not.toBeNull()
		cleanup()
		// ohne öffentlichen Leitfaden bleibt es beim Teilnehmer-Fall von oben: kein Knopf
		expect(panel(teil, false, noop).querySelector('[data-leitfaden]')).toBeNull()
	})
})

describe('ZoomBar (unten rechts)', () => {
	it('zeigt den Zoom, + und − zoomen um die Bildmitte, Einpassen und Hilfe rufen die Handler', () => {
		const { editor } = setup('trainer')
		const controller = editor.camera
		const onFit = vi.fn()
		const onUserCamera = vi.fn()
		const onHelp = vi.fn()
		const animate = vi.spyOn(controller, 'animateTo').mockImplementation((to) => {
			controller.camera = to
			return Promise.resolve()
		})
		const { container } = render(
			<ZoomBar controller={controller} onFit={onFit} onUserCamera={onUserCamera} onHelp={onHelp} />,
		)
		expect(container.querySelector('[data-zoom-level]')?.textContent).toBe('100 %')
		fireEvent.click(container.querySelector('[data-zoom-in]')!)
		expect(onUserCamera).toHaveBeenCalledTimes(1)
		expect(animate).toHaveBeenCalledTimes(1)
		expect(controller.camera.z).toBeCloseTo(ZOOM_STEP, 6)
		// Bildmitte bleibt stehen: Seitenpunkt unter (w/2, h/2) ist derselbe
		expect(controller.camera.x + controller.viewport.w / 2 / controller.camera.z).toBeCloseTo(
			controller.viewport.w / 2,
			6,
		)
		fireEvent.click(container.querySelector('[data-zoom-out]')!)
		expect(controller.camera.z).toBeCloseTo(1, 6)
		fireEvent.click(container.querySelector('[data-zoom-fit]')!)
		expect(onFit).toHaveBeenCalledTimes(1)
		fireEvent.click(container.querySelector('[data-help]')!)
		expect(onHelp).toHaveBeenCalledTimes(1)
	})
})

describe('FrameNav (unten mittig)', () => {
	const frames = [
		{ id: 'f1', titel: 'Check-in', gruppe: 'tag01' },
		{ id: 'f2', titel: 'Agenda', gruppe: 'tag01' },
		{ id: 'f3', titel: 'Versteckt', gruppe: 'tag02' },
		{ id: 'f4', titel: 'Übung', gruppe: 'tag02' },
	]

	it('zeigt Position, Gruppe und Titel; Pfeile rufen onGo', () => {
		const onGo = vi.fn()
		const { container } = render(
			<FrameNav
				frames={frames}
				index={1}
				prevIndex={0}
				nextIndex={3}
				blocked={(i) => i === 2}
				pageName="Primary Modul"
				gruppenNamen={{ tag01: 'Tag 1' }}
				onGo={onGo}
			/>,
		)
		expect(container.querySelector('.board-nav-title')?.textContent).toContain('2 / 4 · Tag 1')
		expect(container.querySelector('.board-nav-title')?.textContent).toContain('Agenda')
		fireEvent.click(container.querySelector('[data-nav-next]')!)
		fireEvent.click(container.querySelector('[data-nav-prev]')!)
		expect(onGo.mock.calls).toEqual([[3], [0]])
	})

	it('wiederholt die Gruppe nicht, wenn der Titel sie schon nennt', () => {
		const { container } = render(
			<FrameNav
				frames={[{ id: 'a', titel: 'Agenda Tag 1', gruppe: 'tag01' }]}
				index={0}
				prevIndex={null}
				nextIndex={null}
				blocked={() => false}
				pageName="Primary Modul"
				gruppenNamen={{ tag01: 'Tag 1' }}
				onGo={() => {}}
			/>,
		)
		expect(container.querySelector('.board-nav-title small')?.textContent).toBe('1 / 1')
		expect(container.querySelector('.board-nav-title span')?.textContent).toBe('Agenda Tag 1')
	})

	it('Übersicht zeigt Anzahl und Board-Namen, Zurück ist aus', () => {
		const { container } = render(
			<FrameNav
				frames={frames}
				index={-1}
				prevIndex={null}
				nextIndex={0}
				blocked={() => false}
				pageName="Primary Modul"
				onGo={noop}
			/>,
		)
		expect(container.querySelector('.board-nav-title')?.textContent).toContain('4 Folien')
		expect(container.querySelector('.board-nav-title')?.textContent).toContain('Primary Modul')
		expect((container.querySelector('[data-nav-prev]') as HTMLButtonElement).disabled).toBe(true)
	})

	it('Folienliste nach Gruppen, ohne gesperrte Folien; Auswahl springt und schließt', () => {
		const onGo = vi.fn()
		const { container } = render(
			<FrameNav
				frames={frames}
				index={0}
				prevIndex={null}
				nextIndex={1}
				blocked={(i) => i === 2}
				pageName="B"
				onGo={onGo}
			/>,
		)
		fireEvent.click(container.querySelector('[data-nav-title]')!)
		const groups = [...container.querySelectorAll('.board-nav-group')].map((g) => g.textContent)
		expect(groups).toEqual(['Tag01', 'Tag02'])
		const options = [...container.querySelectorAll('[role="option"]')].map((o) =>
			o.getAttribute('data-frame-index'),
		)
		expect(options).toEqual(['0', '1', '3'])
		expect(container.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain(
			'Check-in',
		)
		fireEvent.click(container.querySelector('[data-frame-index="3"]')!)
		expect(onGo).toHaveBeenCalledWith(3)
		expect(container.querySelector('[role="listbox"]')).toBeNull()
	})

	it('Anzeigenamen der Gruppen (Manifest gruppenNamen) in Liste und Position', () => {
		const { container } = render(
			<FrameNav
				frames={[
					{ id: 'a', titel: 'Cover', gruppe: 'tour' },
					{ id: 'b', titel: 'Import', gruppe: 'create' },
				]}
				index={1}
				prevIndex={0}
				nextIndex={null}
				blocked={() => false}
				pageName="Boardwalk demo"
				gruppenNamen={{ tour: 'Tour', create: 'Build your own' }}
				onGo={noop}
			/>,
		)
		expect(container.querySelector('.board-nav-title small')?.textContent).toBe(
			'2 / 2 · Build your own',
		)
		fireEvent.click(container.querySelector('[data-nav-title]')!)
		const groups = [...container.querySelectorAll('.board-nav-group')].map((g) => g.textContent)
		expect(groups).toEqual(['Tour', 'Build your own'])
	})
})

describe('UndoRedo', () => {
	it('ist aus ohne Verlauf, an nach einer Änderung; Klick nimmt sie zurück', () => {
		const { editor } = setup('trainer')
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<UndoRedo />
			</BoardEditorProvider>,
		)
		const undo = container.querySelector('[data-undo]') as HTMLButtonElement
		const redo = container.querySelector('[data-redo]') as HTMLButtonElement
		expect(undo.disabled).toBe(true)
		expect(redo.disabled).toBe(true)
		let id = ''
		act(() => {
			id = editor.createNote({ x: 300, y: 300 })!
		})
		expect(editor.getShape(id)).toBeDefined()
		expect(undo.disabled).toBe(false)
		fireEvent.click(undo)
		expect(editor.getShape(id)).toBeUndefined()
		expect(redo.disabled).toBe(false)
	})
})

describe('ShortcutHelp', () => {
	it('listet Werkzeuge mit Taste und schließt mit Escape', () => {
		const onClose = vi.fn()
		const { container } = render(
			<ShortcutHelp
				tools={[
					{ label: 'Auswahl', shortcut: 'v' },
					{ label: 'Laser', shortcut: 'k' },
				]}
				onClose={onClose}
			/>,
		)
		expect(container.textContent).toContain('Auswahl')
		expect(container.querySelector('kbd')?.textContent).toBe('V')
		fireEvent.keyDown(window, { key: 'Escape' })
		expect(onClose).toHaveBeenCalledTimes(1)
	})

	/** Wie in BoardPage: Menü und „?“-Knopf öffnen den Dialog. */
	function HelpHarness() {
		const [open, setOpen] = useState(false)
		const show = useCallback(() => setOpen(true), [])
		const close = useCallback(() => setOpen(false), [])
		return (
			<>
				<BoardHeader
					boardName="B"
					raum={null}
					status="synced"
					staff={false}
					onShowAll={noop}
					onHelp={show}
					onSettings={noop}
				/>
				<button type="button" data-help-button="" onClick={show}>
					?
				</button>
				{open && <ShortcutHelp tools={[{ label: 'Auswahl', shortcut: 'v' }]} onClose={close} />}
			</>
		)
	}

	it('Fokus: beim Öffnen in den Dialog, Tab läuft darin um, beim Schließen zurück an den Auslöser', () => {
		const { container } = render(<HelpHarness />)
		const opener = container.querySelector<HTMLElement>('[data-help-button]')!
		act(() => opener.focus())
		fireEvent.click(opener)
		const dialog = container.querySelector('[role="dialog"]')!
		expect(dialog.contains(document.activeElement)).toBe(true)

		for (const shiftKey of [false, true, false]) {
			fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey })
			expect(dialog.contains(document.activeElement)).toBe(true)
		}
		// Fokus ist herausgefallen (Klick auf Text): Tab holt ihn zurück.
		act(() => (document.activeElement as HTMLElement).blur())
		fireEvent.keyDown(document.body, { key: 'Tab' })
		expect(dialog.contains(document.activeElement)).toBe(true)

		fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
		expect(container.querySelector('[role="dialog"]')).toBeNull()
		expect(document.activeElement).toBe(opener)
	})

	it('Fokus: aus dem Menü geöffnet, geht er beim Schließen an den Menü-Knopf (der Menüpunkt ist weg)', () => {
		const { container } = render(<HelpHarness />)
		const menuButton = container.querySelector<HTMLElement>('[data-board-menu]')!
		fireEvent.click(menuButton)
		const item = container.querySelector<HTMLElement>('[data-menu="help"]')!
		act(() => item.focus())
		fireEvent.click(item)
		expect(container.querySelector('[role="menu"]')).toBeNull()
		expect(container.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true)

		fireEvent.click(container.querySelector('[role="dialog"] button[aria-label="Schließen"]')!)
		expect(document.activeElement).toBe(menuButton)
	})
})
