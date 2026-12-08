import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import {
	DEFAULT_TIMER,
	KursReadOnlyError,
	KursState,
	normalizeTimer,
	timerExpired,
	timerPaused,
	timerRemainingMs,
	timerStarted,
	timerWithDuration,
	type TimerState,
} from './kurs'
import { serverClock } from './server-clock'

const MIN = 60_000

afterEach(() => {
	vi.restoreAllMocks()
})

function syncDocs(a: Y.Doc, b: Y.Doc) {
	Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
	Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
}

describe('Timer-Übergänge', () => {
	const t0 = 1_000_000

	it('Default: 5 Minuten, steht', () => {
		expect(timerRemainingMs(DEFAULT_TIMER, t0)).toBe(5 * MIN)
	})

	it('Dauer setzen, starten, pausieren, fortsetzen', () => {
		const set = timerWithDuration(DEFAULT_TIMER, 2 * MIN, false, t0)
		expect(set).toMatchObject({ durationMs: 2 * MIN, running: false, remainingMs: 0 })

		const started = timerStarted(set, t0)!
		expect(started).toMatchObject({ running: true, endsAt: t0 + 2 * MIN })
		expect(timerRemainingMs(started, t0 + 30_000)).toBe(90_000)

		const paused = timerPaused(started, t0 + 30_000)!
		expect(paused).toMatchObject({ running: false, endsAt: 0, remainingMs: 90_000 })
		expect(timerRemainingMs(paused, t0 + 999_999)).toBe(90_000)

		const resumed = timerStarted(paused, t0 + 60_000)!
		expect(resumed.endsAt).toBe(t0 + 60_000 + 90_000)
	})

	it('setTimer mit Start läuft sofort, alarmAt bleibt', () => {
		const before: TimerState = { ...DEFAULT_TIMER, alarmAt: 42 }
		expect(timerWithDuration(before, MIN, true, t0)).toEqual({
			durationMs: MIN,
			running: true,
			endsAt: t0 + MIN,
			remainingMs: 0,
			alarmAt: 42,
		})
	})

	it('Ablauf: stoppt, volle Dauer, alarmAt = Endzeit (gleicher Wert auf allen Staff-Clients)', () => {
		const running = timerWithDuration(DEFAULT_TIMER, MIN, true, t0)
		expect(timerExpired(running, t0 + MIN - 1)).toBeNull()
		const expired = timerExpired(running, t0 + MIN + 500)!
		expect(expired).toEqual({
			durationMs: MIN,
			running: false,
			endsAt: 0,
			remainingMs: 0,
			alarmAt: t0 + MIN,
		})
		expect(timerRemainingMs(expired, t0 + 2 * MIN)).toBe(MIN)
	})

	it('Starten/Pausieren ohne Wirkung → null', () => {
		expect(timerPaused(DEFAULT_TIMER, t0)).toBeNull()
		const running = timerStarted(DEFAULT_TIMER, t0)!
		expect(timerStarted(running, t0)).toBeNull()
		expect(timerStarted({ ...DEFAULT_TIMER, durationMs: 0 }, t0)).toBeNull()
	})

	it('normalizeTimer ergänzt fehlende und kaputte Felder', () => {
		expect(normalizeTimer(undefined)).toEqual(DEFAULT_TIMER)
		expect(normalizeTimer({ running: 'ja', endsAt: 5, durationMs: Number.NaN })).toEqual({
			...DEFAULT_TIMER,
			endsAt: 5,
		})
	})
})

