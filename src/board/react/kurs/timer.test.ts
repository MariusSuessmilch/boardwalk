import { describe, expect, it } from 'vitest'
import { DEFAULT_TIMER, timerExpired, timerWithDuration, type TimerState } from '../../sync'
import { ServerClock } from '../../sync/server-clock'
import {
	ALARM_MAX_AGE_MS,
	AlarmWatcher,
	formatClock,
	isAlarmFresh,
	remainingSeconds,
	timerDisplay,
} from './timer'

const MIN = 60 * 1000

describe('Timer-Anzeige', () => {
	it('rundet die Restzeit auf ganze Sekunden auf, 00:00 erst am Ende', () => {
		expect(remainingSeconds(4200)).toBe(5)
		expect(remainingSeconds(5000)).toBe(5)
		expect(remainingSeconds(1)).toBe(1)
		expect(remainingSeconds(0)).toBe(0)
		expect(remainingSeconds(-300)).toBe(0)
	})

	it('formatiert mm:ss, auch über 99 Minuten', () => {
		expect(formatClock(0)).toBe('00:00')
		expect(formatClock(5 * 60 + 30)).toBe('05:30')
		expect(formatClock(125 * 60 + 7)).toBe('125:07')
	})

	it('läuft: alle Clients zeigen dieselbe Restzeit aus der absoluten Endzeit', () => {
		const now = 1_000_000
		const timer = timerWithDuration(DEFAULT_TIMER, 2 * MIN, true, now)
		const trainer = timerDisplay(timer, now + 10_400)
		const teilnehmer = timerDisplay(timer, now + 10_900)
		expect(trainer).toEqual({ seconds: 110, text: '01:50', running: true, flashing: false })
		expect(teilnehmer.text).toBe(trainer.text)
	})

	it('pausiert: gespeicherte Restzeit, sonst volle Dauer', () => {
		const paused: TimerState = { ...DEFAULT_TIMER, remainingMs: 61_000 }
		expect(timerDisplay(paused, 0).text).toBe('01:01')
		expect(timerDisplay(DEFAULT_TIMER, 0).text).toBe('05:00')
	})

	it('nach dem Alarm blinkt 00:00 statt der zurückgesetzten Dauer, solange er nicht neu läuft', () => {
		const now = 5_000
		const expired = timerExpired(timerWithDuration(DEFAULT_TIMER, 3000, true, 0), now)!
		expect(timerDisplay(expired, now, true)).toEqual({
			seconds: 0,
			text: '00:00',
			running: false,
			flashing: true,
		})
		expect(timerDisplay(expired, now, false).text).toBe('00:03')
		const restarted = timerWithDuration(expired, 3000, true, now)
		expect(timerDisplay(restarted, now, true).flashing).toBe(false)
	})
})

describe('AlarmWatcher', () => {
	it('kein Alarm vor dem ersten Abgleich und für einen beim Betreten schon gesetzten Wert', () => {
		const w = new AlarmWatcher()
		expect(w.check(1234)).toBe(false)
		w.arm(1234)
		expect(w.check(1234)).toBe(false)
	})

	it('Alarm genau einmal, wenn sich alarmAt nach dem Mount ändert', () => {
		const w = new AlarmWatcher()
		w.arm(0)
		expect(w.check(0)).toBe(false)
		expect(w.check(5000)).toBe(true)
		expect(w.check(5000)).toBe(false)
		expect(w.check(9000)).toBe(true)
	})

	it('Neuladen: neuer Watcher mit dem aktuellen Wert spielt nicht nach', () => {
		const reloaded = new AlarmWatcher()
		reloaded.arm(9000)
		expect(reloaded.check(9000)).toBe(false)
	})

	it('arm wirkt nur einmal (späterer Abgleich nach Reconnect setzt nicht zurück)', () => {
		const w = new AlarmWatcher()
		w.arm(100)
		w.arm(200)
		expect(w.check(200)).toBe(true)
	})

	it('Zurücksetzen auf 0 löst keinen Alarm aus', () => {
		const w = new AlarmWatcher()
		w.arm(5000)
		expect(w.check(0)).toBe(false)
	})
})

