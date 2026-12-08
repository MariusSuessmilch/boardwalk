import { describe, expect, it } from 'vitest'
import { snapBox } from './snapping'

const target = { x: 0, y: 0, w: 100, h: 100 }

describe('Einrasten', () => {
	it('rastet die linke Kante an die rechte Kante des Ziels', () => {
		const result = snapBox({ x: 105, y: 300, w: 50, h: 50 }, [target], 1)
		expect(result.offset).toEqual({ x: -5, y: 0 })
		expect(result.lines).toEqual([{ from: { x: 100, y: 0 }, to: { x: 100, y: 350 } }])
	})

	it('rastet Mittelpunkte ein und wählt je Achse den nächsten Treffer', () => {
		const result = snapBox({ x: 23, y: 200, w: 50, h: 50 }, [target], 1)
		// Mitte 48 → 50 (Abstand 2) schlägt linke Kante 23 → 0 (Abstand 23, außerhalb).
		expect(result.offset).toEqual({ x: 2, y: 0 })
		expect(result.lines).toEqual([{ from: { x: 50, y: 0 }, to: { x: 50, y: 250 } }])
	})

	it('rastet auf beiden Achsen gleichzeitig ein', () => {
		const result = snapBox({ x: 103, y: 4, w: 40, h: 40 }, [target], 1)
		expect(result.offset).toEqual({ x: -3, y: -4 })
		expect(result.lines).toHaveLength(2)
	})

	it('rechnet die Schwelle über den Zoom in Seiten-Einheiten um', () => {
		const moving = { x: 112, y: 500, w: 50, h: 50 }
		expect(snapBox(moving, [target], 1).offset.x).toBe(0)
		expect(snapBox(moving, [target], 0.5).offset.x).toBe(-12)
		expect(snapBox({ ...moving, x: 106 }, [target], 2).offset.x).toBe(0)
		expect(snapBox({ ...moving, x: 103 }, [target], 2).offset.x).toBe(-3)
	})

	it('fasst Linien mehrerer Ziele an derselben Position zusammen', () => {
		const other = { x: 0, y: 400, w: 30, h: 30 }
		const result = snapBox({ x: 2, y: 200, w: 40, h: 50 }, [target, other], 1)
		expect(result.offset.x).toBe(-2)
		expect(result.lines).toEqual([{ from: { x: 0, y: 0 }, to: { x: 0, y: 430 } }])
	})

	it('liefert ohne Treffer keinen Versatz', () => {
		expect(snapBox({ x: 500, y: 500, w: 10, h: 10 }, [target], 1)).toEqual({
			offset: { x: 0, y: 0 },
			lines: [],
		})
	})
})
