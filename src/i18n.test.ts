import { describe, expect, it } from 'vitest'
import { pickLanguage } from './i18n'

describe('interface language', () => {
	it('is English without a choice and without an installation default', () => {
		expect(pickLanguage('', undefined)).toBe('en')
		expect(pickLanguage('session=abc', '')).toBe('en')
	})
	it('takes the default of the installation', () => {
		expect(pickLanguage('session=abc', 'de')).toBe('de')
	})
	it('prefers the choice of the browser', () => {
		expect(pickLanguage('session=abc; board-language=en', 'de')).toBe('en')
		expect(pickLanguage('board-language=de', undefined)).toBe('de')
	})
	it('ignores unknown values and similar cookie names', () => {
		expect(pickLanguage('board-language=fr', 'de')).toBe('de')
		expect(pickLanguage('xboard-language=de', undefined)).toBe('en')
	})
})
