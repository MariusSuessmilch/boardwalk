import { lazy, Suspense, useState } from 'react'
import { t } from '../../../i18n'
import { isRunning, phoneQuiz, type PhoneQuizInput } from './phone'
import './hinweis.css'

const QuizSheet = lazy(() => import('./QuizSheet'))

/**
 * The quiz on a phone: opens by itself with every question and stays until the person closes it; the result comes only to
 * those who were part of the run. Closed, a pill at the top leads back to it.
 */
export function PhoneQuiz(input: PhoneQuizInput) {
	const [choice, setChoice] = useState<{ step: string; open: boolean } | null>(null)
	const [myRun, setMyRun] = useState<string | null>(null)
	const target = phoneQuiz(input, myRun)
	if (!target) return null
	const state = target.state
	const running = isRunning(state)
	if (running && myRun !== target.run) setMyRun(target.run)
	const open = choice?.step === target.step ? choice.open : running || myRun === target.run
	const close = () => {
		setChoice({ step: target.step, open: false })
		if (!running) setMyRun(null)
	}
	if (open) {
		return (
			<Suspense fallback={null}>
				<QuizSheet target={target} onClose={close} />
			</Suspense>
		)
	}
	return (
		<div className="quiz-hinweis" data-quiz-hinweis="" role="status">
			{running && <span className="quiz-hinweis-punkt" aria-hidden="true" />}
			<span>
				{running && state
					? t(
							`Question ${state.frage + 1} of ${state.anzahl}`,
							`Frage ${state.frage + 1} von ${state.anzahl}`,
						)
					: 'Quiz'}
			</span>
			<button
				type="button"
				data-quiz-open=""
				onClick={() => setChoice({ step: target.step, open: true })}
			>
				{state?.phase === 'frage' && !input.staff ? t('Answer', 'Antworten') : t('Open', 'Öffnen')}
			</button>
		</div>
	)
}
