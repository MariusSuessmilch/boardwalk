// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Gefälschter AudioContext wie im Browser mit Autoplay-Sperre: startet `suspended`; `resume()` gelingt nur, wenn
 * `allowed()` stimmt (Nutzeraktion), sonst bleibt das Versprechen offen, bis `grant()` es später einlöst.
 */
class FakeAudioContext {
	static instances: FakeAudioContext[] = []
	static gesture = false
	state: AudioContextState = 'suspended'
	currentTime = 0
	destination = {}
	started: number[] = []
	private waiting: (() => void)[] = []

	constructor() {
		FakeAudioContext.instances.push(this)
	}

	resume(): Promise<void> {
		if (FakeAudioContext.gesture) {
			this.state = 'running'
			return Promise.resolve()
		}
		return new Promise((resolve) => this.waiting.push(resolve))
	}

	/** spätere Nutzeraktion: offene resume()-Aufrufe lösen jetzt ein */
	grant() {
		this.state = 'running'
		for (const resolve of this.waiting.splice(0)) resolve()
	}

	createOscillator() {
		const osc = {
			type: 'sine',
			frequency: { value: 0 },
			connect: () => {},
			start: () => this.started.push(osc.frequency.value),
			stop: () => {},
		}
		return osc
	}

	createGain() {
		return {
			gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
			connect: () => {},
		}
	}
}

/** Nutzeraktion wie im Browser: während des Ereignisses darf der Ton starten. */
function userAction(fire: () => void) {
	FakeAudioContext.gesture = true
	try {
		fire()
	} finally {
		FakeAudioContext.gesture = false
	}
}

beforeEach(() => {
	FakeAudioContext.instances = []
	FakeAudioContext.gesture = false
	vi.stubGlobal('AudioContext', FakeAudioContext)
	vi.resetModules()
})

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('Alarmton', () => {
	it('erste Nutzeraktion bereitet den Ton vor; der Alarm klingelt später ohne neue Aktion', async () => {
		const { playAlarm, prepareAlarmOnInteraction } = await import('./alarm')
		const stop = prepareAlarmOnInteraction()
		expect(FakeAudioContext.instances).toHaveLength(0)

		// Das Board hält Ereignisse an (stopPropagation); vorbereitet wird trotzdem (Capture am Fenster).
		const board = document.createElement('div')
		board.addEventListener('pointerdown', (e) => e.stopPropagation())
		board.addEventListener('click', (e) => e.stopPropagation())
		document.body.append(board)
		userAction(() => fireEvent.click(board))
		expect(FakeAudioContext.instances).toHaveLength(1)
		const ctx = FakeAudioContext.instances[0]
		expect(ctx.state).toBe('running')

		playAlarm()
		expect(ctx.started).toEqual([660, 880, 1100])
		// derselbe AudioContext für jeden weiteren Alarm
		playAlarm()
		expect(FakeAudioContext.instances).toHaveLength(1)
		expect(ctx.started).toHaveLength(6)
		stop()
		board.remove()
	})

	it('auch eine Taste zählt; nach dem Abmelden nicht mehr', async () => {
		const { prepareAlarmOnInteraction } = await import('./alarm')
		const stop = prepareAlarmOnInteraction()
		stop()
		userAction(() => fireEvent.keyDown(window, { key: 'a' }))
		expect(FakeAudioContext.instances).toHaveLength(0)
		const again = prepareAlarmOnInteraction()
		userAction(() => fireEvent.keyDown(window, { key: 'a' }))
		expect(FakeAudioContext.instances[0]?.state).toBe('running')
		again()
	})

	it('nie interagiert: kein Absturz, still, und kein verspäteter Ton beim nächsten Klick', async () => {
		vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
		const { ALARM_RESUME_MS, playAlarm } = await import('./alarm')
		expect(() => playAlarm()).not.toThrow()
		const ctx = FakeAudioContext.instances[0]
		await vi.advanceTimersByTimeAsync(0)
		expect(ctx.started).toEqual([])
		// Minuten später klickt die Person: der alte Alarm darf jetzt nicht nachklingen
		vi.advanceTimersByTime(ALARM_RESUME_MS + 1)
		ctx.grant()
		await vi.advanceTimersByTimeAsync(0)
		expect(ctx.started).toEqual([])
	})

	it('Fortsetzen gelingt rechtzeitig (z. B. Chrome nach früherer Aktion): Ton spielt', async () => {
		const { playAlarm } = await import('./alarm')
		playAlarm()
		const ctx = FakeAudioContext.instances[0]
		ctx.grant()
		await flush()
		expect(ctx.started).toEqual([660, 880, 1100])
	})

	it('ohne Web Audio: weder Vorbereiten noch Alarm werfen', async () => {
		vi.stubGlobal('AudioContext', undefined)
		const { playAlarm, prepareAlarmOnInteraction } = await import('./alarm')
		const stop = prepareAlarmOnInteraction()
		expect(() => userAction(() => fireEvent.click(document.body))).not.toThrow()
		expect(() => playAlarm()).not.toThrow()
		stop()
	})
})
