// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { Box } from '../../core'
import { KursState, type BoardIdentity } from '../../sync'
import { CameraController } from '../camera-controller'
import { FrameNav } from '../chrome/FrameNav'
import { TopRightPanel } from '../chrome/TopRightPanel'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import type { BoardEditor } from '../editor/BoardEditor'
import { useSession } from '../kurs/hooks'
import { TimerControl } from '../kurs/TimerControl'
import { LOCH_RAND, buehnenHuelle, buehnenLoch, schleierStreifen, useBuehne } from './buehne'
import { BuehnenAbdeckung } from './BuehnenAbdeckung'
import { BuehnenLeiste } from './BuehnenLeiste'

afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const noop = () => {}
const NO_HIDDEN: ReadonlySet<string> = new Set()
const FRAMES = [
	{ id: 'f1', titel: 'Check-in', gruppe: 'tag01' },
	{ id: 'f2', titel: 'Agenda', gruppe: 'tag01' },
]

describe('useBuehne', () => {
	it('an genau dann, wenn ich präsentiere', () => {
		const { result, rerender } = renderHook(({ p }) => useBuehne(p), {
			initialProps: { p: false },
		})
		expect(result.current.an).toBe(false)
		rerender({ p: true })
		expect(result.current.an).toBe(true)
		rerender({ p: false })
		expect(result.current.an).toBe(false)
	})

	it('„Werkzeuge einblenden“ gilt nur für die laufende Bühne', () => {
		const { result, rerender } = renderHook(({ p }) => useBuehne(p), {
			initialProps: { p: true },
		})
		expect(result.current.werkzeuge).toBe(false)
		act(() => result.current.umschaltenWerkzeuge())
		expect(result.current.werkzeuge).toBe(true)
		rerender({ p: false })
		expect(result.current.werkzeuge).toBe(false)
		// nächste Bühne beginnt wieder ohne Werkzeugleiste
		rerender({ p: true })
		expect(result.current.werkzeuge).toBe(false)
	})
})

describe('buehnenHuelle (Attribute für buehne.css)', () => {
	const an = { an: true, werkzeuge: false, umschaltenWerkzeuge: noop }
	const aus = { an: false, werkzeuge: false, umschaltenWerkzeuge: noop }

	it('Bühne an/aus, Werkzeuge', () => {
		expect(buehnenHuelle(aus, 'synced')).toEqual({
			'data-buehne': undefined,
			'data-werkzeuge': undefined,
			'data-gestoert': undefined,
		})
		expect(buehnenHuelle(an, 'synced')['data-buehne']).toBe('')
		expect(buehnenHuelle({ ...an, werkzeuge: true }, 'synced')['data-werkzeuge']).toBe('')
	})

	it('Verbindungsproblem: Kopf bleibt auf der Bühne sichtbar (nur auf der Bühne markiert)', () => {
		expect(buehnenHuelle(an, 'offline')['data-gestoert']).toBe('')
		expect(buehnenHuelle(an, 'lokal')['data-gestoert']).toBeUndefined()
		expect(buehnenHuelle(aus, 'offline')['data-gestoert']).toBeUndefined()
	})
})

describe('Schleier-Geometrie', () => {
	const frame: Box = { x: 1000, y: 500, w: 1200, h: 900 }

	it('Loch = Frame auf dem Bildschirm, nach außen auf ganze px gerundet plus Rand', () => {
		expect(buehnenLoch(frame, { x: 900, y: 400, z: 0.5 })).toEqual({
			x: 50 - LOCH_RAND,
			y: 50 - LOCH_RAND,
			w: 600 + 2 * LOCH_RAND,
			h: 450 + 2 * LOCH_RAND,
		})
		const krumm = buehnenLoch(frame, { x: 900.3, y: 400.3, z: 0.5 })
		// links/oben abgerundet, rechts/unten aufgerundet: die Folie liegt immer ganz im Loch
		expect(krumm.x).toBe(49 - LOCH_RAND)
		expect(krumm.x + krumm.w).toBe(650 + LOCH_RAND)
	})

	it('vier Streifen decken alles außer dem Loch', () => {
		const loch = { x: 100, y: 80, w: 600, h: 450 }
		expect(schleierStreifen(loch, { w: 1000, h: 800 })).toEqual([
			'translate3d(0, -720px, 0)',
			'translate3d(0, 530px, 0)',
			'translate3d(-900px, 80px, 0) scaleY(0.5625)',
			'translate3d(700px, 80px, 0) scaleY(0.5625)',
		])
	})
})