describe('KursState', () => {
	const writable = () => new KursState(new Y.Doc(), { readOnly: false })

	it('blendet Frames aus und ein', () => {
		const kurs = writable()
		kurs.setHidden('frame:a', true)
		kurs.setHiddenMany(['frame:b', 'frame:c'], true)
		expect(kurs.isHidden('frame:a')).toBe(true)
		expect(kurs.getHiddenIds().sort()).toEqual(['frame:a', 'frame:b', 'frame:c'])
		kurs.setHiddenMany(['frame:a', 'frame:b'], false)
		expect(kurs.getHiddenIds()).toEqual(['frame:c'])
		expect(kurs.doc.getMap('hidden').toJSON()).toEqual({ 'frame:c': true })
	})

	it('subscribeHidden meldet die geänderten IDs je Transaktion', () => {
		const kurs = writable()
		const calls: string[][] = []
		const off = kurs.subscribeHidden((ids) => calls.push([...ids].sort()))
		kurs.setHiddenMany(['frame:a', 'frame:b'], true)
		kurs.setHidden('frame:a', false)
		off()
		kurs.setHidden('frame:z', true)
		expect(calls).toEqual([['frame:a', 'frame:b'], ['frame:a']])
	})

	it('Timer und followUserId landen in session', () => {
		const kurs = writable()
		let calls = 0
		kurs.subscribeSession(() => calls++)
		kurs.setTimer(2 * MIN, { start: true, now: 1000 })
		kurs.setFollowUserId('trainer-id')
		expect(kurs.doc.getMap('session').toJSON()).toEqual({
			timer: {
				durationMs: 2 * MIN,
				running: true,
				endsAt: 1000 + 2 * MIN,
				remainingMs: 0,
				alarmAt: 0,
			},
			followUserId: 'trainer-id',
		})
		kurs.setFollowUserId(null)
		expect(kurs.getFollowUserId()).toBeNull()
		expect(calls).toBe(3)
	})

	it('toggleTimer und expireTimerIfDue', () => {
		const kurs = writable()
		kurs.setTimer(MIN, { now: 0 })
		kurs.toggleTimer(0)
		expect(kurs.getTimer().running).toBe(true)
		kurs.toggleTimer(20_000)
		expect(kurs.getTimer()).toMatchObject({ running: false, remainingMs: 40_000 })
		kurs.toggleTimer(30_000)
		expect(kurs.expireTimerIfDue(69_999)).toBe(false)
		expect(kurs.expireTimerIfDue(70_000)).toBe(true)
		expect(kurs.getTimer()).toMatchObject({ running: false, alarmAt: 70_000 })
	})

	it('ohne `now` gilt die korrigierte Uhr (Serverzeit), nicht die Geräteuhr', () => {
		const server = 90_000_000
		vi.spyOn(serverClock, 'now').mockReturnValue(server)
		const kurs = writable()
		kurs.setTimer(MIN, { start: true })
		expect(kurs.getTimer().endsAt).toBe(server + MIN)
		expect(timerRemainingMs(kurs.getTimer())).toBe(MIN)
		kurs.toggleTimer()
		expect(kurs.getTimer()).toMatchObject({ running: false, remainingMs: MIN })
		kurs.toggleTimer()
		vi.spyOn(serverClock, 'now').mockReturnValue(server + MIN)
		expect(kurs.expireTimerIfDue()).toBe(true)
		expect(kurs.getTimer().alarmAt).toBe(server + MIN)
	})

	it('schreibgeschützt: wirft, ohne das Dokument zu ändern', () => {
		const kurs = new KursState(new Y.Doc())
		expect(kurs.readOnly).toBe(true)
		expect(() => kurs.setHidden('frame:a', true)).toThrow(KursReadOnlyError)
		expect(() => kurs.setTimer(MIN)).toThrow(KursReadOnlyError)
		expect(() => kurs.setFollowUserId('x')).toThrow(KursReadOnlyError)
		expect(() => kurs.toggleTimer()).toThrow(KursReadOnlyError)
		expect(Y.encodeStateVector(kurs.doc)).toEqual(Y.encodeStateVector(new Y.Doc()))
		kurs.setReadOnly(false)
		kurs.setHidden('frame:a', true)
		expect(kurs.isHidden('frame:a')).toBe(true)
	})

	it('Lesen geht auch schreibgeschützt (Zustand eines anderen Clients)', () => {
		const trainer = writable()
		const tn = new KursState(new Y.Doc())
		trainer.setHidden('frame:a', true)
		trainer.setTimer(MIN, { start: true, now: 5 })
		syncDocs(trainer.doc, tn.doc)
		expect(tn.isHidden('frame:a')).toBe(true)
		expect(tn.getTimer()).toEqual(trainer.getTimer())
	})

	describe('Quiz', () => {
		const KEY = 'frame:lokal-quiz-n8n#1'
		const steuerung = {
			lauf: 'Xy3kP0aQ9bR_',
			hash: '0a1b2c3d4e5f',
			anzahl: 6,
			phase: 'frage' as const,
			frage: 2,
		}

		it('setQuiz schreibt einen Wert, getQuiz liest ihn', () => {
			const kurs = writable()
			expect(kurs.getQuiz(KEY)).toBeNull()
			kurs.setQuiz(KEY, steuerung)
			expect(kurs.getQuiz(KEY)).toEqual(steuerung)
			expect(kurs.doc.getMap('quiz').get(KEY)).toEqual(steuerung)
			expect(kurs.getQuizSchluessel()).toEqual([KEY])
		})

		it('ungültiger Wert gilt als nicht vorhanden', () => {
			const kurs = writable()
			kurs.doc.getMap('quiz').set(KEY, { ...steuerung, phase: 'foo' })
			expect(kurs.getQuiz(KEY)).toBeNull()
		})

		it('getQuizStand liest die Summe des Servers', () => {
			const kurs = writable()
			expect(kurs.getQuizStand(KEY)).toBeNull()
			kurs.doc.getMap('quizStand').set(KEY, {
				lauf: steuerung.lauf,
				hash: steuerung.hash,
				frage: 2,
				antworten: 3,
				verteilung: null,
			})
			expect(kurs.getQuizStand(KEY)).toMatchObject({ frage: 2, antworten: 3, verteilung: null })
		})

		it('schreibgeschützt wirft KursReadOnlyError', () => {
			const kurs = new KursState(new Y.Doc())
			expect(() => kurs.setQuiz(KEY, steuerung)).toThrow(KursReadOnlyError)
			expect(Y.encodeStateVector(kurs.doc)).toEqual(Y.encodeStateVector(new Y.Doc()))
		})

		it('subscribeQuiz meldet Änderungen in beiden Maps, bis abgemeldet', () => {
			const kurs = writable()
			const calls: string[][] = []
			const off = kurs.subscribeQuiz((keys) => calls.push([...keys].sort()))
			kurs.setQuiz(KEY, steuerung)
			kurs.doc.getMap('quizStand').set('frame:x#2', { irgendwas: 1 })
			off()
			kurs.setQuiz('frame:y#1', steuerung)
			expect(calls).toEqual([[KEY], ['frame:x#2']])
		})
	})
})
