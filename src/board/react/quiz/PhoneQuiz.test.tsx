// @vitest-environment jsdom
/** The quiz on a phone (phone.ts, PhoneQuiz.tsx): which quiz it shows, when it opens by itself, how one gets back. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuizSteuerung } from '../../../../server/board/quiz-protokoll'
import type { ContentFrame } from '../../content/types'
import { phoneQuiz, type PhoneQuiz as Target, type PhoneQuizInput } from './phone'
import { PhoneQuiz } from './PhoneQuiz'

vi.mock('./QuizSheet', () => ({
	default: ({ target, onClose }: { target: Target; onClose: () => void }) => (
		<button onClick={onClose}>sheet {target.step}</button>
	),
}))
afterEach(cleanup)

const frame = (id: string, quiz = true) =>
	({ id, quiz: quiz ? [{ nr: 1, titel: id }] : undefined }) as unknown as ContentFrame
const frames = [frame('a', false), frame('b'), frame('c')]
const state = (phase: QuizSteuerung['phase'], frage = 0, lauf = 'r1'): QuizSteuerung => ({
	lauf,
	hash: 'h',
	anzahl: 3,
	phase,
	frage,
})
const input = (
	states: Record<string, QuizSteuerung>,
	more: Partial<PhoneQuizInput> = {},
): PhoneQuizInput => ({
	states: new Map(Object.entries(states).map(([id, s]) => [`${id}#1`, s])),
	frames,
	currentFrameId: 'a',
	hidden: new Set(),
	staff: false,
	...more,
})

describe('phoneQuiz', () => {
	it('takes the running quiz wherever the person is, but not from a hidden slide', () => {
		expect(phoneQuiz(input({ c: state('frage') }), null)?.frame.id).toBe('c')
		const hidden = { hidden: new Set(['c']) }
		expect(phoneQuiz(input({ c: state('frage') }, hidden), null)).toBeNull()
		expect(phoneQuiz(input({ c: state('frage') }, { ...hidden, staff: true }), null)).not.toBeNull()
	})
	it('before the start only staff gets it, on its slide', () => {
		expect(phoneQuiz(input({}, { currentFrameId: 'b' }), null)).toBeNull()
		expect(phoneQuiz(input({}, { currentFrameId: 'b', staff: true }), null)?.frame.id).toBe('b')
		expect(phoneQuiz(input({}, { staff: true }), null)).toBeNull()
	})
})

describe('PhoneQuiz', () => {
	const sheet = () => screen.queryByText(/^sheet/)?.textContent
	it('opens with every question, stays closed until the next one, and ends with the result', async () => {
		const { rerender } = render(<PhoneQuiz {...input({ b: state('frage') })} />)
		fireEvent.click(await screen.findByText('sheet b#1/r1/0'))
		expect(sheet()).toBeUndefined()
		expect(screen.getByRole('status').textContent).toContain('Frage 1 von 3')
		rerender(<PhoneQuiz {...input({ b: state('aufgeloest') })} />)
		expect(sheet()).toBeUndefined()
		fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))
		expect(sheet()).toBe('sheet b#1/r1/0')
		rerender(<PhoneQuiz {...input({ b: state('frage', 1) })} />)
		fireEvent.click(await screen.findByText('sheet b#1/r1/1'))
		rerender(<PhoneQuiz {...input({ b: state('beendet', 2) })} />)
		fireEvent.click(await screen.findByText('sheet b#1/r1/end'))
		expect(document.body.textContent).toBe('')
	})
	it('shows no result to someone who joined after the end', () => {
		render(<PhoneQuiz {...input({ b: state('beendet', 2) }, { currentFrameId: 'b' })} />)
		expect(sheet()).toBeUndefined()
		expect(screen.getByRole('button', { name: 'Öffnen' })).toBeTruthy()
	})
})
