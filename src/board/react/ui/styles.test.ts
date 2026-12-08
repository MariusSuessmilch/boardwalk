import { describe, expect, it } from 'vitest'
import { LINE_LABELS, NOTE_LABELS, PANEL_COLORS, colorLabel } from './styles'

describe('Farbnamen', () => {
	it.each([
		['Notiz', NOTE_LABELS],
		['Linie', LINE_LABELS],
	])('%s: jeder deutsche Name kommt nur einmal vor', (_, labels) => {
		const names = Object.values(labels)
		expect(new Set(names).size).toBe(names.length)
	})

	it('die 8 Farben der Auswahl heißen je Kontext passend', () => {
		expect(PANEL_COLORS.map((c) => colorLabel(c, true))).toEqual([
			'Gelb',
			'Koralle',
			'Hellrosa',
			'Rosa',
			'Grau',
			'Grün',
			'Helltürkis',
			'Türkis',
		])
		expect(colorLabel('black', false)).toBe('Schwarz')
	})
})
