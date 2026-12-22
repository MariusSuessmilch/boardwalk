import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { ladeFolie } from '../../scripts/board-content/fragment'
import { leseQuizQuelle, pruefeStandbilder, setzeQuiz } from '../../scripts/board-content/quiz'
import { baueStandbild } from '../../scripts/board-content/quiz-standbild'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach } from 'vitest'

const FIXTURE = join(__dirname, 'fixtures', 'quiz')
const quizJson = () => leseQuizQuelle(join(FIXTURE, 'quiz.json')).datei

const tmp: string[] = []
afterEach(() => {
	for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Folie im Fixture-Format (1920 × 1080) mit `standbild` an der Stelle des Platzhalters; gibt den Pfad zurück. */
function folie1920(standbild: string, quiz = 'quiz.json'): string {
	const dir = mkdtempSync(join(tmpdir(), 'quiz-sb-'))
	tmp.push(dir)
	mkdirSync(join(dir, 'tag02', '20-quiz'), { recursive: true })
	const pfad = join(dir, 'tag02', '20-quiz', 'folie.html')
	writeFileSync(
		pfad,
		readFileSync(join(FIXTURE, 'folie-1920.html'), 'utf8').replace('<!--STANDBILD-->', standbild),
	)
	copyFileSync(join(FIXTURE, quiz), join(dir, 'tag02', '20-quiz', 'quiz.json'))
	return pfad
}

function pruefe(pfad: string): void {
	const geladen = ladeFolie(pfad)
	const liste = setzeQuiz(geladen.doc, pfad)
	pruefeStandbilder(
		geladen.doc,
		liste.map((q) => leseQuizQuelle(q.datei).datei),
		geladen.mass.breite,
		pfad,
	)
}

describe('baueStandbild', () => {
	it('liefert einen Block <section data-quiz="quiz.json" style="…"> ohne Klassen und Dateien', () => {
		const html = baueStandbild(quizJson(), 1600)
		expect(html.startsWith('<section data-quiz="quiz.json" style="')).toBe(true)
		expect(html.trimEnd().endsWith('</section>')).toBe(true)
		expect(html).not.toMatch(/class=|<style|<link|url\(|src=|href=|<script/)
		expect(html).toContain('var(--module-accent, #4a4742)')
		expect(html).toContain('var(--module-accent-dark, #1d1c1a)')
	})

	it('enthält Zeile, Titel, Satz, ein Kreis je Frage und Fußzeile', () => {
		const dom = new JSDOM(baueStandbild(quizJson(), 1600))
		const text = dom.window.document.body.textContent!.replace(/\s+/g, ' ')
		expect(text).toContain('Quiz · 2 Fragen')
		expect(text).toContain('Mini-Quiz')
		expect(text).toContain(
			'Je Frage vier Antworten, eine davon ist richtig. Du antwortest für dich.',
		)
		expect(text).toContain('Die Kursleitung startet das Quiz.')
		expect(dom.window.document.querySelectorAll('ol > li')).toHaveLength(2)
	})

	it('Maß je Folienformat: 1600 → 1080 × 746, 1920 → 1296 × 895', () => {
		expect(baueStandbild(quizJson(), 1600)).toMatch(/width: 1080px; height: 746px/)
		expect(baueStandbild(quizJson(), 1920)).toMatch(/width: 1296px; height: 895px/)
	})

	it('Singular bei einer Frage, Zeichen im Titel werden maskiert', () => {
		const d = { ...quizJson(), titel: 'A & B <i>', fragen: quizJson().fragen.slice(0, 1) }
		const html = baueStandbild(d, 1600)
		expect(html).toContain('Quiz · 1 Frage<')
		expect(html).toContain('A &amp; B &lt;i&gt;')
	})

	it('ist stabil: zweimal erzeugt gibt dasselbe', () => {
		expect(baueStandbild(quizJson(), 1920)).toBe(baueStandbild(quizJson(), 1920))
	})
})

describe('pruefeStandbilder (Import, Festlegung 4)', () => {
	it('der erzeugte Block besteht, auch mit anderem Leerraum und anderer Attributreihenfolge', () => {
		const block = baueStandbild(quizJson(), 1920)
		expect(() => pruefe(folie1920(block))).not.toThrow()
		const umgebaut = block
			.replace(/\s+/g, ' ')
			.replace('<section data-quiz="quiz.json" style="', '<section style="')
			.replace('">', '" data-quiz="quiz.json">')
		expect(() => pruefe(folie1920(umgebaut))).not.toThrow()
	})

	it('ein älteres Standbild mit Streifen an der linken Kante bleibt gültig', () => {
		const alt = baueStandbild(quizJson(), 1920).replace(
			'border-radius: 19.2px',
			'border-left: 6px solid var(--module-accent, #4a4742); border-radius: 19.2px',
		)
		expect(alt).toContain('border-left')
		expect(() => pruefe(folie1920(alt))).not.toThrow()
	})

	it('ein geänderter Titel in der Fragedatei fällt auf', () => {
		const block = baueStandbild({ ...quizJson(), titel: 'Alter Titel' }, 1920)
		expect(() => pruefe(folie1920(block))).toThrow(
			/Standbild passt nicht zur Fragedatei\. .* zeichnet der Import es selbst/,
		)
	})

	it('eine andere Fragenzahl fällt auf', () => {
		const eine = { ...quizJson(), fragen: quizJson().fragen.slice(0, 1) }
		expect(() => pruefe(folie1920(baueStandbild(eine, 1920)))).toThrow(/Standbild passt nicht/)
	})

	it('ein von Hand verändertes Standbild fällt auf', () => {
		const block = baueStandbild(quizJson(), 1920).replace('font-size: 67.2px', 'font-size: 60px')
		expect(block).toContain('font-size: 60px')
		expect(() => pruefe(folie1920(block))).toThrow(/Standbild passt nicht/)
		const text = baueStandbild(quizJson(), 1920).replace('Die Kursleitung', 'Der Trainer')
		expect(() => pruefe(folie1920(text))).toThrow(/Standbild passt nicht/)
	})

	it('ein Standbild für das falsche Folienformat fällt auf', () => {
		expect(() => pruefe(folie1920(baueStandbild(quizJson(), 1600)))).toThrow(
			/Standbild passt nicht/,
		)
	})

	it('die Meldung nennt Folie und Nummer des Bereichs', () => {
		const pfad = folie1920('<section data-quiz="quiz.json"><p>Hand</p></section>')
		expect(() => pruefe(pfad)).toThrow(/folie\.html.*Bereich 1/)
	})
})
