import type { Box, Vec } from '../core'

/**
 * Flüchtige Presence über die Awareness des `arbeit`-Dokuments:
 * `{ user: { id, name }, pageId, cursor?, viewport?, laser?, editing? }`.
 *
 * `user.id` und `user.name` setzt der Server (whoami-Werte, nie die E-Mail);
 * die Farbe ergibt sich beim Empfänger deterministisch aus der ID und wird nicht gesendet.
 * Setter sind gedrosselt (30 Hz), damit Mausbewegungen den Socket nicht fluten; der eigene Zeiger geht in ganzen
 * Board-Einheiten und erst ab 2 Bildschirm-px Bewegung raus.
 *
 * Empfang: Awareness-Meldungen der anderen werden je Animationsbild gebündelt (bei 19 Zeigern kommen sonst
 * Hunderte Meldungen pro Sekunde); `getPeers()` ist trotzdem jederzeit aktuell.
 */

export interface PresenceUser {
	id: string
	name: string
	color: string
}

/** `t` = Zeitstempel in ms (beim Sender dessen Uhr, bei Peers auf die eigene Uhr umgerechnet). */
export interface LaserPoint {
	x: number
	y: number
	t: number
}

export interface PresenceState {
	user: PresenceUser
	pageId: string
	cursor?: Vec
	/** sichtbarer Seitenausschnitt in Seiten-Koordinaten */
	viewport?: Box
	laser?: { points: LaserPoint[] }
	/** ID der Shape, deren Text gerade bearbeitet wird (Bearbeitungssperre für die anderen) */
	editing?: string
}

export interface Peer extends PresenceState {
	/** Awareness-clientId (ein Nutzer kann mehrere Tabs haben) */
	clientId: number
}

export interface AwarenessChanges {
	added: number[]
	updated: number[]
	removed: number[]
}

/** Was Presence von y-protocols' Awareness braucht. */
export interface PresenceAwareness {
	readonly clientID: number
	getLocalState(): Record<string, unknown> | null
	setLocalState(state: Record<string, unknown> | null): void
	getStates(): Map<number, Record<string, unknown>>
	on(name: 'change', listener: (changes: AwarenessChanges, origin: unknown) => void): void
	off(name: 'change', listener: (changes: AwarenessChanges, origin: unknown) => void): void
}

export const PRESENCE_HZ = 30
/** Eigener Zeiger: neu gesendet erst ab dieser Bewegung in Bildschirm-px. */
export const CURSOR_MIN_MOVE_PX = 2
export const LASER_MAX_AGE_MS = 1000
const LASER_PRUNE_MS = 100
const LASER_MIN_STEP_MS = 16
export const DEFAULT_PAGE_ID = 'page:automation'

/**
 * Cursor-Farben: CI-Teal und -Pink plus abgestimmte, auf Weiß gut sichtbare Töne. Jede trägt Initialen und Namen mit
 * mindestens 4,5:1 (dunkel oder weiß, `readableOn`); das Violett ist dafür etwas dunkler als früher (#8a6cc4).
 */
export const PRESENCE_COLORS = [
	'#87cdcb',
	'#db73a6',
	'#4a90c2',
	'#e8a33d',
	'#7c5cbf',
	'#4fa874',
	'#e0645c',
	'#3d9ca8',
] as const

/** FNV-1a über die userId → feste Palettenfarbe. */
export function colorForUser(userId: string): string {
	let hash = 0x811c9dc5
	for (let i = 0; i < userId.length; i++) {
		hash ^= userId.charCodeAt(i)
		hash = Math.imul(hash, 0x01000193)
	}
	return PRESENCE_COLORS[(hash >>> 0) % PRESENCE_COLORS.length]
}

/** Punkte, die höchstens `maxAgeMs` alt sind. */
export function pruneLaserPoints(
	points: readonly LaserPoint[],
	now: number,
	maxAgeMs = LASER_MAX_AGE_MS,
): LaserPoint[] {
	return points.filter((p) => now - p.t <= maxAgeMs)
}

// --- Validierung eingehender States --------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function asVec(v: unknown): Vec | undefined {
	if (!v || typeof v !== 'object') return undefined
	const { x, y } = v as Record<string, unknown>
	return isNum(x) && isNum(y) ? { x, y } : undefined
}

