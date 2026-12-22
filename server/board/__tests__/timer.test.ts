/** The server ends the timer (timer.ts): on time, without any trainer connected, and only the one that runs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { endTimerOnTime } from '../timer.js'

const START = Date.parse('2026-12-22T10:00:00Z')
const running = (seconds: number) => ({
	durationMs: seconds * 1000,
	running: true,
	endsAt: Date.now() + seconds * 1000,
	remainingMs: 0,
	alarmAt: 0,
})

describe('endTimerOnTime', () => {
	let doc: Y.Doc
	const timer = () => doc.getMap('session').get('timer') as ReturnType<typeof running>
	const set = (value: unknown) => doc.getMap('session').set('timer', value)
	beforeEach(() => {
		vi.useFakeTimers({ now: START })
		doc = new Y.Doc()
	})
	afterEach(() => {
		doc.destroy()
		vi.useRealTimers()
	})

	it('ends a running timer at its time and sets the alarm', () => {
		endTimerOnTime(doc)
		set(running(60))
		vi.advanceTimersByTime(59_999)
		expect(timer().running).toBe(true)
		vi.advanceTimersByTime(1)
		expect(timer()).toMatchObject({ running: false, endsAt: 0, alarmAt: START + 60_000 })
	})
	it('follows a new timer and forgets the one it replaced', () => {
		endTimerOnTime(doc)
		set(running(10))
		vi.advanceTimersByTime(5000)
		set(running(60))
		vi.advanceTimersByTime(10_000)
		expect(timer().running).toBe(true)
		vi.advanceTimersByTime(50_000)
		expect(timer().alarmAt).toBe(START + 65_000)
	})
	it('leaves a paused timer alone', () => {
		endTimerOnTime(doc)
		set(running(10))
		set({ ...running(10), running: false, endsAt: 0, remainingMs: 7000 })
		vi.advanceTimersByTime(60_000)
		expect(timer().remainingMs).toBe(7000)
	})
	it('ends one that ran out while nobody was there, with its old time, so that nothing rings', () => {
		set({ ...running(10), endsAt: START - 3_600_000 })
		endTimerOnTime(doc)
		expect(timer()).toMatchObject({ running: false, alarmAt: START - 3_600_000 })
	})
	it('ignores broken values', () => {
		endTimerOnTime(doc)
		for (const value of [null, 'x', { running: true }, { running: true, endsAt: NaN }]) set(value)
		vi.advanceTimersByTime(60_000)
		expect(timer()).toMatchObject({ running: true })
	})
})
