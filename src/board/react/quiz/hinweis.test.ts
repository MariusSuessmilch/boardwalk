import { describe, expect, it } from 'vitest'
import type { QuizSteuerung } from '../../../../server/board/quiz-protokoll'
import type { ContentFrame, ContentQuiz } from '../../content/types'
import { laufendeFrage } from './hinweis'

const quiz = (nr: number, anzahl = 6): ContentQuiz => ({
	nr,
	titel: 'Quiz',
	url: `/q${nr}.json`,
	hash: '0a1b2c3d4e5f',
	anzahl,
	box: { x: 0, y: 0, w: 10, h: 10 },
})
const frame = (id: string, quizze: ContentQuiz[] = []): ContentFrame =>
	({ id: `frame:${id}`, quiz: quizze.length ? quizze : undefined }) as ContentFrame

const FRAMES = [
	frame('a'),
	frame('quiz', [quiz(1), quiz(2)]),
	frame('b'),
	frame('quiz2', [quiz(1, 3)]),
]

const s = (phase: QuizSteuerung['phase'], f = 1, anzahl = 6): QuizSteuerung => ({
	lauf: 'Xy3kP0aQ9bR_',
	hash: '0a1b2c3d4e5f',
	anzahl,
	phase,
	frage: f,
})
const steuerungen = (...eintraege: [string, QuizSteuerung][]) => new Map(eintraege)

describe('laufendeFrage', () => {
	it('Phase frage und andere Folie: Treffer', () => {
		const t = laufendeFrage(
			steuerungen(['frame:quiz#1', s('frage')]),
			FRAMES,
			'frame:a',
			new Set(),
			false,
		)
		expect(t).toEqual({ frameIndex: 1, frage: 1, anzahl: 6 })
	})

	it('Übersicht (keine aktuelle Folie): Treffer', () => {
		const t = laufendeFrage(
			steuerungen(['frame:quiz#1', s('frage', 0)]),
			FRAMES,
			null,
			new Set(),
			false,
		)
		expect(t).toEqual({ frameIndex: 1, frage: 0, anzahl: 6 })
	})

	it('auf der Quiz-Folie selbst: null', () => {
		const t = laufendeFrage(
			steuerungen(['frame:quiz#1', s('frage')]),
			FRAMES,
			'frame:quiz',
			new Set(),
			false,
		)
		expect(t).toBeNull()
	})

	it('andere Phasen: null', () => {
		for (const p of ['bereit', 'aufgeloest', 'beendet'] as const) {
			expect(
				laufendeFrage(steuerungen(['frame:quiz#1', s(p)]), FRAMES, 'frame:a', new Set(), false),
			).toBeNull()
		}
		expect(laufendeFrage(new Map(), FRAMES, 'frame:a', new Set(), false)).toBeNull()
	})

	it('Teilnehmende und ausgeblendete Folie: null; Staff: Treffer', () => {
		const st = steuerungen(['frame:quiz#1', s('frage')])
		const hidden = new Set(['frame:quiz'])
		expect(laufendeFrage(st, FRAMES, 'frame:a', hidden, false)).toBeNull()
		expect(laufendeFrage(st, FRAMES, 'frame:a', hidden, true)).toEqual({
			frameIndex: 1,
			frage: 1,
			anzahl: 6,
		})
	})

	it('mehrere laufende Quizze: das erste in Kursreihenfolge, auch wenn es in der Map später steht', () => {
		const st = steuerungen(['frame:quiz2#1', s('frage', 0, 3)], ['frame:quiz#2', s('frage', 4)])
		expect(laufendeFrage(st, FRAMES, 'frame:a', new Set(), false)).toEqual({
			frameIndex: 1,
			frage: 4,
			anzahl: 6,
		})
	})

	it('überspringt das Quiz der aktuellen Folie und nimmt das nächste', () => {
		const st = steuerungen(['frame:quiz#1', s('frage')], ['frame:quiz2#1', s('frage', 2, 3)])
		expect(laufendeFrage(st, FRAMES, 'frame:quiz', new Set(), false)).toEqual({
			frameIndex: 3,
			frage: 2,
			anzahl: 3,
		})
	})
})
