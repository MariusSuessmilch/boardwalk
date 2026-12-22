/**
 * Standbild des Quiz-Bereichs aus einer Hand. Der Block sieht aus wie die Karte in „bereit“ für Teilnehmende
 * (`src/board/react/quiz/QuizKarte.tsx`, `quiz.css`): gleiche Lage von Kopfzeile, Titel, Satz, Kreisen und Fußzeile, damit
 * beim Laden der Karte nichts springt. Nur Inline-Stil, keine Klassen, keine eingebundenen Dateien; die Schrift erbt die
 * Folie, die Farben kommen über `--module-accent` und `--module-accent-dark` der Folie.
 *
 *   ./node_modules/.bin/tsx scripts/board-content/quiz-standbild.ts <quiz.json> [--folie 1600x900|1920x1080]
 *     [--sprache en|de]
 *
 * Der Import (`pruefeStandbilder` in quiz.ts) vergleicht den Bereich der Folie mit diesem Block.
 */
import { pathToFileURL } from 'node:url'
import { QUIZ_BEZUG_FOLIENBREITE, standbildMass } from '../../src/board/content/quiz'
import type { QuizDatei } from '../../src/board/content/types'

export const FOLIENFORMATE = ['1600x900', '1920x1080'] as const

const AKZENT = 'var(--module-accent, #4a4742)'
const AKZENT_DUNKEL = 'var(--module-accent-dark, #1d1c1a)'

const maskiere = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Texte des Standbilds, wie die Karte sie in „bereit“ zeigt; die Sprache kommt aus `<html lang>` der Folie. */
const TEXTE = {
	de: {
		fragen: (n: number) => `Quiz · ${n} ${n === 1 ? 'Frage' : 'Fragen'}`,
		satz: 'Je Frage vier Antworten, eine davon ist richtig. Du antwortest für dich.',
		fuss: 'Die Kursleitung startet das Quiz.',
	},
	en: {
		fragen: (n: number) => `Quiz · ${n} ${n === 1 ? 'question' : 'questions'}`,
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
): string {
	const t = TEXTE[sprache]
	const k = folienbreite / QUIZ_BEZUG_FOLIENBREITE
	const px = (n: number) => `${+(n * k).toFixed(2)}px`
	const mass = standbildMass(folienbreite)
	const n = datei.fragen.length
	const stil = (...teile: string[]) => teile.join('; ')

	const karte = stil(
		'box-sizing: border-box',
		'display: flex',
		'flex-direction: column',
		`gap: ${px(20)}`,
		`width: ${mass.w}px`,
		`height: ${mass.h}px`,
		`padding: ${px(36)} ${px(44)} ${px(32)} ${px(52)}`,
		`border: ${px(1)} solid #e2e0dc`,
		`border-left: ${px(5)} solid ${AKZENT}`,
		`border-radius: ${px(16)}`,
		'background: #fff',
		'overflow: hidden',
		'color: #1d1c1a',
		'font-family: inherit',
		'font-weight: 400',
		'text-align: left',
		'text-transform: none',
		'letter-spacing: normal',
	)
	const kopf = stil(
		'display: flex',
		'align-items: center',
		`gap: ${px(20)}`,
		`min-height: ${px(40)}`,
	)
	const ueber = stil(
		'margin: 0',
		`font-size: ${px(15)}`,
		'font-weight: 700',
		`letter-spacing: ${px(2)}`,
		'text-transform: uppercase',
		'line-height: 1.2',
		`color: ${AKZENT_DUNKEL}`,
	)
	const titel = stil(
		'margin: 0',
		`font-size: ${px(56)}`,
		'font-weight: 700',
		'line-height: 1.1',
		'color: #1d1c1a',
	)
	const satz = stil(
		'margin: 0',
		`font-size: ${px(26)}`,
		'font-weight: 400',
		'line-height: 1.35',
		'color: #4a4742',
	)
	const kreise = stil(
		'display: flex',
		'flex-wrap: wrap',
		`gap: ${px(12)}`,
		`margin: ${px(8)} 0 0`,
		'padding: 0',
		'list-style: none',
	)
	const kreis = stil(
		'display: grid',
		'place-items: center',
		'margin: 0',
		`width: ${px(52)}`,
		`height: ${px(52)}`,
		'border-radius: 50%',
		`background: color-mix(in srgb, ${AKZENT} 12%, #fff)`,
		`font-size: ${px(24)}`,
		'font-weight: 700',
		'line-height: normal',
		'color: #1d1c1a',
	)
	const fuss = stil(
		'display: flex',
		'flex-wrap: wrap',
		'align-items: center',
		`gap: ${px(10)} ${px(20)}`,
		'margin-top: auto',
		`min-height: ${px(52)}`,
	)
	const fussText = stil(
		'margin: 0',
		'flex: 1',
		`font-size: ${px(20)}`,
		'font-weight: 500',
		'line-height: 1.3',
		'color: #1d1c1a',
	)

	const kreiseHtml = datei.fragen
		.map((_, i) => `\t\t\t<li style="${kreis}">${i + 1}</li>`)
		.join('\n')
	return [
		`<section data-quiz="quiz.json" style="${karte}">`,
		`\t<div style="${kopf}">`,
		`\t\t<p style="${ueber}">${t.fragen(n)}</p>`,
		'\t</div>',
		`\t<h2 style="${titel}">${maskiere(datei.titel)}</h2>`,
		`\t<p style="${satz}">${t.satz}</p>`,
		`\t<ol style="${kreise}">`,
		kreiseHtml,
		'\t</ol>',
		`\t<div style="${fuss}">`,
		`\t\t<p style="${fussText}">${t.fuss}</p>`,
		'\t</div>',
		'</section>',
		'',
	].join('\n')
}

function nutzung(): never {
	console.error(
		'Aufruf: ./node_modules/.bin/tsx scripts/board-content/quiz-standbild.ts <quiz.json> [--folie 1600x900|1920x1080] [--sprache en|de]',
	)
	process.exit(1)
}

async function main(argv: string[]): Promise<number> {
	let datei: string | undefined
	let folie = '1600x900'
	let sprache: StandbildSprache = 'en'
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!
		if (a === '--folie') {
			const wert = argv[++i]
			if (!wert) nutzung()
			folie = wert
		} else if (a === '--sprache') {
			const wert = argv[++i]
			if (wert !== 'en' && wert !== 'de') nutzung()
			sprache = wert
		} else if (a.startsWith('--')) nutzung()
		else if (datei === undefined) datei = a
		else nutzung()
	}
	if (!datei) nutzung()
	if (!(FOLIENFORMATE as readonly string[]).includes(folie)) {
		console.error(`Folienformat „${folie}“ gibt es nicht (erlaubt: ${FOLIENFORMATE.join(', ')})`)
		return 1
	}
	const { leseQuizQuelle } = await import('./quiz')
	try {
		const gelesen = leseQuizQuelle(datei)
		process.stdout.write(baueStandbild(gelesen.datei, Number(folie.split('x')[0]), sprache))
		return 0
	} catch (fehler) {
		console.error((fehler as Error).message)
		return 1
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main(process.argv.slice(2)).then((code) => process.exit(code))
}