function asBox(v: unknown): Box | undefined {
	if (!v || typeof v !== 'object') return undefined
	const { x, y, w, h } = v as Record<string, unknown>
	return isNum(x) && isNum(y) && isNum(w) && isNum(h) && w > 0 && h > 0 ? { x, y, w, h } : undefined
}

const asShapeId = (v: unknown): string | undefined =>
	typeof v === 'string' && v !== '' ? v : undefined

function asLaserPoints(v: unknown): LaserPoint[] {
	if (!v || typeof v !== 'object') return []
	const points = (v as { points?: unknown }).points
	if (!Array.isArray(points)) return []
	const out: LaserPoint[] = []
	for (const p of points) {
		if (p && typeof p === 'object' && isNum(p.x) && isNum(p.y) && isNum(p.t)) {
			out.push({ x: p.x, y: p.y, t: p.t })
		}
	}
	return out
}

// --- Presence ------------------------------------------------------------------

interface LocalFields {
	user?: PresenceUser
	pageId: string
	cursor?: Vec
	viewport?: Box
	laser?: { points: LaserPoint[] }
	editing?: string
}

interface LaserClock {
	newestT: number
	receivedAt: number
}

export interface PresenceOptions {
	pageId?: string
	/** Uhr (Tests) */
	now?: () => number
	/**
	 * Plant die gebündelte Peer-Meldung; gibt das Abbrechen zurück. Standard: nächstes Animationsbild
	 * (`requestAnimationFrame`, außerhalb des Browsers 16 ms).
	 */
	scheduleFrame?: (callback: () => void) => () => void
	/**
	 * `false`: nichts von sich senden (Druckansicht). Der lokale State bleibt `{}`: nicht `null`, damit y-protocols
	 * ihn regelmäßig erneuert und die Verbindung nie 30 s still ist; der Server stempelt leere States nicht, Peers
	 * ohne `user.id` fallen beim Empfänger heraus. Default `true`.
	 */
	publish?: boolean
}

function scheduleNextFrame(callback: () => void): () => void {
	if (typeof requestAnimationFrame === 'function') {
		const id = requestAnimationFrame(() => callback())
		return () => cancelAnimationFrame(id)
	}
	const id = setTimeout(callback, 16)
	return () => clearTimeout(id)
}

export class Presence {
	private readonly awareness: PresenceAwareness
	private readonly now: () => number
	private readonly local: LocalFields
	private readonly publish: boolean
	private readonly scheduleFrame: (callback: () => void) => () => void
	private readonly interval = 1000 / PRESENCE_HZ
	/** Zoom der eigenen Kamera (für die Mindestbewegung des Zeigers) */
	private zoom = 1
	private lastFlush = Number.NEGATIVE_INFINITY
	private flushTimer: ReturnType<typeof setTimeout> | null = null
	private pruneTimer: ReturnType<typeof setInterval> | null = null
	private myUserId: string | null = null
	private peers: readonly Peer[] = []
	/** Awareness hat sich seit dem letzten `computePeers` geändert */
	private stale = false
	/** zuletzt gemeldete Peer-Liste und geplante Meldung */
	private notified: readonly Peer[] | null = null
	private cancelFrame: (() => void) | null = null
	private readonly laserClocks = new Map<number, LaserClock>()
	private readonly listeners = new Set<(peers: readonly Peer[]) => void>()
	private destroyed = false

	constructor(awareness: PresenceAwareness, options: PresenceOptions = {}) {
		this.awareness = awareness
		this.now = options.now ?? Date.now
		this.local = { pageId: options.pageId ?? DEFAULT_PAGE_ID }
		this.publish = options.publish !== false
		this.scheduleFrame = options.scheduleFrame ?? scheduleNextFrame
		awareness.on('change', this.handleChange)
		if (this.publish) this.flush()
		else awareness.setLocalState({})
		this.peers = this.computePeers()
		this.notified = this.peers
	}

