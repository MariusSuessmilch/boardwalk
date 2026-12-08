import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	PRESENCE_COLORS,
	Presence,
	colorForUser,
	pruneLaserPoints,
	type AwarenessChanges,
	type PresenceAwareness,
} from './presence'

/** Minimale Awareness: lokale States + von außen gesetzte Peers. */
class FakeAwareness implements PresenceAwareness {
	readonly clientID = 1
	readonly sent: Record<string, unknown>[] = []
	private readonly states = new Map<number, Record<string, unknown>>()
	private readonly listeners = new Set<(c: AwarenessChanges, o: unknown) => void>()

	getLocalState() {
		return this.states.get(this.clientID) ?? null
	}
	setLocalState(state: Record<string, unknown> | null) {
		if (state) this.states.set(this.clientID, state)
		else this.states.delete(this.clientID)
		if (state) this.sent.push(structuredClone(state))
		this.emit({ added: [], updated: [this.clientID], removed: [] })
	}
	getStates() {
		return this.states
	}
	on(_: 'change', listener: (c: AwarenessChanges, o: unknown) => void) {
		this.listeners.add(listener)
	}
	off(_: 'change', listener: (c: AwarenessChanges, o: unknown) => void) {
		this.listeners.delete(listener)
	}
	setPeer(clientId: number, state: Record<string, unknown> | null) {
		if (state) this.states.set(clientId, state)
		else this.states.delete(clientId)
		this.emit({ added: [], updated: [clientId], removed: [] })
	}
	private emit(changes: AwarenessChanges) {
		for (const l of this.listeners) l(changes, 'test')
	}
}

let clock = 0
const now = () => clock

beforeEach(() => {
	vi.useFakeTimers()
	clock = 10_000
})
afterEach(() => vi.useRealTimers())

function advance(ms: number) {
	clock += ms
	vi.advanceTimersByTime(ms)
}

describe('colorForUser', () => {
	it('deterministisch und aus der Palette', () => {
		expect(colorForUser('abc')).toBe(colorForUser('abc'))
		expect(PRESENCE_COLORS).toContain(colorForUser('abc'))
		const colors = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(colorForUser))
		expect(colors.size).toBeGreaterThan(3)
	})
})

