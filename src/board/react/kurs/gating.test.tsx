// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { KursState, type BoardIdentity, type PresenceUser } from '../../sync'
import { fixtureManifest } from '../__fixtures__/manifest'
import { layoutFrames } from '../layout'
import { isStaffRole } from './gating'
import { HiddenCovers } from './HiddenCovers'
import { PeoplePanel } from './PeoplePanel'
import { FollowAllToggle, HideToggle } from './StaffToggles'
import { TimerControl } from './TimerControl'

afterEach(cleanup)

const localKurs = () => new KursState(new Y.Doc(), { readOnly: false })
const trainer: BoardIdentity = { userId: 'u-tr', name: 'Tina Trainer', role: 'trainer' }
const teil: BoardIdentity = { userId: 'u-tn', name: 'Anna Teil', role: 'teilnehmer' }
const people: PresenceUser[] = [{ id: 'u-tr', name: 'Tina Trainer', color: '#87cdcb' }]

describe('Rollen', () => {
	it('Staff sind Trainer und Freelancer', () => {
		expect(isStaffRole('trainer')).toBe(true)
		expect(isStaffRole('freelancer')).toBe(true)
		expect(isStaffRole('teilnehmer')).toBe(false)
		expect(isStaffRole(undefined)).toBe(false)
	})
})

