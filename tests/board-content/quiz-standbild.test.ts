import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { ladeFolie } from '../../scripts/board-content/fragment'
import { applyDrawnAreas } from '../../scripts/board-content/drawn-areas'
import {
	leseAkzent,
	leseQuizQuelle,
	setzeQuiz,
	zeichneQuizBereiche,
} from '../../scripts/board-content/quiz'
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

describe('baueStandbild', () => {
	it('liefert einen Block <section data-quiz="quiz.json" style="…"> ohne Klassen und Dateien', () => {
		const html = baueStandbild(quizJson(), 1600)
		expect(html.startsWith('<section data-quiz="quiz.json" style="')).toBe(true)
		expect(html.trimEnd().endsWith('</section>')).toBe(true)
		expect(html).not.toMatch(/class=|<style|<link|url\(|src=|href=|<script/)
		expect(html).toContain('background: #4a4742')
	})

	it('enthält Zeile, Titel, Satz und Fußzeile', () => {
		const dom = new JSDOM(baueStandbild(quizJson(), 1600))
		const text = dom.window.document.body.textContent!.replace(/\s+/g, ' ')
		expect(text).toContain('Quiz mit 2 Fragen')
		expect(text).toContain('Mini-Quiz')
		expect(text).toContain(
			'Je Frage vier Antworten, eine davon ist richtig. Du antwortest für dich.',
		)
		expect(text).toContain('Die Kursleitung startet das Quiz.')
	})

	it('Maß je Folienformat: 1600 → 1080 × 746, 1920 → 1296 × 895', () => {
		expect(baueStandbild(quizJson(), 1600)).toMatch(/width: 1080px; height: 746px/)
		expect(baueStandbild(quizJson(), 1920)).toMatch(/width: 1296px; height: 895px/)
	})

	it('Singular bei einer Frage, Zeichen im Titel werden maskiert', () => {
		const d = { ...quizJson(), titel: 'A & B <i>', fragen: quizJson().fragen.slice(0, 1) }
		const html = baueStandbild(d, 1600)
		expect(html).toContain('Quiz mit 1 Frage<')
		expect(html).toContain('A &amp; B &lt;i&gt;')
	})

	it('ist stabil: zweimal erzeugt gibt dasselbe', () => {
		expect(baueStandbild(quizJson(), 1920)).toBe(baueStandbild(quizJson(), 1920))
	})
})

describe('zeichneQuizBereiche (Import)', () => {
	const zeichne = (pfad: string) => {
		const { doc, mass } = ladeFolie(pfad)
		const dateien = setzeQuiz(doc, pfad).map((q) => leseQuizQuelle(q.datei).datei)
		applyDrawnAreas(doc, zeichneQuizBereiche(doc, dateien, mass.breite, pfad))
		return doc.querySelector('[data-quiz]')!
	}

	it('zeichnet den Bereich in Sprache, Maß und Farbe der Folie', () => {
		const el = zeichne(folie1920('<section data-quiz="quiz.json"></section>'))
		expect(el.textContent).toContain('Quiz mit 2 Fragen')
		expect(el.getAttribute('style')).toContain('width: 1296px')
		expect(el.getAttribute('style')).toContain('background: #2457a8')
	})

	it('ersetzt ein Standbild von Hand, auch eines aus der Zeit, in der es in der Folie stand', () => {
		const alt = `<section data-quiz="quiz.json" style="margin-left: 8px; border: 1px solid #e2e0dc; background: #fff"><p>QUIZ · 9 FRAGEN</p></section>`
		const el = zeichne(folie1920(alt))
		expect(el.textContent).not.toContain('9 FRAGEN')
		expect(el.textContent).toContain('Mini-Quiz')
		expect((el as HTMLElement).style.background).toMatch(/36, 87, 168|2457a8/)
		expect((el as HTMLElement).style.marginLeft).toBe('8px')
	})
})

describe('leseAkzent', () => {
	const akzent = (kopf: string, body = '') => {
		const dir = mkdtempSync(join(tmpdir(), 'quiz-akzent-'))
		tmp.push(dir)
		writeFileSync(
			join(dir, 'theme.css'),
			':root { --module-accent: #111111; --module-accent-dark: #222222 }',
		)
		return leseAkzent(
			new JSDOM(`<head>${kopf}</head><body ${body}></body>`).window.document,
			join(dir, 'folie.html'),
		)
	}
	const THEME = '<link rel="stylesheet" href="theme.css" />'
	it('liest das Stylesheet, die letzte Angabe gilt', () => {
		expect(akzent(THEME)).toEqual({ akzent: '#111111', akzentDunkel: '#222222' })
		expect(akzent(`${THEME}<style>:root { --module-accent: #ABC; }</style>`)).toEqual({
			akzent: '#aabbcc',
			akzentDunkel: '#222222',
		})
		expect(akzent(THEME, 'style="--module-accent: #333333"').akzent).toBe('#333333')
	})
	it('löst einen Verweis auf, überspringt Kommentare und Unlesbares', () => {
		expect(
			akzent(
				'<style>:root { --brand: #0a0b0c; --module-accent: var(--brand); /* --module-accent: #fff; */ --module-accent-dark: oklch(0.5 0.1 20) }</style>',
			),
		).toEqual({ akzent: '#0a0b0c', akzentDunkel: undefined })
	})
})
