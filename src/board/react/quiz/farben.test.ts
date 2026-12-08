import { describe, expect, it } from 'vitest'
import { kontrast, quizFarben } from './farben'

describe('kontrast (WCAG)', () => {
	it('Schwarz auf Weiß ist 21, gleiche Farbe 1', () => {
		expect(kontrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
		expect(kontrast('#4a4a4a', '#4a4a4a')).toBeCloseTo(1, 5)
	})
})

describe('quizFarben', () => {
	it('ohne Angabe: neutrales Dunkelgrau, Text dunkel, Tönung 12 % auf Weiß', () => {
		expect(quizFarben(undefined, undefined)).toEqual({
			akzent: '#4a4a4a',
			text: '#4a4a4a',
			aufAkzent: '#ffffff',
			tint: '#e9e9e9',
			balken: '#808080',
		})
	})

	it('dunkle Variante des Akzents: Akzent-Text ist die dunkle Variante der Folie (Kontrast über 3), wie im Standbild', () => {
		const f = quizFarben('#cc8a7a', '#b3705f')
		expect(kontrast('#b3705f', '#ffffff')).toBeGreaterThanOrEqual(3)
		expect(f.akzent).toBe('#cc8a7a')
		expect(f.text).toBe('#b3705f')
		expect(f.aufAkzent).toBe('#212121')
		expect(f.tint).toBe('#f9f1ef')
	})

	it('Akzent-Text ist akzentDunkel, wenn der Kontrast zu Weiß mindestens 3 beträgt', () => {
		const f = quizFarben('#659df2', '#2457a8')
		expect(kontrast('#2457a8', '#ffffff')).toBeGreaterThanOrEqual(3)
		expect(f.akzent).toBe('#659df2')
		expect(f.text).toBe('#2457a8')
		expect(f.aufAkzent).toBe('#212121')
		expect(f.tint).toBe('#edf3fd')
	})

	it('helles Gelb, dunkle Variante zu hell für Text (Kontrast unter 3), also #212121', () => {
		const f = quizFarben('#fcd600', '#b89a00')
		expect(kontrast('#b89a00', '#ffffff')).toBeLessThan(3)
		expect(f.text).toBe('#212121')
		expect(f.aufAkzent).toBe('#212121')
		expect(f.tint).toBe('#fffae0')
	})

	it('dunkler Akzent trägt weißen Text', () => {
		expect(quizFarben('#1f3f7a', '#1f3f7a').aufAkzent).toBe('#ffffff')
	})

	it('nur Akzent ohne akzentDunkel: der Akzent selbst ist die Grundlage', () => {
		expect(quizFarben('#1f3f7a', undefined).text).toBe('#1f3f7a')
	})
})
