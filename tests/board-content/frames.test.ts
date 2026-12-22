import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	gruppenNamenVon,
	kursFrames,
	slugVon,
	wegeVon,
	type BoardJson,
} from '../../scripts/board-content/frames'

const board = JSON.parse(
	readFileSync(resolve(__dirname, 'fixtures/quelle/module/kurs/board.json'), 'utf8'),
) as BoardJson

describe('slugVon', () => {
	it('macht aus dem Folienordner einen ASCII-Slug', () => {
		expect(slugVon('tag01/05-checkin')).toBe('tag01-05-checkin')
		expect(slugVon('cowork/12-nachmittag')).toBe('cowork-12-nachmittag')
	})

	it('lehnt Zeichen außerhalb von a-z, 0-9 und - ab', () => {
		expect(() => slugVon('tag01/05-übung')).toThrow(/ASCII/)
		expect(() => slugVon('tag01/05 checkin')).toThrow(/ASCII/)
	})
})

const GRUPPEN = ['tag01', 'tag02', 'tag03', 'cowork']

describe('kursFrames', () => {
	it('puts an optional slide at the end of its row, whatever its folder number is', () => {
		const frames = board.frames.map((f) => (f.frame === '100' ? { ...f, optional: true } : f))
		expect(kursFrames({ ...board, frames }, GRUPPEN).map((f) => f.frame)).toEqual([
			'101',
			'100',
			'200',
			'300',
		])
	})

	it('nimmt nur die Frames der übergebenen Gruppen, sortiert nach Gruppe und Ordnernummer', () => {
		expect(kursFrames(board, GRUPPEN).map((f) => f.frame)).toEqual(['100', '101', '200', '300'])
	})

	it('sortiert in der Gruppe nach Ordnernummer (Kursreihenfolge), nicht nach Lage', () => {
		const drei: BoardJson = {
			...board,
			frames: [
				{ ...board.frames[3], frame: 'theke', x: 0, y: -900, folie: 'tag01/21-theke' },
				{ ...board.frames[3], frame: 'zehn', x: 500, folie: 'tag01/10-apis' },
				{ ...board.frames[3], frame: 'zwei', x: 9000, folie: 'tag01/02-zoom' },
			],
		}
		expect(kursFrames(drei, GRUPPEN).map((f) => f.frame)).toEqual(['zwei', 'zehn', 'theke'])
	})

	it('nimmt die übergebenen Gruppen in ihrer Reihenfolge (aus board.json eines Moduls)', () => {
		expect(kursFrames(board, ['tag02', 'tag01']).map((f) => f.frame)).toEqual(['200', '100', '101'])
	})

	it('lehnt doppelte Folienordner ab', () => {
		const doppelt: BoardJson = {
			...board,
			frames: [board.frames[3], { ...board.frames[3], frame: 'x' }],
		}
		expect(() => kursFrames(doppelt, GRUPPEN)).toThrow(/mehrfach/)
	})
})

describe('wegeVon', () => {
	const ids = new Set(['frame:12', 'frame:13', 'frame:13a', 'frame:17'])
	it('übernimmt die Folgen von Paarfolien aus board.json mit Frame-IDs, Name und Farben nur, wenn angegeben', () => {
		const { wege, hinweise } = wegeVon(
			{
				wege: [
					{
						vor: '12',
						nach: '17',
						oben: {
							frames: ['13'],
							weg: 'Weg Festanstellung',
							farbe: '#659df2',
							schrift: '#212121',
						},
						unten: { frames: ['13a'] },
					},
				],
			},
			ids,
		)
		expect(hinweise).toEqual([])
		expect(wege).toEqual([
			{
				vor: 'frame:12',
				nach: 'frame:17',
				oben: {
					frames: ['frame:13'],
					weg: 'Weg Festanstellung',
					farbe: '#659df2',
					schrift: '#212121',
				},
				unten: { frames: ['frame:13a'] },
			},
		])
	})

	it('lässt Folgen mit unbekannten Frames oder ungleich langen Spuren weg und meldet sie', () => {
		const { wege, hinweise } = wegeVon(
			{
				wege: [
					{ vor: '11', oben: { frames: ['13'] }, unten: { frames: ['13a'] } },
					{ oben: { frames: ['13', '17'] }, unten: { frames: ['13a'] } },
				],
			},
			ids,
		)
		expect(wege).toEqual([])
		expect(hinweise).toEqual([
			'Weg 1 aus board.json fällt weg: unbekannte Frames frame:11',
			'Weg 2 aus board.json fällt weg: Spuren ungleich lang oder leer',
		])
		expect(wegeVon({}, ids)).toEqual({ wege: [], hinweise: [] })
	})
})

describe('gruppenNamenVon', () => {
	it('übernimmt die Anzeigenamen, ohne Angabe undefined', () => {
		expect(gruppenNamenVon({}, ['tag01'])).toBeUndefined()
		expect(
			gruppenNamenVon({ gruppenNamen: { tour: ' Tour ', create: 'Build your own' } }, [
				'tour',
				'create',
			]),
		).toEqual({ tour: 'Tour', create: 'Build your own' })
	})

	it('lehnt unbekannte Gruppen und leere Namen ab', () => {
		expect(() => gruppenNamenVon({ gruppenNamen: { tag09: 'Tag neun' } }, ['tag01'])).toThrow(
			/unbekannte Gruppe/,
		)
		expect(() => gruppenNamenVon({ gruppenNamen: { tag01: ' ' } }, ['tag01'])).toThrow(
			/nicht leerer Text/,
		)
	})
})