describe('Presence – eigener Zustand', () => {
	it('sendet beim Start pageId, nach setUser die Identität (ohne Farbe, die rechnet der Empfänger)', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		expect(aw.sent.at(-1)).toEqual({ pageId: 'page:automation' })
		p.setUser({ id: 'u1', name: 'Anna' })
		expect(aw.sent.at(-1)).toEqual({
			pageId: 'page:automation',
			user: { id: 'u1', name: 'Anna' },
		})
	})

	it('Cursor: ganze Board-Einheiten, neu erst ab 2 Bildschirm-px Bewegung (Zoom)', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		p.setZoom(0.5) // 2 px = 4 Einheiten
		advance(100)
		p.setCursor({ x: 10.4, y: 20.6 })
		expect(aw.sent.at(-1)!.cursor).toEqual({ x: 10, y: 21 })
		const count = aw.sent.length
		advance(100)
		p.setCursor({ x: 12.9, y: 21 }) // 3 Einheiten = 1,5 px
		advance(100)
		expect(aw.sent.length).toBe(count)
		p.setCursor({ x: 14.2, y: 21 }) // 4 Einheiten = 2 px
		expect(aw.sent.length).toBe(count + 1)
		expect(aw.sent.at(-1)!.cursor).toEqual({ x: 14, y: 21 })
		// Bei Zoom 4 reicht eine halbe Einheit; gerundet wird trotzdem auf ganze.
		p.setZoom(4)
		advance(100)
		p.setCursor({ x: 15, y: 21 })
		expect(aw.sent.at(-1)!.cursor).toEqual({ x: 15, y: 21 })
		// Verlassen des Boards geht immer raus.
		advance(100)
		p.setCursor(null)
		expect(aw.sent.at(-1)!.cursor).toBeUndefined()
	})

	it('drosselt Cursor auf 30 Hz und sendet den letzten Stand nach', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		advance(100)
		const before = aw.sent.length
		p.setCursor({ x: 0, y: 0 }) // sofort (letzter Versand lange her)
		for (let i = 1; i <= 10; i++) {
			advance(2)
			p.setCursor({ x: i, y: i })
		}
		expect(aw.sent.length).toBe(before + 1)
		advance(40)
		expect(aw.sent.length).toBe(before + 2)
		expect(aw.sent.at(-1)!.cursor).toEqual({ x: 10, y: 10 })

		// 1 s Dauerbewegung (alle 5 ms) → höchstens ~31 Nachrichten
		const start = aw.sent.length
		for (let i = 0; i < 200; i++) {
			advance(5)
			p.setCursor({ x: i, y: 0 })
		}
		expect(aw.sent.length - start).toBeLessThanOrEqual(31)
		p.setCursor(null)
		advance(50)
		expect(aw.sent.at(-1)!.cursor).toBeUndefined()
	})

	it('Laser: Punkte älter als 1 s fallen raus, Spur leert sich von selbst', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		p.addLaserPoint({ x: 0, y: 0 })
		advance(600)
		p.addLaserPoint({ x: 1, y: 1 })
		advance(500)
		p.addLaserPoint({ x: 2, y: 2 })
		expect(p.getLocal().laser!.points.map((pt) => pt.x)).toEqual([1, 2])
		advance(50)
		expect((aw.sent.at(-1)!.laser as { points: unknown[] }).points).toHaveLength(2)
		advance(1100)
		expect(p.getLocal().laser).toBeUndefined()
		expect(aw.sent.at(-1)!.laser).toBeUndefined()
	})

	it('Laser: höchstens ein Punkt je 16 ms, die Spitze wandert mit', () => {
		const p = new Presence(new FakeAwareness(), { now })
		for (let i = 0; i < 10; i++) {
			p.addLaserPoint({ x: i, y: 0 })
			advance(4)
		}
		const xs = p.getLocal().laser!.points.map((pt) => pt.x)
		expect(xs[0]).toBe(0)
		expect(xs.at(-1)).toBe(9)
		expect(xs.length).toBeLessThanOrEqual(4)
	})

	it('publish: false sendet nur den leeren State {}, Setter senden nichts', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now, publish: false })
		expect(aw.sent).toEqual([{}])
		p.setUser({ id: 'u1', name: 'Export' })
		p.setPageId('page:anders')
		p.setCursor({ x: 1, y: 2 })
		p.setViewport({ x: 0, y: 0, w: 10, h: 10 })
		p.addLaserPoint({ x: 0, y: 0 })
		p.flush()
		advance(1200)
		expect(aw.sent).toEqual([{}])
		expect(aw.getLocalState()).toEqual({})
		p.destroy()
	})

	it('Bearbeitungssperre: editing geht sofort raus (ohne Drosselung), null entfernt das Feld', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		p.setCursor({ x: 1, y: 1 })
		const count = aw.sent.length
		p.setEditing('shape:a')
		expect(aw.sent.length).toBe(count + 1)
		expect(aw.sent.at(-1)!.editing).toBe('shape:a')
		expect(p.getLocal().editing).toBe('shape:a')
		// unverändert: nichts Neues
		p.setEditing('shape:a')
		expect(aw.sent.length).toBe(count + 1)
		p.setEditing(null)
		expect(aw.sent.length).toBe(count + 2)
		expect(aw.sent.at(-1)).not.toHaveProperty('editing')
		expect(p.getLocal().editing).toBeUndefined()
	})

	it('pruneLaserPoints', () => {
		const pts = [
			{ x: 0, y: 0, t: 0 },
			{ x: 1, y: 1, t: 500 },
		]
		expect(pruneLaserPoints(pts, 1200)).toEqual([{ x: 1, y: 1, t: 500 }])
	})
})