describe('TimerControl', () => {
	it('Teilnehmer sehen nur die Anzeige, keine Steuerung', () => {
		const { container } = render(<TimerControl kurs={localKurs()} staff={false} synced />)
		expect(container.querySelectorAll('[data-kurs-staff]')).toHaveLength(0)
		expect(container.querySelectorAll('button')).toHaveLength(0)
		expect(container.querySelector('.kurs-timer-time')?.textContent).toBe('05:00')
	})

	it('Staff startet, die Anzeige läuft; Ablauf löst den Alarm genau einmal aus', async () => {
		const kurs = localKurs()
		const { container } = render(<TimerControl kurs={kurs} staff synced local />)
		expect(container.querySelectorAll('[data-kurs-staff]').length).toBeGreaterThan(0)
		act(() => kurs.setTimer(1200))
		fireEvent.click(container.querySelector('[data-kurs-timer]')!)
		fireEvent.click(container.querySelector('[data-kurs-timer-toggle]')!)
		expect(kurs.getTimer().running).toBe(true)
		const timer = container.querySelector('.kurs-timer')!
		expect(timer.hasAttribute('data-running')).toBe(true)
		// Starten schließt das Timer-Fenster, die Restzeit steht im Panel
		expect(container.querySelector('.kurs-timer-pop')).toBeNull()
		expect(container.querySelector('.kurs-timer-time')?.textContent).toMatch(/^00:0[12]$/)
		// Ohne Server (lokale Vorschau) schreibt das Fenster den Ablauf (Sekundentakt bzw. zur Endzeit)
		await act(() => new Promise((r) => setTimeout(r, 1400)))
		expect(kurs.getTimer().running).toBe(false)
		expect(kurs.getTimer().alarmAt).toBeGreaterThan(0)
		expect(timer.getAttribute('data-alarms')).toBe('1')
		expect(timer.hasAttribute('data-flashing')).toBe(true)
	})

	it('mit Server schreibt kein Gerät den Ablauf, auch nicht das von Staff', async () => {
		const kurs = localKurs()
		kurs.setTimer(1000, { start: true, now: Date.now() - 5000 })
		render(<TimerControl kurs={kurs} staff synced />)
		await act(() => new Promise((r) => setTimeout(r, 100)))
		expect(kurs.getTimer().running).toBe(true)
	})

	it('kein Alarm für einen beim Betreten schon gesetzten alarmAt', () => {
		const kurs = localKurs()
		kurs.setTimer(1000, { start: true, now: 0 })
		kurs.expireTimerIfDue(2000)
		const { container } = render(<TimerControl kurs={kurs} staff={false} synced />)
		expect(container.querySelector('.kurs-timer')!.getAttribute('data-alarms')).toBe('0')
	})

	it('Alarm erst nach dem Abgleich scharf: Änderung davor zählt nicht, danach schon', () => {
		const kurs = localKurs()
		const { container, rerender } = render(
			<TimerControl kurs={kurs} staff={false} synced={false} />,
		)
		const alarms = () => container.querySelector('.kurs-timer')!.getAttribute('data-alarms')
		act(() => {
			kurs.setTimer(1000, { start: true, now: 0 })
			kurs.expireTimerIfDue(2000)
		})
		rerender(<TimerControl kurs={kurs} staff={false} synced />)
		expect(alarms()).toBe('0')
		const now = Date.now()
		act(() => {
			kurs.setTimer(1000, { start: true, now: now - 2000 })
			kurs.expireTimerIfDue(now)
		})
		expect(alarms()).toBe('1')
	})

	it('kein Alarm für einen Ablauf, der erst lange nach der Endzeit geschrieben wird', () => {
		// Timer lief ab, während kein Staff online war; die Trainerin öffnet das Board 2 h später.
		const kurs = localKurs()
		const now = Date.now()
		kurs.setTimer(5 * 60_000, { start: true, now: now - 2 * 3600_000 - 5 * 60_000 })
		const { container } = render(<TimerControl kurs={kurs} staff={false} synced />)
		const timer = container.querySelector('.kurs-timer')!
		act(() => {
			kurs.expireTimerIfDue(now)
		})
		expect(kurs.getTimer().alarmAt).toBe(now - 2 * 3600_000)
		expect(timer.getAttribute('data-alarms')).toBe('0')
		expect(timer.hasAttribute('data-flashing')).toBe(false)

		// Ein frischer Ablauf danach klingelt wieder.
		act(() => {
			kurs.setTimer(1000, { start: true, now: now - 1500 })
			kurs.expireTimerIfDue(now)
		})
		expect(timer.getAttribute('data-alarms')).toBe('1')
	})

	it('Teilnehmer: Panel unsichtbar (data-idle), solange der Timer ruht; sichtbar, sobald er läuft', () => {
		const kurs = localKurs()
		const { container } = render(<TimerControl kurs={kurs} staff={false} synced />)
		const panel = container.querySelector('.kurs-timer')!
		expect(panel.hasAttribute('data-idle')).toBe(true)
		act(() => kurs.setTimer(60_000, { start: true }))
		expect(panel.hasAttribute('data-idle')).toBe(false)
		expect(panel.hasAttribute('data-running')).toBe(true)
		// pausiert bleibt sichtbar (Restzeit > 0)
		act(() => kurs.toggleTimer())
		expect(kurs.getTimer().running).toBe(false)
		expect(panel.hasAttribute('data-idle')).toBe(false)
	})

	it('Staff: Uhr-Symbol im Ruhezustand, Klick öffnet das Timer-Fenster; Escape schließt es', () => {
		const kurs = localKurs()
		const { container } = render(<TimerControl kurs={kurs} staff synced />)
		const trigger = container.querySelector('[data-kurs-timer]')!
		expect(container.querySelector('.kurs-timer')!.hasAttribute('data-idle')).toBe(false)
		expect(container.querySelector('.kurs-timer-time')).toBeNull()
		expect(container.querySelector('.kurs-timer-pop')).toBeNull()
		fireEvent.click(trigger)
		expect(trigger.getAttribute('aria-expanded')).toBe('true')
		expect(container.querySelector('.kurs-timer-big')?.textContent).toBe('05:00')
		fireEvent.keyDown(window, { key: 'Escape' })
		expect(container.querySelector('.kurs-timer-pop')).toBeNull()
	})

	it('Staff: Voreinstellung setzt die Dauer, ohne zu starten', () => {
		const kurs = localKurs()
		const { container, getByText } = render(<TimerControl kurs={kurs} staff synced />)
		fireEvent.click(container.querySelector('[data-kurs-timer]')!)
		fireEvent.click(getByText('10 min'))
		expect(kurs.getTimer()).toMatchObject({ durationMs: 600_000, running: false })
		expect(getByText('10 min').getAttribute('aria-pressed')).toBe('true')
	})

	it('Staff: − / + stellen die Dauer in Minuten, nicht unter eine Minute', () => {
		const kurs = localKurs()
		const { container } = render(<TimerControl kurs={kurs} staff synced />)
		fireEvent.click(container.querySelector('[data-kurs-timer]')!)
		fireEvent.click(container.querySelector('[data-kurs-timer-plus]')!)
		expect(kurs.getTimer().durationMs).toBe(6 * 60_000)
		act(() => kurs.setTimer(60_000))
		const minus = container.querySelector('[data-kurs-timer-minus]') as HTMLButtonElement
		expect(minus.disabled).toBe(true)
		act(() => kurs.setTimer(120_000))
		fireEvent.click(minus)
		expect(kurs.getTimer().durationMs).toBe(60_000)
	})

	it('Eingabe „530“ + Enter setzt 5:30 und startet', () => {
		const kurs = localKurs()
		const { container } = render(<TimerControl kurs={kurs} staff synced />)
		fireEvent.click(container.querySelector('[data-kurs-timer]')!)
		fireEvent.click(container.querySelector('[data-kurs-timer-edit]')!)
		const input = container.querySelector('input')!
		fireEvent.change(input, { target: { value: '530' } })
		fireEvent.keyDown(input, { key: 'Enter' })
		fireEvent.blur(input)
		expect(kurs.getTimer()).toMatchObject({ durationMs: 330_000, running: true })
	})
})

