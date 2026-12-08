import { describe, expect, it } from 'vitest'
import type { Box } from '../../core'
import type { KeyInput } from '../editor/types'
import { arrowNavigation, focusedFrame, stepFrame } from './navigation'

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
	key: k,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
	...mods,
})
const idle = { selectedIds: [] as string[], editingId: null }

describe('arrowNavigation', () => {
	it('←/→ blättern, wenn nichts ausgewählt ist und nicht editiert wird', () => {
		expect(arrowNavigation(key('ArrowRight'), idle)).toBe(1)
		expect(arrowNavigation(key('ArrowLeft'), idle)).toBe(-1)
		// Shift ändert nichts (wie im Altboard)
		expect(arrowNavigation(key('ArrowRight', { shiftKey: true }), idle)).toBe(1)
	})

	it('mit Auswahl oder beim Editieren gehen die Pfeiltasten an den Editor', () => {
		expect(arrowNavigation(key('ArrowRight'), { selectedIds: ['shape:a'], editingId: null })).toBe(
			null,
		)
		expect(arrowNavigation(key('ArrowLeft'), { selectedIds: [], editingId: 'shape:a' })).toBe(null)
	})

	it('Modifier und andere Tasten blättern nicht', () => {
		expect(arrowNavigation(key('ArrowRight', { metaKey: true }), idle)).toBe(null)
		expect(arrowNavigation(key('ArrowRight', { ctrlKey: true }), idle)).toBe(null)
		expect(arrowNavigation(key('ArrowLeft', { altKey: true }), idle)).toBe(null)
		expect(arrowNavigation(key('ArrowUp'), idle)).toBe(null)
		expect(arrowNavigation(key('n'), idle)).toBe(null)
	})
})

describe('stepFrame', () => {
	const hidden = new Set([2, 3])
	const participant = (i: number) => hidden.has(i)
	const staff = () => false

	it('Teilnehmer überspringen ausgeblendete Frames in beide Richtungen', () => {
		expect(stepFrame(6, 1, 1, participant)).toBe(4)
		expect(stepFrame(6, 4, -1, participant)).toBe(1)
	})

	it('Staff erreicht auch ausgeblendete Frames', () => {
		expect(stepFrame(6, 1, 1, staff)).toBe(2)
		expect(stepFrame(6, 4, -1, staff)).toBe(3)
	})

	it('aus der Übersicht (−1) geht → zum ersten erreichbaren Frame, ← nirgendwohin', () => {
		expect(stepFrame(6, -1, 1, staff)).toBe(0)
		expect(stepFrame(6, -1, 1, (i) => i < 2)).toBe(2)
		expect(stepFrame(6, -1, -1, staff)).toBe(null)
	})

	it('null, wenn hinter dem Rand oder nur noch Ausgeblendetes kommt', () => {
		expect(stepFrame(6, 5, 1, staff)).toBe(null)
		expect(stepFrame(6, 0, -1, staff)).toBe(null)
		expect(stepFrame(4, 1, 1, participant)).toBe(null)
	})
})

describe('focusedFrame', () => {
	const frames: Box[] = [
		{ x: 0, y: 0, w: 3200, h: 2400 },
		{ x: 3500, y: 0, w: 3200, h: 2400 },
	]

	it('Frame, der die Bildmitte enthält und das Bild beherrscht', () => {
		expect(focusedFrame(frames, { x: 3400, y: -100, w: 3400, h: 2600 })).toBe(1)
	})

	it('−1 in der Übersicht (Frame zu klein) und im Zwischenraum', () => {
		expect(focusedFrame(frames, { x: -20000, y: -20000, w: 43200, h: 42400 })).toBe(-1)
		expect(focusedFrame(frames, { x: 3000, y: 1000, w: 700, h: 400 })).toBe(-1)
	})
})
