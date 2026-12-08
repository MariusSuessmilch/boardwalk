import { quizSchluessel, type QuizSteuerung } from '../../../../server/board/quiz-protokoll'
import type { ContentFrame } from '../../content/types'

export interface LaufendeFrage {
	/** Index des Quiz-Frames in `frames` (Ziel von „Zur Folie“) */
	frameIndex: number
	/** 0-basiert */
	frage: number
	anzahl: number
}

/**
 * Das erste Quiz in Kursreihenfolge, dessen Frage läuft, während die Person nicht auf seiner Folie ist (andere Folie
 * oder Übersicht). Teilnehmende bekommen keinen Hinweis auf eine ausgeblendete Folie (die Abdeckung kündigt nichts an),
 * Staff schon. Plan Quiz, 5.3.
 */
export function laufendeFrage(
	steuerungen: ReadonlyMap<string, QuizSteuerung>,
	frames: readonly ContentFrame[],
	aktuelleFrameId: string | null,
	hidden: ReadonlySet<string>,
	staff: boolean,
): LaufendeFrage | null {
	for (let i = 0; i < frames.length; i++) {
		const frame = frames[i]!
		if (!frame.quiz?.length || frame.id === aktuelleFrameId) continue
		if (!staff && hidden.has(frame.id)) continue
		for (const q of frame.quiz) {
			const s = steuerungen.get(quizSchluessel(frame.id, q.nr))
			if (s?.phase === 'frage') return { frameIndex: i, frage: s.frage, anzahl: s.anzahl }
		}
	}
	return null
}