	/** Eigene Identität (aus whoami). Peers mit derselben ID (eigene Tabs) fallen aus der Liste. */
	setUser(user: { id: string; name: string }) {
		this.myUserId = user.id
		this.local.user = { id: user.id, name: user.name, color: colorForUser(user.id) }
		this.flush()
		this.stale = true
		this.notifyPeers()
	}

	/** Zoom der eigenen Kamera: Der Zeiger geht erst ab 2 Bildschirm-px Bewegung neu raus. */
	setZoom(zoom: number) {
		if (Number.isFinite(zoom) && zoom > 0) this.zoom = zoom
	}

	setPageId(pageId: string) {
		if (this.local.pageId === pageId) return
		this.local.pageId = pageId
		this.flush()
	}

	/**
	 * Cursor in Seiten-Koordinaten, gerundet auf ganze Einheiten; `null` = Zeiger hat das Board verlassen. Weniger als
	 * 2 Bildschirm-px vom zuletzt übernommenen Stand entfernt: nichts Neues zu senden.
	 */
	setCursor(cursor: Vec | null) {
		if (!cursor) {
			if (!this.local.cursor) return
			this.local.cursor = undefined
			this.schedule()
			return
		}
		const next = { x: Math.round(cursor.x), y: Math.round(cursor.y) }
		const prev = this.local.cursor
		if (prev && Math.hypot(next.x - prev.x, next.y - prev.y) * this.zoom < CURSOR_MIN_MOVE_PX)
			return
		this.local.cursor = next
		this.schedule()
	}

	/** Sichtbarer Seitenausschnitt (Grundlage für „Folgen“). */
	setViewport(viewport: Box | null) {
		this.local.viewport = viewport
			? { x: viewport.x, y: viewport.y, w: viewport.w, h: viewport.h }
			: undefined
		this.schedule()
	}

	/** Laser-Punkt anhängen; Punkte älter als 1 s fallen raus. */
	addLaserPoint(point: Vec) {
		const now = this.now()
		const points = pruneLaserPoints(this.local.laser?.points ?? [], now)
		// Abstand ≥ 16 ms zwischen gespeicherten Punkten; nur die Spitze wandert mit.
		const last = points[points.length - 1]
		const prev = points[points.length - 2]
		if (last && prev && last.t - prev.t < LASER_MIN_STEP_MS) points.pop()
		points.push({ x: point.x, y: point.y, t: now })
		this.local.laser = { points }
		this.ensurePruning()
		this.schedule()
	}

	clearLaser() {
		if (!this.local.laser) return
		this.local.laser = undefined
		this.stopPruning()
		this.schedule()
	}

	/**
	 * Shape, deren Text ich gerade bearbeite (`null` = keine). Geht sofort raus, nicht gedrosselt: Je früher die
	 * anderen die Sperre sehen, desto kleiner das Fenster für gleichzeitiges Bearbeiten.
	 */
	setEditing(shapeId: string | null) {
		const next = shapeId ?? undefined
		if (this.local.editing === next) return
		this.local.editing = next
		this.flush()
	}

	/** Zuletzt gesendeter bzw. zu sendender eigener Zustand. */
	getLocal(): Readonly<LocalFields> {
		return this.local
	}

	/** Andere Nutzer (ohne eigenen Client und eigene weitere Tabs), stabile Referenz bis zur nächsten Änderung. */
	getPeers(): readonly Peer[] {
		if (this.stale) {
			this.stale = false
			this.peers = this.computePeers()
		}
		return this.peers
	}