describe('BuehnenAbdeckung', () => {
	const frame: Box = { x: 1000, y: 500, w: 1200, h: 900 }
	const kamera = () => {
		const controller = new CameraController()
		controller.viewport = { w: 1000, h: 800 }
		controller.camera = { x: 900, y: 400, z: 0.5 }
		return controller
	}
	const transforms = (c: HTMLElement) =>
		Array.from(c.querySelectorAll<HTMLElement>('.buehne-abdeckung > div')).map(
			(d) => d.style.transform,
		)

	it('mit Folie aktiv, Streifen um die Folie; ohne Folie aus', () => {
		const controller = kamera()
		const { container, rerender } = render(
			<BuehnenAbdeckung controller={controller} frame={frame} />,
		)
		const el = container.querySelector('.buehne-abdeckung')!
		expect(el.hasAttribute('data-aktiv')).toBe(true)
		expect(transforms(container)).toEqual(
			schleierStreifen(buehnenLoch(frame, controller.camera), controller.viewport),
		)
		rerender(<BuehnenAbdeckung controller={controller} frame={null} />)
		expect(el.hasAttribute('data-aktiv')).toBe(false)
	})

	it('folgt der Kamera ohne React-Render', async () => {
		const controller = kamera()
		const { container } = render(<BuehnenAbdeckung controller={controller} frame={frame} />)
		controller.set({ x: 800, y: 400, z: 0.5 })
		await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))))
		expect(transforms(container)).toEqual(
			schleierStreifen(buehnenLoch(frame, { x: 800, y: 400, z: 0.5 }), controller.viewport),
		)
	})
})

/**
 * Wie in BoardView verdrahtet: dieselbe TimerControl geht an das Panel oben rechts und, nur auf der Bühne, an die
 * Bühnenleiste in der Folien-Navigation.
 */
function Verdrahtung({
	editor,
	kurs,
	me,
}: {
	editor: BoardEditor
	kurs: KursState
	me: BoardIdentity
}) {
	const session = useSession(kurs)
	const buehne = useBuehne(session.followUserId === me.userId)
	const timer = <TimerControl kurs={kurs} staff synced local />
	return (
		<BoardEditorProvider editor={editor}>
			<TopRightPanel
				me={me}
				people={[]}
				staff
				following={null}
				onFollow={noop}
				onStopFollow={noop}
				kurs={kurs}
				broadcast={session.followUserId}
				frameId="f1"
				hidden={NO_HIDDEN}
				timer={timer}
				buehne={buehne.an}
			/>
			<FrameNav
				frames={FRAMES}
				index={0}
				prevIndex={null}
				nextIndex={1}
				blocked={() => false}
				pageName="Primary"
				onGo={noop}
				buehne={
					buehne.an && (
						<BuehnenLeiste
							kurs={kurs}
							me={me}
							people={[]}
							broadcast={session.followUserId}
							viewers={0}
							timer={timer}
							werkzeuge={buehne.werkzeuge}
							onWerkzeuge={buehne.umschaltenWerkzeuge}
							onLeitfadenFenster={noop}
						/>
					)
				}
			/>
		</BoardEditorProvider>
	)
}

