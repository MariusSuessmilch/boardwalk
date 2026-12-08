// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { colorForUser, type BoardIdentity } from '../../sync'
import { contrastRatio } from '../chrome/contrast'
import { initials, PeoplePanel } from './PeoplePanel'

afterEach(cleanup)

describe('initials', () => {
	it('Vor- und Nachname, Klammerzusätze zählen nicht', () => {
		expect(initials('Mara (Trainer)')).toBe('M')
		expect(initials('Mara Stein (Trainer)')).toBe('MS')
		expect(initials('Anna Teil')).toBe('AT')
		expect(initials('Anna Maria Teil')).toBe('AT')
		expect(initials('  anna  ')).toBe('A')
	})

	it('nur Buchstaben, auch Umlaute; offene Klammer bis zum Ende ignoriert', () => {
		expect(initials('Özlem Ünal')).toBe('ÖÜ')
		expect(initials('„Kai“ Weber')).toBe('KW')
		expect(initials('Kai - Weber')).toBe('KW')
		expect(initials('Kai (Freelancer')).toBe('K')
	})

	it('ohne Buchstaben: Fragezeichen', () => {
		expect(initials('')).toBe('?')
		expect(initials('(Trainer)')).toBe('?')
		expect(initials('123 ---')).toBe('?')
	})
})

describe('Avatar-Farben', () => {
	it('Initialen lesbar auf jeder Präsenzfarbe (≥ 4,5:1)', () => {
		const me: BoardIdentity = { userId: 'u-me', name: 'Mara (Trainer)', role: 'trainer' }
		const people = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map((s) => ({
			id: `u-${s}`,
			name: `Person ${s.toUpperCase()}`,
			color: colorForUser(`u-${s}`),
		}))
		const { container } = render(
			<PeoplePanel
				me={me}
				people={people}
				staff={false}
				following={null}
				onFollow={() => {}}
				onStopFollow={() => {}}
			/>,
		)
		// Liste aufklappen: alle Anwesenden mit Avatar
		fireEvent.click(container.querySelector('.kurs-people-trigger')!)
		const avatars = [...container.querySelectorAll<HTMLElement>('.kurs-avatar')]
		expect(avatars).toHaveLength(3 + 13)
		expect(avatars[0].textContent).toBe('M')
		for (const el of avatars) {
			const toHex = (rgb: string) =>
				'#' + (rgb.match(/\d+/g) ?? []).map((n) => Number(n).toString(16).padStart(2, '0')).join('')
			const ratio = contrastRatio(toHex(el.style.color), toHex(el.style.backgroundColor))
			expect(ratio).toBeGreaterThanOrEqual(4.5)
		}
	})
})
