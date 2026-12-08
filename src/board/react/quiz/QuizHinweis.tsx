import type { LaufendeFrage } from './hinweis'
import './hinweis.css'

interface Props {
	hinweis: LaufendeFrage | null
	/** „Zur Folie“: springt wie die Navigation zum Quiz-Frame */
	onGo: (frameIndex: number) => void
}

/**
 * Pille oben mittig im Stil des Folgen-Hinweises: „Quiz läuft: Frage 2 von 6“ mit „Zur Folie“, solange eine Frage
 * läuft und die Person nicht auf der Quiz-Folie ist (Folgen ist aus, sie würde die Frage sonst verpassen).
 */
export function QuizHinweis({ hinweis, onGo }: Props) {
	if (!hinweis) return null
	return (
		<div className="quiz-hinweis" data-quiz-hinweis="" role="status">
			<span className="quiz-hinweis-punkt" aria-hidden="true" />
			<span>
				Quiz läuft: Frage {hinweis.frage + 1} von {hinweis.anzahl}
			</span>
			<button type="button" data-quiz-zur-folie="" onClick={() => onGo(hinweis.frameIndex)}>
				Zur Folie
			</button>
		</div>
	)
}
