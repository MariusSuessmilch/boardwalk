import { describe, expect, it } from 'vitest'
import { PRESENCE_COLORS } from '../../sync'
import { contrastRatio, readableOn } from './contrast'

describe('contrastRatio', () => {
	it('rechnet wie WCAG: Schwarz auf Weiß 21:1, gleiche Farben 1:1, Kurzform #rgb', () => {
		expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
		expect(contrastRatio('#87cdcb', '#87cdcb')).toBe(1)
		expect(contrastRatio('#fff', '#ffffff')).toBe(1)
		// CI-Pink auf Weiß: knapp 3:1
		expect(contrastRatio('#db73a6', '#fff')).toBeCloseTo(2.99, 2)
	})

	it('unlesbare Farbe zählt als 1', () => {
		expect(contrastRatio('rot', '#fff')).toBe(1)
	})
})

describe('readableOn', () => {
	it('dunkle Schrift auf hellen Farben, weiße auf dunklen', () => {
		expect(readableOn('#87cdcb')).toBe('#212121')
		expect(readableOn('#fce19c')).toBe('#212121')
		expect(readableOn('#212121')).toBe('#ffffff')
	})

	it('jede Präsenzfarbe trägt ihre Initialen mit mindestens 4,5:1', () => {
		for (const color of PRESENCE_COLORS) {
			expect(contrastRatio(readableOn(color), color), color).toBeGreaterThanOrEqual(4.5)
		}
	})
})
