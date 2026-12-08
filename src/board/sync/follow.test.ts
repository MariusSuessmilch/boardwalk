import { describe, expect, it } from 'vitest'
import { zoomToBounds, type Box, type Camera } from '../core'
import {
	FollowController,
	nextOptOut,
	resolveFollowTarget,
	type FollowInputs,
	type FollowPeer,
} from './follow'

const SIZE = { w: 1000, h: 500 }
const VP: Box = { x: 100, y: 200, w: 400, h: 300 }

const base: FollowInputs = {
	myUserId: 'tn',
	isStaff: false,
	broadcast: null,
	optedOutOf: null,
	manualTarget: null,
}

describe('resolveFollowTarget', () => {
	it('Teilnehmer folgen dem Broadcast, Staff nicht, niemand sich selbst', () => {
		expect(resolveFollowTarget({ ...base, broadcast: 'tr' })).toBe('tr')
		expect(resolveFollowTarget({ ...base, broadcast: 'tr', isStaff: true })).toBeNull()
		expect(resolveFollowTarget({ ...base, broadcast: 'tn' })).toBeNull()
		expect(resolveFollowTarget({ ...base, broadcast: 'tr', optedOutOf: 'tr' })).toBeNull()
	})

	it('Broadcast schlägt manuelles Ziel, sonst gilt das manuelle', () => {
		expect(resolveFollowTarget({ ...base, broadcast: 'tr', manualTarget: 'x' })).toBe('tr')
		expect(
			resolveFollowTarget({ ...base, isStaff: true, broadcast: 'tr', manualTarget: 'x' }),
		).toBe('x')
		expect(resolveFollowTarget({ ...base, manualTarget: 'tn' })).toBeNull()
	})

	it('Opt-out verfällt erst, wenn followUserId wechselt', () => {
		expect(nextOptOut('tr', 'tr')).toBe('tr')
		expect(nextOptOut('tr', null)).toBeNull()
		expect(nextOptOut('tr', 'fl')).toBeNull()
		expect(nextOptOut(null, 'tr')).toBeNull()
	})
})

function setup(opts: { isStaff?: boolean; myUserId?: string } = {}) {
	const cameras: Camera[] = []
	let size = SIZE
	const ctrl = new FollowController({
		myUserId: opts.myUserId ?? 'tn',
		isStaff: opts.isStaff ?? false,
		getViewportSize: () => size,
		setCamera: (camera) => cameras.push(camera),
	})
	return { ctrl, cameras, resize: (w: number, h: number) => (size = { w, h }) }
}

const peer = (clientId: number, id: string, viewport?: Box): FollowPeer => ({
	clientId,
	user: { id },
	pageId: 'page:automation',
	viewport,
})