describe('Staff-Schalter', () => {
	it('Ausblenden schaltet den aktuellen Frame im Kurs-Zustand', () => {
		const kurs = localKurs()
		const { container, rerender } = render(
			<HideToggle kurs={kurs} me={trainer} frameId="frame:a" hidden={new Set()} />,
		)
		fireEvent.click(container.querySelector('[data-kurs-hide]')!)
		expect(kurs.isHidden('frame:a')).toBe(true)
		rerender(
			<HideToggle kurs={kurs} me={trainer} frameId="frame:a" hidden={new Set(['frame:a'])} />,
		)
		fireEvent.click(container.querySelector('[data-kurs-hide]')!)
		expect(kurs.isHidden('frame:a')).toBe(false)
	})

	it('Ausblenden gilt den ausgewählten Folien: gemischte alle aus, alle ausgeblendeten alle ein', () => {
		const kurs = localKurs()
		kurs.setHidden('frame:b', true)
		const sel = ['frame:b', 'frame:c']
		const { container, rerender } = render(
			<HideToggle
				kurs={kurs}
				me={trainer}
				frameId="frame:a"
				hidden={new Set(['frame:b'])}
				selectedFrameIds={sel}
			/>,
		)
		const btn = () => container.querySelector('[data-kurs-hide]')!
		expect(btn().getAttribute('aria-label')).toBe('2 Folien für Teilnehmer ausblenden')
		expect(btn().getAttribute('aria-pressed')).toBe('false')
		expect(container.querySelector('[data-kurs-hide-count]')?.textContent).toBe('2')
		fireEvent.click(btn())
		expect(kurs.isHidden('frame:b')).toBe(true)
		expect(kurs.isHidden('frame:c')).toBe(true)
		expect(kurs.isHidden('frame:a')).toBe(false)
		rerender(
			<HideToggle
				kurs={kurs}
				me={trainer}
				frameId="frame:a"
				hidden={new Set(sel)}
				selectedFrameIds={sel}
			/>,
		)
		expect(btn().getAttribute('aria-label')).toBe('2 Folien für Teilnehmer einblenden')
		expect(btn().getAttribute('aria-pressed')).toBe('true')
		fireEvent.click(btn())
		expect(kurs.isHidden('frame:b')).toBe(false)
		expect(kurs.isHidden('frame:c')).toBe(false)
	})

	it('eine ausgewählte Folie: eigene Beschriftung; ohne Auswahl kein Zähler', () => {
		const kurs = localKurs()
		const { container, rerender } = render(
			<HideToggle
				kurs={kurs}
				me={trainer}
				frameId="frame:a"
				hidden={new Set()}
				selectedFrameIds={['frame:c']}
			/>,
		)
		const btn = () => container.querySelector('[data-kurs-hide]')!
		expect(btn().getAttribute('aria-label')).toBe('Ausgewählte Folie für Teilnehmer ausblenden')
		expect(btn().getAttribute('title')).toBe('Ausgewählte Folie für Teilnehmer ausblenden')
		fireEvent.click(btn())
		expect(kurs.isHidden('frame:c')).toBe(true)
		expect(kurs.isHidden('frame:a')).toBe(false)
		rerender(<HideToggle kurs={kurs} me={trainer} frameId="frame:a" hidden={new Set()} />)
		expect(container.querySelector('[data-kurs-hide-count]')).toBeNull()
		expect(btn().getAttribute('aria-label')).toBe('Folie für Teilnehmer ausblenden')
		rerender(<HideToggle kurs={kurs} me={trainer} frameId={null} hidden={new Set()} />)
		expect(btn().hasAttribute('disabled')).toBe(true)
		rerender(
			<HideToggle
				kurs={kurs}
				me={trainer}
				frameId={null}
				hidden={new Set()}
				selectedFrameIds={['frame:c']}
			/>,
		)
		expect(btn().hasAttribute('disabled')).toBe(false)
	})

	it('Teilnehmer bekommen keine Staff-Schalter', () => {
		const kurs = localKurs()
		const { container } = render(
			<>
				<HideToggle kurs={kurs} me={teil} frameId="frame:a" hidden={new Set()} />
				<FollowAllToggle kurs={kurs} me={teil} broadcast={null} people={people} />
			</>,
		)
		expect(container.innerHTML).toBe('')
	})

	it('„Alle folgen mir“ setzt und löscht die eigene userId', () => {
		const kurs = localKurs()
		const { container, rerender } = render(
			<FollowAllToggle kurs={kurs} me={trainer} broadcast={null} people={[]} />,
		)
		fireEvent.click(container.querySelector('[data-kurs-follow-all]')!)
		expect(kurs.getFollowUserId()).toBe('u-tr')
		rerender(<FollowAllToggle kurs={kurs} me={trainer} broadcast="u-tr" people={[]} />)
		fireEvent.click(container.querySelector('[data-kurs-follow-all]')!)
		expect(kurs.getFollowUserId()).toBe(null)
	})

	it('Präsentieren: aus nur Symbol, aktiv die Pille „Live · N“ mit Erklärung im Tooltip', () => {
		const kurs = localKurs()
		const anwesend: PresenceUser[] = [
			{ id: 'u-a', name: 'A', color: '#87cdcb' },
			{ id: 'u-b', name: 'B', color: '#87cdcb' },
			{ id: 'u-c', name: 'C', color: '#87cdcb' },
		]
		const { container, rerender } = render(
			<FollowAllToggle kurs={kurs} me={trainer} broadcast={null} people={anwesend} viewers={0} />,
		)
		const button = () => container.querySelector('[data-kurs-follow-all]')!
		expect(button().getAttribute('aria-pressed')).toBe('false')
		expect(button().getAttribute('aria-label')).toBe('Präsentieren')
		expect(button().textContent).toBe('')
		rerender(
			<FollowAllToggle kurs={kurs} me={trainer} broadcast="u-tr" people={anwesend} viewers={2} />,
		)
		expect(button().getAttribute('aria-pressed')).toBe('true')
		expect(button().textContent).toBe('Live · 2')
		expect(button().getAttribute('aria-label')).toBe('Live · 2, Präsentation beenden')
		expect(button().getAttribute('title')).toMatch(/2 von 3 Anwesenden sehen gerade deine Ansicht/)
		rerender(
			<FollowAllToggle kurs={kurs} me={trainer} broadcast="u-tr" people={anwesend} viewers={1} />,
		)
		expect(button().getAttribute('title')).toMatch(/1 von 3 Anwesenden sieht/)
		rerender(<FollowAllToggle kurs={kurs} me={trainer} broadcast="u-tr" people={[]} />)
		expect(button().textContent).toBe('Live · 0')
		expect(button().getAttribute('title')).toMatch(/niemand/)
	})
})

