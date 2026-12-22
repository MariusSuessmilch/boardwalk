import { describe, expect, it } from 'vitest'
import {
	boardNamePatternError,
	DEFAULT_BOARD_NAME_PATTERN,
	formatBoardName,
} from '../board-name.js'
import {
	boardNamePattern,
	boardTimezone,
	installationSettings,
	publicAddress,
} from '../installation.js'

const values = { date: '2026-11-19', course: 'Basics', trainer: 'Tina', group: '1' }

describe('formatBoardName', () => {
	it('fills the default pattern: date, course, trainer, "Gruppe", group', () => {
		expect(formatBoardName(DEFAULT_BOARD_NAME_PATTERN, values)).toBe(
			'2026-11-19 Basics Tina Gruppe 1',
		)
	})

	it('fills a custom pattern with a fixed text and repeated placeholders', () => {
		expect(formatBoardName('{date} Workshop {course} {trainer} Gruppe {group}', values)).toBe(
			'2026-11-19 Workshop Basics Tina Gruppe 1',
		)
		expect(formatBoardName('{group}-{group}', values)).toBe('1-1')
	})

	it('substitutes in one pass: a value that looks like a placeholder stays as typed', () => {
		expect(formatBoardName('{trainer} {group}', { ...values, trainer: '{group}' })).toBe(
			'{group} 1',
		)
	})
})

describe('boardNamePatternError', () => {
	it('accepts the default and patterns with the four placeholders', () => {
		expect(boardNamePatternError(DEFAULT_BOARD_NAME_PATTERN)).toBeNull()
		expect(boardNamePatternError('{course} / {group}')).toBeNull()
	})

	it('rejects empty, too long, control characters, unknown placeholders and stray braces', () => {
		expect(boardNamePatternError('  ')).toMatch(/empty/)
		expect(boardNamePatternError('x'.repeat(201))).toMatch(/longer/)
		expect(boardNamePatternError('a\nb')).toMatch(/control/)
		expect(boardNamePatternError('{date} {room}')).toMatch(/unknown placeholder \{room\}/)
		expect(boardNamePatternError('{date')).toMatch(/brace/)
		expect(boardNamePatternError('date}')).toMatch(/brace/)
	})
})

describe('installation settings from the environment', () => {
	it('defaults: engine pattern, browser time zone', () => {
		expect(boardNamePattern({})).toBe(DEFAULT_BOARD_NAME_PATTERN)
		expect(boardNamePattern({ BOARD_NAME_PATTERN: '' })).toBe(DEFAULT_BOARD_NAME_PATTERN)
		expect(boardTimezone({})).toBe('')
		expect(installationSettings({})).toEqual({
			namensmuster: DEFAULT_BOARD_NAME_PATTERN,
			zeitzone: '',
			adresse: '',
		})
	})

	it('takes valid values', () => {
		const env = {
			BOARD_NAME_PATTERN: '{course} {group}',
			BOARD_TIMEZONE: 'Europe/Berlin',
			BASE_URL: 'https://board.example.com/',
		}
		expect(installationSettings(env)).toEqual({
			namensmuster: '{course} {group}',
			zeitzone: 'Europe/Berlin',
			adresse: 'https://board.example.com',
		})
	})

	it('falls back to the defaults for invalid values and still returns', () => {
		expect(boardNamePattern({ BOARD_NAME_PATTERN: '{nope}' })).toBe(DEFAULT_BOARD_NAME_PATTERN)
		expect(boardTimezone({ BOARD_TIMEZONE: 'Mars/Olympus' })).toBe('')
		expect(publicAddress({ BASE_URL: 'javascript:alert(1)' })).toBe('')
	})
})
