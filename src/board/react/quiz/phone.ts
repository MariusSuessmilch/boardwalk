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

/**
 * The quiz that concerns a person on a phone right now: the first one in course order with a question on (open or
 * resolved), wherever the person is on the board, else the one on the slide they are looking at. Before the start only
 * staff gets it, they start it. A hidden slide concerns staff only.
 */
export function phoneQuiz(
	states: ReadonlyMap<string, QuizSteuerung>,
	frames: readonly ContentFrame[],
	currentFrameId: string | null,
	hidden: ReadonlySet<string>,
	staff: boolean,
): PhoneQuiz | null {
	let here: PhoneQuiz | null = null
	for (const frame of frames) {
		if (!frame.quiz?.length || (!staff && hidden.has(frame.id))) continue
		for (const quiz of frame.quiz) {
			const key = quizSchluessel(frame.id, quiz.nr)
			const state = states.get(key) ?? null
			const run = `${key}/${state?.lauf ?? ''}`
			const found = {
				frame,
				quiz,
				state,
				run,
				step: `${run}/${state?.phase === 'beendet' ? 'end' : (state?.frage ?? '')}`,
			}
			if (state?.phase === 'frage' || state?.phase === 'aufgeloest') return found
			if (!here && frame.id === currentFrameId && (staff || state?.phase === 'beendet'))
				here = found
		}
	}
	return here
}
