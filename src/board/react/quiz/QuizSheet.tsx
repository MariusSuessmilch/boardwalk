import { useEffect, useRef } from 'react'
import { t } from '../../../i18n'
import { useQuizLogik } from './logik'
import type { PhoneQuiz } from './phone'
import { Karte } from './QuizKarte'
import './quiz-sheet.css'

/**
 * The quiz over the whole window of a phone, in readable size: on the slide its text would be about 4 px high there. Same
 * state and same buttons as the card on the slide (`useQuizLogik`).
 */
export default function QuizSheet({ target, onClose }: { target: PhoneQuiz; onClose: () => void }) {
	const { ansicht, namenZeigen, gesperrt, farbVariablen, verborgen, rolle, aktion, antworten } =
		useQuizLogik(target.frame, target.quiz)
	const sheet = useRef<HTMLDivElement>(null)
	useEffect(() => {
		sheet.current?.focus()
	}, [])
	// Every question starts at the top. (No short form: newer browsers return a promise here, React would take it for the
	// cleanup of the effect and break.)
	useEffect(() => {
		if (sheet.current) sheet.current.scrollTop = 0
	}, [target.step])
	if (verborgen) return null
	return (
		<div
			ref={sheet}
			className="quiz-sheet board-quiz"
			role="dialog"
			aria-modal="true"
			aria-label={target.quiz.titel}
			tabIndex={-1}
			data-quiz-sheet=""
			data-rolle={rolle}
			data-phase={ansicht.art}
			style={farbVariablen}
			onKeyDown={(e) => {
				if (e.key !== 'Escape') return
				e.stopPropagation()
				onClose()
			}}
		>
			<button type="button" className="quiz-sheet-close" data-quiz-sheet-close="" onClick={onClose}>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="m14.5 5-7 7 7 7" />
				</svg>
				{t('Back to the board', 'Zurück zum Board')}
			</button>
			{ansicht.art !== 'laedt' && (
				<Karte
					ansicht={ansicht}
					namenZeigen={namenZeigen}
					gesperrt={gesperrt}
					onAktion={aktion}
					onAntwort={antworten}
				/>
			)}
		</div>
	)
}
