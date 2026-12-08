import { describe, expect, it } from 'vitest'
import { QUIZ_LAUF_MUSTER, type QuizSteuerung } from '../../../server/board/quiz-protokoll'
import {
	neuerLauf,
	quizAufloesen,
	quizBeenden,
	quizStarten,
	quizWeiter,
	quizZuruecksetzen,
} from './quiz'

const INFO = { hash: '0a1b2c3d4e5f', anzahl: 6 }
const mit = (
	phase: QuizSteuerung['phase'],
	frage: number,
	extra: Partial<QuizSteuerung> = {},
): QuizSteuerung => ({
	lauf: 'Xy3kP0aQ9bR_',
	...INFO,
	phase,
	frage,
	...extra,
})

describe('neuerLauf', () => {
	it('passt auf das Lauf-Muster, 12 Zeichen, und ist jedes Mal anders', () => {
		const a = neuerLauf()
		expect(a).toMatch(QUIZ_LAUF_MUSTER)
		expect(a).toHaveLength(12)
		expect(neuerLauf()).not.toBe(a)
	})
})

describe('quizStarten', () => {
	it('ohne Eintrag: neuer Lauf, Phase frage, Frage 0, Hash und Anzahl aus dem Manifest', () => {
		const s = quizStarten(null, INFO)!
		expect(s).toMatchObject({ ...INFO, phase: 'frage', frage: 0 })
		expect(s.lauf).toMatch(QUIZ_LAUF_MUSTER)
	})

	it('aus bereit: Lauf bleibt', () => {
		expect(quizStarten(mit('bereit', 0), INFO)).toEqual(mit('frage', 0))
	})

	it('in anderen Phasen: null', () => {
		for (const p of ['frage', 'aufgeloest', 'beendet'] as const) {
			expect(quizStarten(mit(p, 1), INFO)).toBeNull()
		}
	})
})

describe('quizAufloesen', () => {
	it('nur aus frage', () => {
		expect(quizAufloesen(mit('frage', 2))).toEqual(mit('aufgeloest', 2))
		expect(quizAufloesen(mit('bereit', 0))).toBeNull()
		expect(quizAufloesen(mit('aufgeloest', 2))).toBeNull()
		expect(quizAufloesen(mit('beendet', 5))).toBeNull()
		expect(quizAufloesen(null)).toBeNull()
	})
})

describe('quizWeiter', () => {
	it('nur aus aufgeloest und nicht nach der letzten Frage', () => {
		expect(quizWeiter(mit('aufgeloest', 2))).toEqual(mit('frage', 3))
		expect(quizWeiter(mit('aufgeloest', 5))).toBeNull()
		expect(quizWeiter(mit('frage', 2))).toBeNull()
		expect(quizWeiter(null)).toBeNull()
	})
})

describe('quizBeenden', () => {
	it('nur aus aufgeloest der letzten Frage', () => {
		expect(quizBeenden(mit('aufgeloest', 5))).toEqual(mit('beendet', 5))
		expect(quizBeenden(mit('aufgeloest', 4))).toBeNull()
		expect(quizBeenden(mit('frage', 5))).toBeNull()
		expect(quizBeenden(null)).toBeNull()
	})
})

describe('quizZuruecksetzen', () => {
	it('liefert immer bereit mit neuem Lauf und den Werten aus dem Manifest', () => {
		for (const alt of [
			null,
			mit('frage', 3),
			mit('beendet', 5),
			mit('aufgeloest', 1, { hash: 'ffffffffffff' }),
		]) {
			const s = quizZuruecksetzen(alt, INFO)
			expect(s).toMatchObject({ ...INFO, phase: 'bereit', frage: 0 })
			expect(s.lauf).toMatch(QUIZ_LAUF_MUSTER)
			expect(s.lauf).not.toBe(alt?.lauf)
		}
	})
})
