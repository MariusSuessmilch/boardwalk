/**
 * Fragedatei eines Quiz (`quiz.json` neben `folie.html`): Prüfung und kanonische Form. Gemeinsam genutzt vom Import
 * (`scripts/board-content/quiz.ts`) und vom Client (Karte). Plan `docs/superpowers/plans/2026-11-21-quiz.md`, Abschnitt 3.
 */

import {
	QUIZ_MAX_FRAGEN,
	kanonischeQuizDatei,
	pruefeQuizDatei,
} from '../../../server/content/quiz-check'

/** Prüfung und kanonische Form liegen unter server/content/ (Content-Prüfung im Sync-Image) und werden hier wieder ausgegeben. */
export { QUIZ_MAX_FRAGEN, kanonischeQuizDatei, pruefeQuizDatei }

/** Bezugsmaß der Karte: Sie baut ihren Inhalt immer in 1080 × 746 und wird als Ganzes in die Box eingepasst. */
export const QUIZ_BREITE = 1080
export const QUIZ_HOEHE = 746
/** Folienbreite, bei der der Bereich genau das Bezugsmaß hat (Automation 1600 × 900). */
export const QUIZ_BEZUG_FOLIENBREITE = 1600

/** Faktor, mit dem die Karte in eine Box passt: kleinerer der beiden Quotienten (Box in beliebiger, gleicher Einheit wie das Ziel). */
export function quizFaktor(box: { w: number; h: number }): number {
	return Math.min(box.w / QUIZ_BREITE, box.h / QUIZ_HOEHE)
}

/** Maß des Bereichs in CSS-Pixeln der Folie für eine Folienbreite (1600 → 1080 × 746, 1920 → 1296 × 895). */
export function standbildMass(folienbreite: number): { w: number; h: number } {
	const k = folienbreite / QUIZ_BEZUG_FOLIENBREITE
	return { w: Math.round(QUIZ_BREITE * k), h: Math.round(QUIZ_HOEHE * k) }
}