describe('isAlarmFresh', () => {
	it('nur Abläufe der letzten 10 s klingeln (Uhrabweichung nach vorn zählt als frisch)', () => {
		const now = 1_000_000
		expect(ALARM_MAX_AGE_MS).toBe(10_000)
		expect(isAlarmFresh(now, now)).toBe(true)
		expect(isAlarmFresh(now - 9_999, now)).toBe(true)
		expect(isAlarmFresh(now - 10_000, now)).toBe(false)
		expect(isAlarmFresh(now - 2 * 3600_000, now)).toBe(false)
		expect(isAlarmFresh(now + 3_000, now)).toBe(true)
	})
})

/**
 * Ein Gerät mit eigener (falscher) Uhr: `skewMs` > 0 geht vor. Misst seinen Versatz gegen die Serveruhr `server.t`
 * über ein Netz mit `rttMs` Antwortzeit (symmetrisch).
 */
async function geraet(server: { t: number }, skewMs: number, rttMs = 80) {
	const clock = new ServerClock({
		deviceNow: () => server.t + skewMs,
		fetchTime: async () => {
			server.t += rttMs / 2
			const at = server.t
			server.t += rttMs / 2
			return at
		},
	})
	await clock.measure()
	return clock
}

describe('Timer in Serverzeit (Geräte mit falsch gehender Uhr)', () => {
	it('zwei Geräte, Uhren 3 min vor und 2 min nach: beide zeigen dieselbe Restzeit', async () => {
		const server = { t: 50_000_000 }
		const trainer = await geraet(server, 3 * MIN, 120)
		const teilnehmer = await geraet(server, -2 * MIN, 60)
		// Trainer startet 10 min: korrigiertes Jetzt plus Dauer
		const timer = timerWithDuration(DEFAULT_TIMER, 10 * MIN, true, trainer.now())
		expect(Math.abs(timer.endsAt - (server.t + 10 * MIN))).toBeLessThan(1000)

		server.t += 4 * MIN + 30_000
		const a = timerDisplay(timer, trainer.now())
		const b = timerDisplay(timer, teilnehmer.now())
		expect(a.text).toBe('05:30')
		expect(b.text).toBe(a.text)
		// mit der eigenen Uhr stünden dort 02:30 und 07:30
		expect(timerDisplay(timer, server.t + 3 * MIN).text).not.toBe(a.text)
	})

	it('Alarmfrische: Uhr geht 30 s vor, der Ablauf klingelt trotzdem (gegen die eigene Uhr wäre er „alt“)', async () => {
		const server = { t: 80_000_000 }
		const vorgehend = await geraet(server, 30_000)
		const alarmAt = server.t // Staff schreibt den Ablauf zur Endzeit (Serverzeit)
		server.t += 300 // Nachricht unterwegs
		expect(isAlarmFresh(alarmAt, vorgehend.now())).toBe(true)
		expect(isAlarmFresh(alarmAt, server.t + 30_000)).toBe(false)
		// ein wirklich alter Ablauf bleibt still
		expect(isAlarmFresh(alarmAt - 2 * 3600_000, vorgehend.now())).toBe(false)
	})

	it('Rückfall ohne Messung: Geräteuhr wie bisher', async () => {
		const device = 7_000_000
		const clock = new ServerClock({
			deviceNow: () => device,
			fetchTime: () => Promise.reject(new TypeError('Failed to fetch')),
		})
		expect(await clock.measure()).toBe(false)
		const timer = timerWithDuration(DEFAULT_TIMER, 2 * MIN, true, clock.now())
		expect(timer.endsAt).toBe(device + 2 * MIN)
		expect(timerDisplay(timer, clock.now()).text).toBe('02:00')
	})
})
