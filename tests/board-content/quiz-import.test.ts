import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	baueContentQuiz,
	leseQuizQuelle,
	normalisiereFarbe,
	pruefeQuizBereich,
} from '../../scripts/board-content/quiz'
import { baueStandbild } from '../../scripts/board-content/quiz-standbild'
import { Renderer } from '../../scripts/board-content/render'
import { quizFaktor } from '../../src/board/content/quiz'

/**
 * Beleg für ein zweites Modul (Nachtrag Festlegung 7): Folie 1920 × 1080 mit blauem Akzent, im echten Browser
 * gemessen wie beim Import. Ohne Chromium wird übersprungen.
 */
const FIXTURE = join(__dirname, 'fixtures', 'quiz')
const tmp = mkdtempSync(join(tmpdir(), 'quiz-import-'))
let renderer: Renderer | null = null

beforeAll(async () => {
	try {
		renderer = await Renderer.start(join(__dirname, '..', '..', 'public'))
	} catch {
		renderer = null
	}
	// Ohne den Browser von Playwright startet der Import ein installiertes Chrome oder Edge (render.ts). Auf einem
	// ausgelasteten CI-Läufer dauert dieser Start länger als die üblichen 10 Sekunden für einen Hook.
}, 90_000)
afterAll(async () => {
	await renderer?.close()
	rmSync(tmp, { recursive: true, force: true })
})

describe('Quiz auf einer 1920 × 1080-Folie mit blauem Akzent', () => {
	it('Bereich passt, Akzent wird gelesen und normalisiert, Box ergibt Faktor 1,2', async (ctx) => {
		if (!renderer) return ctx.skip()
		const gelesen = leseQuizQuelle(join(FIXTURE, 'quiz.json'))
		mkdirSync(join(tmp, 'f'), { recursive: true })
		const pfad = join(tmp, 'f', 'folie.html')
		writeFileSync(
			pfad,
			readFileSync(join(FIXTURE, 'folie-1920.html'), 'utf8').replace(
				'<!--STANDBILD-->',
				baueStandbild(gelesen.datei, 1920).replace('data-quiz="quiz.json"', 'data-quiz="1"'),
			),
		)
		copyFileSync(join(FIXTURE, 'quiz.json'), join(tmp, 'f', 'quiz.json'))
		const o = await renderer.original(pfad, { breite: 1920, hoehe: 1080 })
		expect(o.quizBereiche).toHaveLength(1)
		const b = o.quizBereiche[0]!
		expect(Math.round(b.box[2]!)).toBe(1296)
		expect(Math.round(b.box[3]!)).toBe(895)
		expect(() => pruefeQuizBereich(b.box, 1920, 'fixture')).not.toThrow()
		expect(normalisiereFarbe(b.akzent)).toBe('#659df2')
		expect(normalisiereFarbe(b.akzentDunkel)).toBe('#2457a8')
		const eintrag = baueContentQuiz(
			1,
			gelesen,
			'fixture',
			'/b/',
			b.box as [number, number, number, number],
			1,
			{ akzent: normalisiereFarbe(b.akzent), akzentDunkel: normalisiereFarbe(b.akzentDunkel) },
		)
		expect(eintrag).toMatchObject({ akzent: '#659df2', akzentDunkel: '#2457a8' })
		expect(quizFaktor(eintrag.box)).toBeCloseTo(1.2, 2)
	}, 60_000)
})