describe('PeoplePanel', () => {
	const open = (container: HTMLElement) =>
		fireEvent.click(container.querySelector('.kurs-people-trigger')!)

	it('zeigt allen Anzahl und Namen, Teilnehmer ohne Folgen-Knöpfe', () => {
		const { container } = render(
			<PeoplePanel
				me={teil}
				people={people}
				staff={false}
				following={null}
				onFollow={() => {}}
				onStopFollow={() => {}}
			/>,
		)
		expect(container.querySelector('.kurs-people-count')?.textContent).toBe('2')
		open(container)
		const names = [...container.querySelectorAll('.kurs-person-name')].map((n) => n.textContent)
		expect(names).toEqual(['Anna Teil', 'Tina Trainer'])
		expect(container.querySelectorAll('[data-kurs-staff]')).toHaveLength(0)
	})

	it('Staff kann einer Person folgen', () => {
		const followed: string[] = []
		const { container } = render(
			<PeoplePanel
				me={trainer}
				people={[{ id: 'u-tn', name: 'Anna Teil', color: '#db73a6' }]}
				staff
				following={null}
				onFollow={(id) => followed.push(id)}
				onStopFollow={() => {}}
			/>,
		)
		open(container)
		fireEvent.click(container.querySelector('[data-user-id="u-tn"] button')!)
		expect(followed).toEqual(['u-tn'])
	})
})

describe('HiddenCovers', () => {
	const layouts = layoutFrames(fixtureManifest)
	const id = layouts[0].frame.id

	it('Teilnehmer: deckende Abdeckung, die Klicks abfängt, auch über Pillen/Karten außerhalb', () => {
		const { container } = render(
			<HiddenCovers layouts={layouts} hidden={new Set([id])} staff={false} />,
		)
		const covers = container.querySelectorAll(`[data-frame-id="${id}"] [data-kurs-cover]`)
		// Frame + Fuß-Pillen + 2 Kopiertext-Karten unter dem Frame
		expect(covers.length).toBeGreaterThanOrEqual(3)
		expect(container.querySelector('.kurs-dim')).toBeNull()
	})

	it('Staff: gedimmt mit Hinweis, ohne Klick-Sperre', () => {
		const { container } = render(<HiddenCovers layouts={layouts} hidden={new Set([id])} staff />)
		expect(container.querySelector(`.kurs-dim[data-frame-id="${id}"]`)?.textContent).toContain(
			'ausgeblendet',
		)
		expect(container.querySelector('[data-kurs-cover]')).toBeNull()
	})

	it('nichts ausgeblendet: keine Ebene', () => {
		const { container } = render(<HiddenCovers layouts={layouts} hidden={new Set()} staff />)
		expect(container.innerHTML).toBe('')
	})
})
