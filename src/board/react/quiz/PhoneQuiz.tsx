import { lazy, Suspense, useState } from 'react'
import { t } from '../../../i18n'
import type { PhoneQuiz as Target } from './phone'
import './hinweis.css'

const QuizSheet = lazy(() => import('./QuizSheet'))

/**
 * The quiz on a phone: opens by itself with every question and stays until the person closes it; the result comes only to
 * those who were part of the run. Closed, a pill at the top leads back to it.
 */
export function PhoneQuiz({ target, staff }: { target: Target | null; staff: boolean }) {
	const [choice, setChoice] = useState<{ step: string; open: boolean } | null>(null)
	const [seenRun, setSeenRun] = useState<string | null>(null)
	const phase = target?.state?.phase
	const running = phase === 'frage' || phase === 'aufgeloest'
	if (target && running && seenRun !== target.run) setSeenRun(target.run)
	if (!target) return null
	const open =
		choice?.step === target.step
			? choice.open
			: running || (phase === 'beendet' && seenRun === target.run)
	if (open) {
		return (
			<Suspense fallback={null}>
				<QuizSheet target={target} onClose={() => setChoice({ step: target.step, open: false })} />
			</Suspense>
		)
	}
	const state = target.state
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
				{phase === 'frage' && !staff ? t('Answer', 'Antworten') : t('Open', 'Öffnen')}
			</button>
		</div>
	)
}