describe('Presence – Peers', () => {
	it('liefert andere Nutzer mit Farbe aus der ID, ohne sich selbst und eigene Tabs', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		p.setUser({ id: 'me', name: 'Ich' })
		const seen: number[][] = []
		p.subscribePeers((peers) => seen.push(peers.map((x) => x.clientId)))

		aw.setPeer(2, {
			user: { id: 'u2', name: 'Bea', color: '#000000' },
			pageId: 'page:automation',
			cursor: { x: 5, y: 6 },
			viewport: { x: 0, y: 0, w: 100, h: 50 },
		})
		aw.setPeer(3, { user: { id: 'me', name: 'Ich' }, pageId: 'page:automation' }) // eigener 2. Tab
		aw.setPeer(4, {}) // ohne Presence (z. B. Export)
		aw.setPeer(5, { user: { id: 'u5', name: 'Kai' }, cursor: { x: 'kaputt' }, viewport: { w: 0 } })

		// Lesen ist sofort aktuell, gemeldet wird gebündelt einmal je Bild.
		expect(seen.length).toBe(0)
		const peers = p.getPeers()
		expect(peers.map((x) => x.clientId)).toEqual([2, 5])
		expect(peers[0]).toEqual({
			clientId: 2,
			user: { id: 'u2', name: 'Bea', color: colorForUser('u2') },
			pageId: 'page:automation',
			cursor: { x: 5, y: 6 },
			viewport: { x: 0, y: 0, w: 100, h: 50 },
		})
		expect(peers[1]).toEqual({
			clientId: 5,
			user: { id: 'u5', name: 'Kai', color: colorForUser('u5') },
			pageId: 'page:automation',
		})
		advance(20)
		expect(seen).toEqual([[2, 5]])
		expect(p.getPeers()).toBe(peers)

		// eigene Änderungen lösen keine Peer-Benachrichtigung aus
		p.setPageId('page:anders')
		advance(20)
		expect(seen.length).toBe(1)
	})

	it('viele Awareness-Meldungen in einem Bild → eine Peer-Meldung', () => {
		const aw = new FakeAwareness()
		const frames: (() => void)[] = []
		const p = new Presence(aw, {
			now,
			scheduleFrame: (cb) => {
				frames.push(cb)
				return () => {
					if (frames.includes(cb)) frames.splice(frames.indexOf(cb), 1)
				}
			},
		})
		const seen: number[] = []
		p.subscribePeers((peers) => seen.push(peers[0]?.cursor?.x ?? -1))
		for (let i = 0; i < 19; i++) {
			aw.setPeer(2, { user: { id: 'u2', name: 'Bea' }, cursor: { x: i, y: 0 } })
		}
		expect(frames).toHaveLength(1)
		expect(seen).toEqual([])
		frames.shift()!()
		expect(seen).toEqual([18])
		// nichts Neues → keine Meldung, kein neues Bild
		expect(frames).toHaveLength(0)
		p.destroy()
	})

	it('Laser der Peers: Zeitstempel auf die eigene Uhr, älter als 1 s fällt raus', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		// Sender-Uhr liegt eine Stunde zurück; die Spur ist trotzdem frisch.
		const senderNow = clock - 3_600_000
		aw.setPeer(2, {
			user: { id: 'u2', name: 'Tina' },
			laser: {
				points: [
					{ x: 0, y: 0, t: senderNow - 1500 },
					{ x: 1, y: 1, t: senderNow - 400 },
					{ x: 2, y: 2, t: senderNow },
				],
			},
		})
		const pts = p.getPeers()[0].laser!.points
		expect(pts.map((pt) => pt.x)).toEqual([1, 2])
		expect(pts.map((pt) => pt.t)).toEqual([clock - 400, clock])
		expect(pruneLaserPoints(pts, clock + 700)).toEqual([{ x: 2, y: 2, t: clock }])
	})

	it('editing der Peers: nur nicht leere Zeichenketten', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		aw.setPeer(2, { user: { id: 'u2', name: 'Bea' }, editing: 'shape:a' })
		aw.setPeer(3, { user: { id: 'u3', name: 'Kai' }, editing: 42 })
		aw.setPeer(4, { user: { id: 'u4', name: 'Tina' }, editing: '' })
		const peers = p.getPeers()
		expect(peers.map((x) => x.editing)).toEqual(['shape:a', undefined, undefined])
		expect(peers[1]).not.toHaveProperty('editing')
	})

	it('destroy meldet sich ab', () => {
		const aw = new FakeAwareness()
		const p = new Presence(aw, { now })
		const cb = vi.fn()
		p.subscribePeers(cb)
		p.destroy()
		aw.setPeer(2, { user: { id: 'u2', name: 'x' } })
		expect(cb).not.toHaveBeenCalled()
	})
})
