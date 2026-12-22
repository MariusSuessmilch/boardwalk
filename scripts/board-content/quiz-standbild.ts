/**
 * Standbild des Quiz-Bereichs: die Karte in „bereit“, wie Teilnehmende sie sehen (`src/board/react/quiz/QuizKarte.tsx`,
 * `quiz.css`), mit gleicher Lage von Kopfzeile, Titel, Satz und Fußzeile, damit beim Laden der Karte nichts springt. Der
 * Import setzt es in jeden Quiz-Bereich (`zeichneQuizBereiche` in quiz.ts), auf dem Board liegt die Karte darüber, in der
 * Druckansicht ist es das Quiz. Nur Inline-Stil, keine Klassen, keine eingebundenen Dateien; die Schrift erbt die Folie.
 */
import { QUIZ_BEZUG_FOLIENBREITE, standbildMass } from '../../src/board/content/quiz'
import type { QuizDatei } from '../../src/board/content/types'
import { quizFarben } from '../../src/board/react/quiz/farben'

const maskiere = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Texte des Standbilds, wie die Karte sie in „bereit“ zeigt; die Sprache kommt aus `<html lang>` der Folie. */
const TEXTE = {
	de: {
		fragen: (n: number) => `Quiz mit ${n} ${n === 1 ? 'Frage' : 'Fragen'}`,
		satz: 'Je Frage vier Antworten, eine davon ist richtig. Du antwortest für dich.',
		fuss: 'Die Kursleitung startet das Quiz.',
	},
	en: {
		fragen: (n: number) => `Quiz with ${n} ${n === 1 ? 'question' : 'questions'}`,
		satz: 'Each question has four answers, and one of them is right. You answer on your own.',
		fuss: 'The trainer starts the quiz.',
	},
}
export type StandbildSprache = keyof typeof TEXTE

/** Der Block `<section data-quiz="quiz.json" style="…">…</section>` für eine geprüfte Fragedatei und eine Folienbreite. */
export function baueStandbild(
	datei: QuizDatei,
	folienbreite: number,
	sprache: StandbildSprache = 'de',
	farben: { akzent?: string; akzentDunkel?: string } = {},
): string {
	const { start, aufStart } = quizFarben(farben.akzent, farben.akzentDunkel)
	const t = TEXTE[sprache]
	const k = folienbreite / QUIZ_BEZUG_FOLIENBREITE
	const px = (n: number) => `${+(n * k).toFixed(2)}px`
	const mass = standbildMass(folienbreite)
	const stil = (...teile: string[]) => teile.join('; ')

	const karte = stil(
		'box-sizing: border-box',
		'display: flex',
		'flex-direction: column',
		`gap: ${px(24)}`,
		`width: ${mass.w}px`,
		`height: ${mass.h}px`,
		`padding: ${px(45)} ${px(49)} ${px(41)}`,
		'border: 0',
		`border-radius: ${px(16)}`,
		`background: ${start}`,
		'overflow: hidden',
		`color: ${aufStart}`,
		'font-family: inherit',
		'font-weight: 400',
		'text-align: left',
		'text-transform: none',
		'letter-spacing: normal',
	)
	const zeile = (groesse: number) =>
		stil('margin: 0', `font-size: ${px(groesse)}`, 'font-weight: 600', 'line-height: 1.3')
	const titel = stil(
		'margin: auto 0 0',
		`font-size: ${px(88)}`,
		'font-weight: 700',
		'line-height: 1.02',
		'letter-spacing: -0.02em',
		'text-wrap: balance',
		'color: inherit',
	)
	const satz = stil(
		'margin: 0',
		`max-width: ${px(780)}`,
		`font-size: ${px(30)}`,
		'line-height: 1.35',
	)
	const fuss = stil(
		'display: flex',
		'align-items: center',
		`margin-top: ${px(20)}`,
		`min-height: ${px(72)}`,
	)
	return [
		`<section data-quiz="quiz.json" style="${karte}">`,
		`\t<p style="${zeile(28)}">${t.fragen(datei.fragen.length)}</p>`,
		`\t<h2 style="${titel}">${maskiere(datei.titel)}</h2>`,
		`\t<p style="${satz}">${t.satz}</p>`,
		`\t<div style="${fuss}">`,
		`\t\t<p style="${zeile(28)}">${t.fuss}</p>`,
		'\t</div>',
		'</section>',
		'',
	].join('\n')
}
