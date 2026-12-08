import { describe, expect, it } from 'vitest'
import { SHAPE_SIMPLE_HYSTERESIS } from '../constants'
import { stageDetail, wantSimple, type DetailItem } from './detail'

describe('wantSimple (Hysterese)', () => {
	const limit = 28
	it('neue Shapes: vereinfacht genau unter der Schwelle', () => {
		expect(wantSimple(27.9, limit, undefined)).toBe(true)
		expect(wantSimple(28, limit, undefined)).toBe(false)
	})

	it('vereinfachte Shapes werden erst ab der Schwelle wieder voll', () => {
		expect(wantSimple(27.9, limit, true)).toBe(true)
		expect(wantSimple(28, limit, true)).toBe(false)
	})

	it('volle Shapes bleiben bis unter Schwelle × Hysterese voll', () => {
		const down = limit * SHAPE_SIMPLE_HYSTERESIS
		expect(wantSimple(27, limit, false)).toBe(false)
		expect(wantSimple(down, limit, false)).toBe(false)
		expect(wantSimple(down - 0.1, limit, false)).toBe(true)
	})

	it('Zoom um die Schwelle (eine Zoom-Stufe hin und her) schaltet nicht hin und her', () => {
		const step = 2 ** 0.25
		// Note 267 Einheiten: z 0,105 → 28,1 px (voll), eine Stufe tiefer 23,6 px
		let simple: boolean | undefined = undefined
		const states: boolean[] = []
		for (const z of [0.105 / step, 0.105, 0.105 / step, 0.105, 0.105 / step]) {
			simple = wantSimple(267 * z, limit, simple)
			states.push(simple)
		}
		expect(states).toEqual([true, false, false, false, false])
	})
})

describe('stageDetail (gestaffelter Wechsel)', () => {
	const items = (n: number, simple: boolean, prefix = 'n'): DetailItem[] =>
		Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, simple, priority: i }))
	const count = (m: Map<string, boolean>, v: boolean) =>
		[...m.values()].filter((x) => x === v).length

	it('höchstens `budget` Wechsel je Aufruf, der Rest folgt in den nächsten Aufrufen', () => {
		const all = items(150, false)
		const shown = new Map(all.map((i) => [i.id, true]))
		let stage = stageDetail(all, shown, 60)
		expect(count(stage.simple, false)).toBe(60)
		expect(stage.pending).toBe(90)
		stage = stageDetail(all, stage.simple, 60)
		expect(count(stage.simple, false)).toBe(120)
		stage = stageDetail(all, stage.simple, 60)
		expect(count(stage.simple, false)).toBe(150)
		expect(stage.pending).toBe(0)
	})

	it('bei knappem Budget wechseln die mit kleinster Priorität (nahe der Bildmitte) zuerst', () => {
		const all = items(10, false).reverse()
		const shown = new Map(all.map((i) => [i.id, true]))
		const stage = stageDetail(all, shown, 3)
		expect(['n0', 'n1', 'n2'].map((id) => stage.simple.get(id))).toEqual([false, false, false])
		expect(stage.simple.get('n3')).toBe(true)
	})

	it('der Wechsel zu „vereinfacht“ geschieht sofort (Aushängen ist billig)', () => {
		const all = items(100, true)
		const shown = new Map(all.map((i) => [i.id, false]))
		const stage = stageDetail(all, shown, 60)
		expect(count(stage.simple, true)).toBe(100)
		expect(stage.pending).toBe(0)
	})

	it('gleiche Priorität (gleicher Frame): Reihenfolge der Eingabe bleibt, der Frame wechselt zusammen', () => {
		const frameA = items(5, false, 'a').map((i) => ({ ...i, priority: 2 }))
		const frameB = items(5, false, 'b').map((i) => ({ ...i, priority: 1 }))
		const all = [...frameA, ...frameB]
		const stage = stageDetail(all, new Map(all.map((i) => [i.id, true])), 7)
		expect(all.filter((i) => stage.simple.get(i.id) === false).map((i) => i.id)).toEqual([
			'a0',
			'a1',
			'b0',
			'b1',
			'b2',
			'b3',
			'b4',
		])
	})

	it('neue Shapes: Ziel „vereinfacht“ sofort und frei, Ziel „voll“ zählt gegen das Budget', () => {
		const stage = stageDetail([...items(70, true, 'a'), ...items(70, false, 'b')], new Map(), 60)
		expect(count(stage.simple, true)).toBe(70 + 10)
		expect(count(stage.simple, false)).toBe(60)
		expect(stage.pending).toBe(10)
	})

	it('erzwungene Wechsel (bearbeitete Shape) sofort und ohne Budget', () => {
		const all = [{ id: 'edit', simple: false, force: true }, ...items(5, false)]
		const shown = new Map(all.map((i) => [i.id, true]))
		const stage = stageDetail(all, shown, 0)
		expect(stage.simple.get('edit')).toBe(false)
		expect(stage.simple.get('n0')).toBe(true)
		expect(stage.pending).toBe(5)
	})

	it('übernimmt nur IDs aus `items` (Shapes außerhalb fallen aus dem Stand)', () => {
		const stage = stageDetail(items(2, true), new Map([['weg', false]]))
		expect(stage.simple.has('weg')).toBe(false)
	})

	it('ohne Budgetgrenze (Druckansicht) alles sofort', () => {
		const all = items(500, false)
		const stage = stageDetail(all, new Map(all.map((i) => [i.id, true])), Infinity)
		expect(count(stage.simple, false)).toBe(500)
		expect(stage.pending).toBe(0)
	})
})
