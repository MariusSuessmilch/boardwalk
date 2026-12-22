import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { getViewportPageBounds } from '../../core'
import {
	DEFAULT_TIMER,
	type FollowController,
	type FollowState,
	type KursState,
	type Peer,
	type Presence,
	type PresenceUser,
	type TimerState,
} from '../../sync'
import type { CameraController } from '../camera-controller'
import { countViewers } from './viewers'
import { locale } from '../../../i18n'

/**
 * Lesende Hooks auf Kurs-Zustand und Presence. Alle über useSyncExternalStore mit Schnappschüssen, die nur bei
 * echter Änderung eine neue Referenz bekommen (Presence meldet mit 30 Hz, die Anzeige rendert trotzdem selten).
 */

interface Store<T> {
	subscribe: (listener: () => void) => () => void
	get: () => T
}

const noop = () => {}
const EMPTY_SET: ReadonlySet<string> = new Set()

function hiddenStore(kurs: KursState | null): Store<ReadonlySet<string>> {
	let snapshot = EMPTY_SET
	return {
		subscribe: (listener) => (kurs ? kurs.subscribeHidden(() => listener()) : noop),
		get: () => {
			if (!kurs) return EMPTY_SET
			const ids = kurs.getHiddenIds()
			if (ids.length === snapshot.size && ids.every((id) => snapshot.has(id))) return snapshot
			snapshot = new Set(ids)
			return snapshot
		},
	}
}

/** Ausgeblendete Frame-IDs. */
export function useHiddenSet(kurs: KursState | null): ReadonlySet<string> {
	const store = useMemo(() => hiddenStore(kurs), [kurs])
	return useSyncExternalStore(store.subscribe, store.get)
}

export interface SessionSnapshot {
	timer: TimerState
	followUserId: string | null
}

const EMPTY_SESSION: SessionSnapshot = { timer: DEFAULT_TIMER, followUserId: null }

const sameTimer = (a: TimerState, b: TimerState) =>
	a.durationMs === b.durationMs &&
	a.running === b.running &&
	a.endsAt === b.endsAt &&
	a.remainingMs === b.remainingMs &&
	a.alarmAt === b.alarmAt

function sessionStore(kurs: KursState | null): Store<SessionSnapshot> {
	let snapshot = EMPTY_SESSION
	return {
		subscribe: (listener) => (kurs ? kurs.subscribeSession(listener) : noop),
		get: () => {
			if (!kurs) return EMPTY_SESSION
			const timer = kurs.getTimer()
			const followUserId = kurs.getFollowUserId()
			if (sameTimer(snapshot.timer, timer) && snapshot.followUserId === followUserId)
				return snapshot
			snapshot = { timer, followUserId }
			return snapshot
		},
	}
}

/** Timer und `followUserId` aus `session`. */
export function useSession(kurs: KursState | null): SessionSnapshot {
	const store = useMemo(() => sessionStore(kurs), [kurs])
	return useSyncExternalStore(store.subscribe, store.get)
}

/** Anwesende Personen (ohne mich), je Nutzer einmal (mehrere Tabs), nach Name sortiert. */
export function peopleOf(peers: readonly Peer[]): PresenceUser[] {
	const byId = new Map<string, PresenceUser>()
	for (const peer of peers) if (!byId.has(peer.user.id)) byId.set(peer.user.id, peer.user)
	return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, locale))
}

const NO_PEOPLE: readonly PresenceUser[] = []
const peopleKey = (people: readonly PresenceUser[]) =>
	people.map((p) => `${p.id}\u0000${p.name}`).join('\u0001')

function peopleStore(presence: Presence | null): Store<readonly PresenceUser[]> {
	let peers: readonly Peer[] | null = null
	let snapshot = NO_PEOPLE
	let key = ''
	return {
		subscribe: (listener) => (presence ? presence.subscribePeers(() => listener()) : noop),
		get: () => {
			const next = presence?.getPeers() ?? null
			if (next === peers) return snapshot
			peers = next
			const people = next ? peopleOf(next) : []
			const nextKey = peopleKey(people)
			if (nextKey !== key) {
				key = nextKey
				snapshot = people.length ? people : NO_PEOPLE
			}
			return snapshot
		},
	}
}

/** Personenliste aus der Presence; neu nur, wenn jemand kommt, geht oder umbenannt wird. */
export function usePeople(presence: Presence | null): readonly PresenceUser[] {
	const store = useMemo(() => peopleStore(presence), [presence])
	return useSyncExternalStore(store.subscribe, store.get)
}

const IDLE_FOLLOW: FollowState = { target: null, auto: false, optedOutOf: null }

export function useFollowState(follow: FollowController | null): FollowState {
	const subscribe = useCallback(
		(listener: () => void) => (follow ? follow.subscribe(listener) : noop),
		[follow],
	)
	return useSyncExternalStore(subscribe, () => follow?.getState() ?? IDLE_FOLLOW)
}

/**
 * Solange ich präsentiere (`active`): wie viele Anwesende gerade meine Ansicht sehen (`countViewers`). Rechnet neu,
 * wenn sich Peers oder meine Kamera bewegen; rendert nur, wenn sich die Zahl ändert.
 */
export function useViewerCount(
	presence: Presence | null,
	controller: CameraController,
	active: boolean,
): number {
	const subscribe = useCallback(
		(listener: () => void) => {
			if (!presence || !active) return noop
			const offPeers = presence.subscribePeers(() => listener())
			const offCamera = controller.subscribe(() => listener())
			return () => {
				offPeers()
				offCamera()
			}
		},
		[presence, controller, active],
	)
	return useSyncExternalStore(subscribe, () =>
		presence && active
			? countViewers(
					getViewportPageBounds(controller.camera, controller.viewport),
					presence.getLocal().pageId,
					presence.getPeers(),
				)
			: 0,
	)
}