describe('Bühne: Timer, Live-Pille, Leiste', () => {
	const aufbau = () => {
		const { editor } = setup('trainer')
		const me = editor.me as BoardIdentity
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const view = render(<Verdrahtung editor={editor} kurs={kurs} me={me} />)
		const q = (s: string) => view.container.querySelector(s)
		const qa = (s: string) => view.container.querySelectorAll(s)
		return { editor, me, kurs, ...view, q, qa }
	}

	it('genau eine TimerControl: oben rechts, auf der Bühne in der Leiste, danach wieder oben rechts', () => {
		const { me, kurs, q, qa } = aufbau()
		expect(qa('.kurs-timer')).toHaveLength(1)
		expect(q('.board-topright .kurs-timer')).not.toBeNull()
		expect(q('.buehne-leiste')).toBeNull()

		act(() => kurs.setFollowUserId(me.userId))
		expect(qa('.kurs-timer')).toHaveLength(1)
		expect(q('.buehne-leiste .kurs-timer')).not.toBeNull()
		// oben rechts nur das Abbild (ohne Steuerung), damit das Panel beim Ausblenden nicht springt
		expect(q('.board-topright .kurs-timer-abbild')).not.toBeNull()
		expect(q('.board-topright [data-kurs-timer]')).toBeNull()
		expect(q('.board-nav')!.hasAttribute('data-buehne')).toBe(true)

		act(() => kurs.setFollowUserId(null))
		expect(qa('.kurs-timer')).toHaveLength(1)
		expect(q('.board-topright .kurs-timer')).not.toBeNull()
		expect(q('.board-topright .kurs-timer-abbild')).toBeNull()
		expect(q('.buehne-leiste')).toBeNull()
		expect(q('.board-nav')!.hasAttribute('data-buehne')).toBe(false)
	})

	it('Ablauf auf der Bühne löst genau einen Alarm aus', async () => {
		const { me, kurs, q, qa } = aufbau()
		act(() => kurs.setFollowUserId(me.userId))
		act(() => kurs.setTimer(1200, { start: true }))
		await act(() => new Promise((r) => setTimeout(r, 1500)))
		expect(kurs.getTimer().running).toBe(false)
		expect(qa('.kurs-timer')).toHaveLength(1)
		expect(q('.buehne-leiste .kurs-timer')!.getAttribute('data-alarms')).toBe('1')
	})

	it('Live-Pille nur in der Leiste; Klick beendet das Präsentieren', () => {
		const { me, kurs, q, qa } = aufbau()
		expect(q('.board-topright [data-kurs-follow-all]')).not.toBeNull()
		act(() => kurs.setFollowUserId(me.userId))
		expect(qa('[data-kurs-follow-all]')).toHaveLength(1)
		const pille = q('.buehne-leiste [data-kurs-follow-all]')!
		expect(pille.getAttribute('aria-pressed')).toBe('true')
		expect(pille.textContent).toBe('Live · 0')
		fireEvent.click(pille)
		expect(kurs.getFollowUserId()).toBeNull()
		expect(q('.buehne-leiste')).toBeNull()
	})

	it('Laser-Knopf schaltet das Laser-Werkzeug ein und aus', () => {
		const { editor, me, kurs, q } = aufbau()
		act(() => kurs.setFollowUserId(me.userId))
		const laser = () => q('[data-buehne-laser]')!
		expect(laser().getAttribute('aria-pressed')).toBe('false')
		fireEvent.click(laser())
		expect(editor.state.toolId).toBe('laser')
		expect(laser().getAttribute('aria-pressed')).toBe('true')
		fireEvent.click(laser())
		expect(editor.state.toolId).toBe('select')
		// Taste K wirkt weiter und der Knopf zeigt es an
		act(
			() =>
				void editor.keyDown({
					key: 'k',
					shiftKey: false,
					altKey: false,
					metaKey: false,
					ctrlKey: false,
				}),
		)
		expect(laser().getAttribute('aria-pressed')).toBe('true')
	})

	it('Klick in die Leiste schließt die Folienliste', () => {
		const { me, kurs, q } = aufbau()
		act(() => kurs.setFollowUserId(me.userId))
		fireEvent.click(q('[data-nav-title]')!)
		expect(q('.board-nav-list')).not.toBeNull()
		fireEvent.pointerDown(q('[data-buehne-werkzeuge]')!)
		expect(q('.board-nav-list')).toBeNull()
	})
})

describe('BuehnenLeiste: Leitfaden im eigenen Fenster', () => {
	const leiste = (onLeitfadenFenster?: () => void) => {
		const { editor } = setup('trainer')
		return render(
			<BoardEditorProvider editor={editor}>
				<BuehnenLeiste
					kurs={null}
					me={editor.me}
					people={[]}
					broadcast={null}
					viewers={0}
					timer={null}
					werkzeuge={false}
					onWerkzeuge={noop}
					onLeitfadenFenster={onLeitfadenFenster}
				/>
			</BoardEditorProvider>,
		)
	}

	it('öffnet /leitfaden; erst danach geht das Panel im Board zu', () => {
		const open = vi.fn(() => ({}) as Window)
		vi.stubGlobal('open', open)
		const geoeffnet = vi.fn()
		const { container } = leiste(geoeffnet)
		fireEvent.click(container.querySelector('[data-buehne-leitfaden]')!)
		expect(open).toHaveBeenCalledWith('/leitfaden', 'kurs-board-leitfaden', expect.any(String))
		expect(geoeffnet).toHaveBeenCalledTimes(1)
	})

	it('Popup blockiert: Panel bleibt, wie es ist', () => {
		vi.stubGlobal(
			'open',
			vi.fn(() => null),
		)
		const geoeffnet = vi.fn()
		const { container } = leiste(geoeffnet)
		fireEvent.click(container.querySelector('[data-buehne-leitfaden]')!)
		expect(geoeffnet).not.toHaveBeenCalled()
	})

	it('ohne Anmeldung kein Leitfaden-Knopf', () => {
		const { container } = leiste(undefined)
		expect(container.querySelector('[data-buehne-leitfaden]')).toBeNull()
		expect(container.querySelector('[data-buehne-laser]')).not.toBeNull()
	})
})
