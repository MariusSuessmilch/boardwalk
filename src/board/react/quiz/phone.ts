import { useSyncExternalStore } from 'react'
import { quizSchluessel, type QuizSteuerung } from '../../../../server/board/quiz-protokoll'
import type { ContentFrame, ContentQuiz } from '../../content/types'

/** Windows in which a slide is too small to read and tap a quiz on it: phones, upright and sideways. */
const PHONE = '(max-width: 600px), (max-height: 480px)'

function query(): MediaQueryList | null {
	return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
		? window.matchMedia(PHONE)
		: null
}

export function usePhone(): boolean {
	return useSyncExternalStore(
		(listener) => {
			const list = query()
			list?.addEventListener?.('change', listener)
			return () => list?.removeEventListener?.('change', listener)
		},
		() => query()?.matches ?? false,
	)
}

export interface PhoneQuiz {
	frame: ContentFrame
	quiz: ContentQuiz
	/** `null`: not started yet */
	state: QuizSteuerung | null
	/** Same run of the same quiz */
	run: string
	/** Changes with every question: a sheet that was closed comes back with the next question */
	step: string
}

export interface PhoneQuizInput {
	states: ReadonlyMap<string, QuizSteuerung>
	frames: readonly ContentFrame[]
	currentFrameId: string | null
	hidden: ReadonlySet<string>
	staff: boolean
}

export const isRunning = (state: QuizSteuerung | null | undefined): boolean =>
	state?.phase === 'frage' || state?.phase === 'aufgeloest'

/** Every quiz this person may see, in course order; a hidden slide concerns staff only. */
function quizzes({ states, frames, hidden, staff }: PhoneQuizInput): PhoneQuiz[] {
	return frames
		.filter((frame) => staff || !hidden.has(frame.id))
		.flatMap((frame) =>
			(frame.quiz ?? []).map((quiz) => {
				const key = quizSchluessel(frame.id, quiz.nr)
				const state = states.get(key) ?? null
				const run = `${key}/${state?.lauf ?? ''}`
				const step = state?.phase === 'beendet' ? 'end' : (state?.frage ?? '')
				return { frame, quiz, state, run, step: `${run}/${step}` }
			}),
		)
}

/**
 * The quiz that concerns a person on a phone right now, wherever they are on the board: the first one with a question
 * on (open or resolved), else the result of the run they took part in (`myRun`, until they close it), else the one on
 * the slide they are looking at. Before the start only staff gets it, they start it.
 */
export function phoneQuiz(input: PhoneQuizInput, myRun: string | null): PhoneQuiz | null {
	const all = quizzes(input)
	const ended = (q: PhoneQuiz) => q.state?.phase === 'beendet'
	return (
		all.find((q) => isRunning(q.state)) ??
		all.find((q) => q.run === myRun && ended(q)) ??
		all.find((q) => q.frame.id === input.currentFrameId && (input.staff || ended(q))) ??
		null
	)
}