describe('FollowController', () => {
	it('übernimmt den Ausschnitt des Ziels, eingepasst in den eigenen Viewport', () => {
		const { ctrl, cameras } = setup()
		ctrl.setPeers([peer(2, 'tr', VP)])
		expect(cameras).toEqual([])
		ctrl.setBroadcast('tr')
		expect(ctrl.getState()).toEqual({ target: 'tr', auto: true, optedOutOf: null })
		expect(cameras).toEqual([zoomToBounds(VP, SIZE)])

		const moved = { ...VP, x: 900 }
		ctrl.setPeers([peer(2, 'tr', moved)])
		expect(cameras.at(-1)).toEqual(zoomToBounds(moved, SIZE))
		// unveränderter Ausschnitt → keine neue Kamera
		ctrl.setPeers([peer(2, 'tr', moved), peer(3, 'x', VP)])
		expect(cameras).toHaveLength(2)
	})

	it('eigene Kamera-Aktion beendet das Folgen (Opt-out), Bewegungen des Ziels wirken nicht mehr', () => {
		const { ctrl, cameras } = setup()
		ctrl.setBroadcast('tr')
		ctrl.setPeers([peer(2, 'tr', VP)])
		ctrl.onUserCameraAction()
		expect(ctrl.getState()).toEqual({ target: null, auto: false, optedOutOf: 'tr' })
		ctrl.setPeers([peer(2, 'tr', { ...VP, x: 5000 })])
		ctrl.setBroadcast('tr')
		expect(cameras).toHaveLength(1)
	})

	it('Re-Follow: Broadcast aus und wieder an hebt den Opt-out auf', () => {
		const { ctrl, cameras } = setup()
		ctrl.setPeers([peer(2, 'tr', VP)])
		ctrl.setBroadcast('tr')
		ctrl.onUserCameraAction()
		ctrl.setBroadcast(null)
		expect(ctrl.getState().optedOutOf).toBeNull()
		ctrl.setBroadcast('tr')
		expect(ctrl.getState().target).toBe('tr')
		expect(cameras).toHaveLength(2)
	})

	it('Re-Follow: neuer Broadcast (anderer Staff) wird sofort übernommen', () => {
		const { ctrl } = setup()
		ctrl.setBroadcast('tr')
		ctrl.stop()
		ctrl.setBroadcast('fl')
		expect(ctrl.getState()).toEqual({ target: 'fl', auto: true, optedOutOf: null })
	})

	it('Ziel kurz weg (Reconnect): bleibt Ziel, Kamera folgt wieder, sobald es zurück ist', () => {
		const { ctrl, cameras } = setup()
		ctrl.setBroadcast('tr')
		ctrl.setPeers([peer(2, 'tr', VP)])
		ctrl.setPeers([])
		expect(ctrl.getState().target).toBe('tr')
		const back = { ...VP, y: -50 }
		ctrl.setPeers([peer(7, 'tr', back)])
		expect(cameras.at(-1)).toEqual(zoomToBounds(back, SIZE))
	})

	it('folgt manuell bei mehreren Tabs dem zuletzt bewegten Ausschnitt', () => {
		const { ctrl, cameras } = setup({ isStaff: true, myUserId: 'tr' })
		const a = { ...VP, x: 1 }
		const b = { ...VP, x: 2 }
		ctrl.setPeers([peer(2, 'tn', a), peer(3, 'tn', b)])
		ctrl.follow('tn')
		ctrl.setPeers([peer(2, 'tn', { ...a, y: 9 }), peer(3, 'tn', b)])
		expect(cameras.at(-1)).toEqual(zoomToBounds({ ...a, y: 9 }, SIZE))
	})

	it('Staff: kein Auto-Folgen, manuelles Folgen endet mit eigener Kamera-Aktion', () => {
		const { ctrl, cameras } = setup({ isStaff: true, myUserId: 'fl' })
		ctrl.setPeers([peer(2, 'tr', VP), peer(3, 'tn', { ...VP, x: 0 })])
		ctrl.setBroadcast('tr')
		expect(ctrl.getState().target).toBeNull()
		ctrl.follow('tn')
		expect(ctrl.getState()).toEqual({ target: 'tn', auto: false, optedOutOf: null })
		expect(cameras).toHaveLength(1)
		ctrl.onUserCameraAction()
		expect(ctrl.getState()).toEqual({ target: null, auto: false, optedOutOf: null })
	})

	it('Teilnehmer steigt nach Opt-out mit follow() wieder ein; sich selbst folgen geht nicht', () => {
		const { ctrl } = setup()
		ctrl.setBroadcast('tr')
		ctrl.stop()
		ctrl.follow('tn')
		expect(ctrl.getState().target).toBeNull()
		ctrl.follow('tr')
		expect(ctrl.getState()).toEqual({ target: 'tr', auto: true, optedOutOf: null })
	})

	it('Wiedereinstieg in den Broadcast endet mit dem Broadcast (kein manuelles Ziel bleibt)', () => {
		const { ctrl } = setup()
		ctrl.setBroadcast('tr')
		ctrl.onUserCameraAction()
		ctrl.follow('tr')
		expect(ctrl.getState()).toEqual({ target: 'tr', auto: true, optedOutOf: null })
		ctrl.setBroadcast(null)
		expect(ctrl.getState()).toEqual({ target: null, auto: false, optedOutOf: null })
	})

	it('refresh passt nach Größenänderung neu ein; subscribe meldet Zustandswechsel', () => {
		const { ctrl, cameras, resize } = setup()
		const states: (string | null)[] = []
		ctrl.subscribe((s) => states.push(s.target))
		ctrl.setPeers([peer(2, 'tr', VP)])
		ctrl.setBroadcast('tr')
		resize(500, 500)
		ctrl.refresh()
		expect(cameras.at(-1)).toEqual(zoomToBounds(VP, { w: 500, h: 500 }))
		ctrl.onUserCameraAction()
		expect(states).toEqual(['tr', null])
	})
})
