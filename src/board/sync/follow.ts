import { zoomToBounds, type Box, type Camera, type Size } from '../core'

/**
 * „Folgen“ ohne React. Die Kamera übernimmt den Bildausschnitt (`viewport`
 * aus der Presence) des Ziels, eingepasst in den eigenen Viewport.
 *
 * Verhalten wie im alten SlideNavigation:
 * - Teilnehmer folgen automatisch `session.followUserId`, Staff nie; niemand folgt sich selbst.
 * - Eigenes Verschieben/Zoomen beendet das Folgen. Beim automatischen Folgen gilt das als
 *   Opt-out: Bis die Trainerin `followUserId` wechselt (auch aus + wieder an), bleibt man frei.
 * - Automatisches Wieder-Folgen: Verschwindet das Ziel kurz (Reconnect), bleibt es Ziel und
 *   die Kamera folgt wieder, sobald sein Ausschnitt ankommt.
 * - Manuell (`follow(id)`, z. B. Staff in der Personenliste) gilt bis zur eigenen Kamera-Aktion;
 *   ein aktiver Broadcast hat für Teilnehmer Vorrang.
 */

export interface FollowInputs {
	myUserId: string
	isStaff: boolean
	/** `session.followUserId` */
	broadcast: string | null
	optedOutOf: string | null
	manualTarget: string | null
}

/** Broadcast gilt, wenn man Teilnehmer ist, nicht selbst das Ziel ist und sich nicht abgemeldet hat. */
export function activeBroadcast(i: Omit<FollowInputs, 'manualTarget'>): string | null {
	const { broadcast } = i
	if (!broadcast || i.isStaff || broadcast === i.myUserId || i.optedOutOf === broadcast) return null
	return broadcast
}

/** Wem gerade gefolgt wird (oder `null`). */
export function resolveFollowTarget(i: FollowInputs): string | null {
	const target = activeBroadcast(i) ?? i.manualTarget
	return target && target !== i.myUserId ? target : null
}

/** Opt-out verfällt, sobald `followUserId` wechselt. */
export function nextOptOut(optedOutOf: string | null, broadcast: string | null): string | null {
	return optedOutOf !== null && optedOutOf !== broadcast ? null : optedOutOf
}

/** Kamera, die den Ausschnitt des Ziels vollständig und zentriert zeigt. */
export function followCamera(targetViewport: Box, ownViewport: Size): Camera {
	return zoomToBounds(targetViewport, ownViewport)
}

/** Was der Controller von einem Peer braucht (passt zu `Peer` aus presence.ts). */
export interface FollowPeer {
	clientId: number
	user: { id: string }
	pageId?: string
	viewport?: Box
}

export interface FollowState {
	/** userId, deren Ausschnitt gerade übernommen wird */
	target: string | null
	/** true = Ziel kommt aus `session.followUserId` */
	auto: boolean
	optedOutOf: string | null
}

export interface FollowControllerOptions {
	myUserId: string
	isStaff: boolean
	/** eigene Board-Größe in Bildschirm-px */
	getViewportSize: () => Size
	/** wendet die Kamera an; `pageId` = Seite des Ziels */
	setCamera: (camera: Camera, pageId: string | undefined) => void
}

const sameCamera = (a: Camera, b: Camera) =>
	Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.z - b.z) < 1e-9

const viewportKey = (b: Box | undefined) => (b ? `${b.x},${b.y},${b.w},${b.h}` : '')

export class FollowController {
	private readonly options: FollowControllerOptions
	private broadcast: string | null = null
	private optedOutOf: string | null = null
	private manualTarget: string | null = null
	private peers: readonly FollowPeer[] = []
	/** clientId → letzter Ausschnitt + Zeitpunkt der letzten Änderung (mehrere Tabs eines Nutzers) */
	private readonly seen = new Map<number, { key: string; changedAt: number }>()
	private tick = 0
	private lastCamera: Camera | null = null
	private state: FollowState = { target: null, auto: false, optedOutOf: null }
	private readonly listeners = new Set<(state: FollowState) => void>()

	constructor(options: FollowControllerOptions) {
		this.options = options
	}

	getState(): FollowState {
		return this.state
	}

	/** Aus `kurs.getFollowUserId()` bei jeder Session-Änderung. */
	setBroadcast(userId: string | null) {
		if (userId === this.broadcast) return
		this.broadcast = userId
		this.optedOutOf = nextOptOut(this.optedOutOf, userId)
		this.update()
	}

	/** Aus `presence.subscribePeers`. */
	setPeers(peers: readonly FollowPeer[]) {
		this.peers = peers
		const alive = new Set<number>()
		for (const peer of peers) {
			alive.add(peer.clientId)
			const key = viewportKey(peer.viewport)
			const prev = this.seen.get(peer.clientId)
			if (!prev || prev.key !== key) this.seen.set(peer.clientId, { key, changedAt: ++this.tick })
		}
		for (const id of this.seen.keys()) if (!alive.has(id)) this.seen.delete(id)
		this.apply()
	}

	/**
	 * Manuell folgen; wer sich vom Broadcast abgemeldet hat, steigt so wieder ein. Der Wiedereinstieg setzt
	 * kein manuelles Ziel, damit das Folgen mit dem Broadcast endet („Wieder folgen“).
	 */
	follow(userId: string) {
		if (userId === this.options.myUserId) return
		if (this.optedOutOf === userId) this.optedOutOf = null
		const rejoin = !this.options.isStaff && userId === this.broadcast
		this.manualTarget = rejoin ? null : userId
		this.update()
	}

	/** „Nicht mehr folgen“; beim Broadcast = Opt-out. */
	stop() {
		const { target, auto } = this.state
		if (!target) return
		if (auto) this.optedOutOf = target
		this.manualTarget = null
		this.update()
	}

	/** Vom Canvas bei eigenem Verschieben/Zoomen aufrufen (nicht bei setCamera durch Folgen). */
	onUserCameraAction() {
		this.stop()
	}

	/** Nach Größenänderung des Boards: Kamera neu einpassen. */
	refresh() {
		this.lastCamera = null
		this.apply()
	}

	subscribe(listener: (state: FollowState) => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	private update() {
		const inputs: FollowInputs = {
			myUserId: this.options.myUserId,
			isStaff: this.options.isStaff,
			broadcast: this.broadcast,
			optedOutOf: this.optedOutOf,
			manualTarget: this.manualTarget,
		}
		const target = resolveFollowTarget(inputs)
		const auto = target !== null && target === activeBroadcast(inputs)
		const prev = this.state
		if (prev.target !== target || prev.auto !== auto || prev.optedOutOf !== this.optedOutOf) {
			this.state = { target, auto, optedOutOf: this.optedOutOf }
			if (prev.target !== target) this.lastCamera = null
			for (const listener of this.listeners) listener(this.state)
		}
		this.apply()
	}

	private apply() {
		const { target } = this.state
		if (!target) return
		let best: FollowPeer | null = null
		let bestChangedAt = -1
		for (const peer of this.peers) {
			if (peer.user.id !== target || !peer.viewport) continue
			const changedAt = this.seen.get(peer.clientId)?.changedAt ?? 0
			if (changedAt > bestChangedAt) {
				best = peer
				bestChangedAt = changedAt
			}
		}
		if (!best?.viewport) return
		const camera = followCamera(best.viewport, this.options.getViewportSize())
		if (this.lastCamera && sameCamera(this.lastCamera, camera)) return
		this.lastCamera = camera
		this.options.setCamera(camera, best.pageId)
	}
}
