import { describe, expect, it } from 'vitest'
import { getTimerEditResult, parseTimerInput } from './timer-input'

describe('parseTimerInput', () => {
	it('parses digit-only workshop input in the agreed shorthand', () => {
		expect(parseTimerInput('5')).toBe(5 * 60)
		expect(parseTimerInput('45')).toBe(45)
		expect(parseTimerInput('530')).toBe(5 * 60 + 30)
		expect(parseTimerInput('1234')).toBe(12 * 60 + 34)
	})

	it('still accepts explicit mm:ss input', () => {
		expect(parseTimerInput('05:30')).toBe(5 * 60 + 30)
	})
})

describe('getTimerEditResult', () => {
	it('starts the timer on enter', () => {
		expect(getTimerEditResult('530', 'enter')).toEqual({ seconds: 5 * 60 + 30, start: true })
	})

	it('only saves on blur', () => {
		expect(getTimerEditResult('530', 'blur')).toEqual({ seconds: 5 * 60 + 30, start: false })
	})

	it('returns null for invalid input', () => {
		expect(getTimerEditResult('abc', 'enter')).toBeNull()
	})
})
