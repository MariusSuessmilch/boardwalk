// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	CLOCK_MAX_RTT_MS,
	CLOCK_REMEASURE_MS,
	CLOCK_RETRY_MS,
	ServerClock,
	clockSample,
} from './server-clock'

/**
 * Simuliertes Netz: Die Geräteuhr steht `skewMs` neben der Serveruhr; jede Anfrage braucht `up` ms hin und `down` ms
 * zurück. Der Server antwortet mit seiner Zeit beim Eintreffen der Anfrage.
 */
function fakeNet(skewMs: number, legs: [up: number, down: number][]) {
	const device = { t: 1_000_000 }
	let i = 0
	const fetchTime = vi.fn(async () => {
		const [up, down] = legs[Math.min(i++, legs.length - 1)]
		device.t += up
		const server = device.t - skewMs
		device.t += down
		return server
	})
	return { device, fetchTime, deviceNow: () => device.t }
}

afterEach(() => {
	vi.useRealTimers()
})

describe('clockSample', () => {
	it('Versatz = Serverzeit minus Mitte der Anfrage, Laufzeit = Antwortzeit', () => {
		expect(clockSample(1000, 5_000_120, 1240)).toEqual({ offsetMs: 4_999_000, rttMs: 240 })
	})
})

describe('ServerClock.measure', () => {
	it('Gerät geht 3 min vor: korrigiertes Jetzt trifft die Serverzeit bis auf die halbe Laufzeit', async () => {
		const net = fakeNet(3 * 60_000, [[40, 40]])
		const clock = new ServerClock(net)
		expect(await clock.measure()).toBe(true)
		expect(clock.offsetMs).toBe(-3 * 60_000)
		expect(clock.now()).toBe(net.device.t - 3 * 60_000)
	})

	it('nimmt die schnellste von drei Anfragen (die erste baut oft noch die Verbindung auf)', async () => {
		// erste Anfrage: 300 ms Verbindungsaufbau vor dem Server, dann symmetrisch 20/20
		const net = fakeNet(-90_000, [
			[320, 20],
			[20, 20],
			[25, 25],
		])
		const clock = new ServerClock(net)
		expect(await clock.measure()).toBe(true)
		expect(net.fetchTime).toHaveBeenCalledTimes(3)
		expect(clock.offsetMs).toBe(90_000)
	})

	it('unsymmetrische Laufzeit: Fehler höchstens die halbe Antwortzeit', async () => {
		const net = fakeNet(0, [[150, 10]])
		const clock = new ServerClock(net)
		await clock.measure()
		expect(Math.abs(clock.offsetMs!)).toBeLessThanOrEqual(80)
	})

	it(`Antworten über ${CLOCK_MAX_RTT_MS} ms zählen nicht`, async () => {
		const net = fakeNet(60_000, [[1500, 1500]])
		const clock = new ServerClock(net)
		expect(await clock.measure()).toBe(false)
		expect(clock.offsetMs).toBeNull()
	})

	it('Rückfall ohne Messung: Netzfehler → Geräteuhr, kein Absturz', async () => {
		const deviceNow = () => 42_000
		const clock = new ServerClock({
			deviceNow,
			fetchTime: () => Promise.reject(new TypeError('Failed to fetch')),
		})
		expect(clock.now()).toBe(42_000)
		expect(await clock.measure()).toBe(false)
		expect(clock.offsetMs).toBeNull()
		expect(clock.now()).toBe(42_000)
	})

	it('scheitert eine spätere Messung, bleibt der zuletzt gemessene Versatz', async () => {
		const net = fakeNet(5000, [[30, 30]])
		let down = false
		const clock = new ServerClock({
			deviceNow: net.deviceNow,
			fetchTime: () => (down ? Promise.reject(new Error('502')) : net.fetchTime()),
		})
		await clock.measure()
		down = true
		expect(await clock.measure()).toBe(false)
		expect(clock.offsetMs).toBe(-5000)
	})

	it('gleichzeitige Aufrufe teilen sich eine Messung', async () => {
		const net = fakeNet(0, [[10, 10]])
		const clock = new ServerClock(net)
		const [a, b] = await Promise.all([clock.measure(), clock.measure()])
		expect(a && b).toBe(true)
		expect(net.fetchTime).toHaveBeenCalledTimes(3)
	})
})

describe('ServerClock.watch', () => {
	it('misst sofort, dann in größeren Abständen; nach einem Fehlschlag früher; nach „online“ sofort', async () => {
		vi.useFakeTimers()
		let fail = false
		const fetchTime = vi.fn(() =>
			fail ? Promise.reject(new Error('offline')) : Promise.resolve(0),
		)
		const clock = new ServerClock({ fetchTime, deviceNow: () => 0 })
		const stop = clock.watch()
		await vi.advanceTimersByTimeAsync(0)
		expect(fetchTime).toHaveBeenCalledTimes(3)

		await vi.advanceTimersByTimeAsync(CLOCK_REMEASURE_MS - 1)
		expect(fetchTime).toHaveBeenCalledTimes(3)
		await vi.advanceTimersByTimeAsync(1)
		expect(fetchTime).toHaveBeenCalledTimes(6)

		// Netz weg: nächste Messung scheitert, neuer Versuch nach CLOCK_RETRY_MS (statt erst nach 10 min)
		fail = true
		await vi.advanceTimersByTimeAsync(CLOCK_REMEASURE_MS)
		expect(fetchTime).toHaveBeenCalledTimes(9)
		fail = false
		await vi.advanceTimersByTimeAsync(CLOCK_RETRY_MS)
		expect(fetchTime).toHaveBeenCalledTimes(12)

		// Gerät wieder online: sofort neu messen
		window.dispatchEvent(new Event('online'))
		await vi.advanceTimersByTimeAsync(0)
		expect(fetchTime).toHaveBeenCalledTimes(15)

		stop()
		window.dispatchEvent(new Event('online'))
		await vi.advanceTimersByTimeAsync(2 * CLOCK_REMEASURE_MS)
		expect(fetchTime).toHaveBeenCalledTimes(15)
	})

	it('wiederholte Fehlschläge: Abstand wächst bis zum normalen Abstand', async () => {
		vi.useFakeTimers()
		const fetchTime = vi.fn(() => Promise.reject(new Error('kein Server')))
		const clock = new ServerClock({ fetchTime, deviceNow: () => 0 })
		const stop = clock.watch()
		await vi.advanceTimersByTimeAsync(0)
		const runs = () => fetchTime.mock.calls.length / 3
		expect(runs()).toBe(1)
		await vi.advanceTimersByTimeAsync(CLOCK_RETRY_MS)
		expect(runs()).toBe(2)
		await vi.advanceTimersByTimeAsync(CLOCK_RETRY_MS)
		expect(runs()).toBe(2)
		await vi.advanceTimersByTimeAsync(CLOCK_RETRY_MS)
		expect(runs()).toBe(3)
		// nie seltener als der normale Abstand
		await vi.advanceTimersByTimeAsync(10 * CLOCK_REMEASURE_MS)
		const before = runs()
		await vi.advanceTimersByTimeAsync(CLOCK_REMEASURE_MS)
		expect(runs()).toBe(before + 1)
		stop()
	})
})