	subscribePeers(listener: (peers: readonly Peer[]) => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/** Sendet Ausstehendes sofort (z. B. vor dem Schließen). */
	flush() {
		if (this.destroyed || !this.publish) return
		if (this.flushTimer) {
			clearTimeout(this.flushTimer)
			this.flushTimer = null
		}
		this.lastFlush = this.now()
		const state: Record<string, unknown> = { pageId: this.local.pageId }
		// Farbe rechnet der Empfänger aus der ID
		if (this.local.user) state.user = { id: this.local.user.id, name: this.local.user.name }
		if (this.local.cursor) state.cursor = this.local.cursor
		if (this.local.viewport) state.viewport = this.local.viewport
		if (this.local.laser) state.laser = this.local.laser
		if (this.local.editing) state.editing = this.local.editing
		this.awareness.setLocalState(state)
	}

	destroy() {
		if (this.destroyed) return
		this.destroyed = true
		if (this.flushTimer) clearTimeout(this.flushTimer)
		this.cancelFrame?.()
		this.cancelFrame = null
		this.stopPruning()
		this.awareness.off('change', this.handleChange)
		this.listeners.clear()
	}

	private schedule() {
		if (this.destroyed || this.flushTimer) return
		const wait = this.lastFlush + this.interval - this.now()
		if (wait <= 0) this.flush()
		else this.flushTimer = setTimeout(() => this.flush(), wait)
	}

	private ensurePruning() {
		if (this.pruneTimer) return
		this.pruneTimer = setInterval(() => {
			const points = pruneLaserPoints(this.local.laser?.points ?? [], this.now())
			if (points.length === this.local.laser?.points.length) return
			if (points.length === 0) {
				this.local.laser = undefined
				this.stopPruning()
			} else {
				this.local.laser = { points }
			}
			this.schedule()
		}, LASER_PRUNE_MS)
	}

	private stopPruning() {
		if (this.pruneTimer) clearInterval(this.pruneTimer)
		this.pruneTimer = null
	}

	private handleChange = ({ added, updated, removed }: AwarenessChanges) => {
		const own = this.awareness.clientID
		if ([...added, ...updated, ...removed].every((id) => id === own)) return
		this.stale = true
		this.cancelFrame ??= this.scheduleFrame(this.onFrame)
	}

	private onFrame = () => {
		this.cancelFrame = null
		this.notifyPeers()
	}

	/** Meldet die aktuelle Peer-Liste, falls sie sich seit der letzten Meldung geändert hat. */
	private notifyPeers() {
		this.cancelFrame?.()
		this.cancelFrame = null
		if (this.destroyed) return
		const peers = this.getPeers()
		if (peers === this.notified) return
		this.notified = peers
		for (const listener of this.listeners) listener(peers)
	}

	private computePeers(): Peer[] {
		const now = this.now()
		const peers: Peer[] = []
		const seen = new Set<number>()
		for (const [clientId, state] of this.awareness.getStates()) {
			if (clientId === this.awareness.clientID) continue
			const user = state.user as Record<string, unknown> | undefined
			if (!user || typeof user.id !== 'string' || user.id === '') continue
			if (user.id === this.myUserId) continue
			seen.add(clientId)

			const peer: Peer = {
				clientId,
				user: {
					id: user.id,
					name: typeof user.name === 'string' ? user.name : '',
					color: colorForUser(user.id),
				},
				pageId: typeof state.pageId === 'string' ? state.pageId : DEFAULT_PAGE_ID,
			}
			const cursor = asVec(state.cursor)
			if (cursor) peer.cursor = cursor
			const viewport = asBox(state.viewport)
			if (viewport) peer.viewport = viewport
			const laser = this.localLaser(clientId, asLaserPoints(state.laser), now)
			if (laser.length > 0) peer.laser = { points: laser }
			const editing = asShapeId(state.editing)
			if (editing) peer.editing = editing
			peers.push(peer)
		}
		for (const id of this.laserClocks.keys()) if (!seen.has(id)) this.laserClocks.delete(id)
		return peers
	}

	/**
	 * Laser-Zeitstempel des Senders → eigene Uhr: Der neueste Punkt gilt als
	 * „jetzt empfangen“, ältere entsprechend früher. Uhrenabweichung zwischen
	 * Rechnern spielt so keine Rolle.
	 */
	private localLaser(clientId: number, points: LaserPoint[], now: number): LaserPoint[] {
		if (points.length === 0) {
			this.laserClocks.delete(clientId)
			return []
		}
		const newestT = Math.max(...points.map((p) => p.t))
		let clock = this.laserClocks.get(clientId)
		if (!clock || clock.newestT !== newestT) {
			clock = { newestT, receivedAt: now }
			this.laserClocks.set(clientId, clock)
		}
		const offset = clock.receivedAt - clock.newestT
		return pruneLaserPoints(
			points.map((p) => ({ x: p.x, y: p.y, t: p.t + offset })),
			now,
		)
	}
}
