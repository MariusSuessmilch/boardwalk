import { describe, expect, it } from 'vitest'
import { kontrast, quizFarben } from './farben'

describe('kontrast (WCAG)', () => {
	it('Schwarz auf Weiß ist 21, gleiche Farbe 1', () => {
		expect(kontrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
		expect(kontrast('#4a4a4a', '#4a4a4a')).toBeCloseTo(1, 5)
	})
})

describe('quizFarben', () => {
	it('ohne Angabe: neutrales Dunkelgrau, auch auf der Startkarte', () => {
		expect(quizFarben(undefined, undefined)).toEqual({
			akzent: '#4a4742',
			text: '#4a4742',
			aufAkzent: '#ffffff',
			start: '#4a4742',
			aufStart: '#ffffff',
		})
	})

	it('dunkle Variante des Akzents: Akzent-Text ist die dunkle Variante der Folie (Kontrast über 3), wie im Standbild', () => {
		const f = quizFarben('#cc8a7a', '#b3705f')
		expect(kontrast('#b3705f', '#ffffff')).toBeGreaterThanOrEqual(3)
		expect(f.akzent).toBe('#cc8a7a')
		expect(f.text).toBe('#b3705f')
		expect(f.aufAkzent).toBe('#1d1c1a')
		expect([f.start, f.aufStart]).toEqual(['#b3705f', '#ffffff'])
	})

	it('Akzent-Text ist akzentDunkel, wenn der Kontrast zu Weiß mindestens 3 beträgt', () => {
		const f = quizFarben('#659df2', '#2457a8')
		expect(kontrast('#2457a8', '#ffffff')).toBeGreaterThanOrEqual(3)
		expect(f.akzent).toBe('#659df2')
		expect(f.text).toBe('#2457a8')
		expect(f.aufAkzent).toBe('#1d1c1a')
		expect([f.start, f.aufStart]).toEqual(['#2457a8', '#ffffff'])
	})

	it('helles Gelb, dunkle Variante zu hell für Text (Kontrast unter 3), also #1d1c1a', () => {
		const f = quizFarben('#fcd600', '#b89a00')
		expect(kontrast('#b89a00', '#ffffff')).toBeLessThan(3)
		expect(f.text).toBe('#1d1c1a')
		expect(f.aufAkzent).toBe('#1d1c1a')
	})

	it('ein heller Akzent ist selbst die Startkarte, mit dunkler Schrift', () => {
		const f = quizFarben('#ffc83d', '#8a6100')
		expect([f.start, f.aufStart, f.aufAkzent]).toEqual(['#ffc83d', '#1d1c1a', '#1d1c1a'])
		expect(kontrast(f.start, f.aufStart)).toBeGreaterThan(4.5)
	})

	it('Buchstaben auf dem Akzent sind weiß, sobald das lesbar ist (Kontrast 3, große fette Schrift)', () => {
		expect(quizFarben('#3d7beb', '#1d56c9').aufAkzent).toBe('#ffffff')
		expect(kontrast('#3d7beb', '#ffffff')).toBeGreaterThanOrEqual(3)
	})

	it('dunkler Akzent trägt weißen Text', () => {
		expect(quizFarben('#1f3f7a', '#1f3f7a').aufAkzent).toBe('#ffffff')
	})

	it('nur Akzent ohne akzentDunkel: der Akzent selbst ist die Grundlage', () => {
		expect(quizFarben('#1f3f7a', undefined).text).toBe('#1f3f7a')
	})
})
