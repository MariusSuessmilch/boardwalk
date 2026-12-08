import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { captureLogger, tempDataDir } from './helpers.js'
import {
	QUIZ_ABLAGE_MAX_BYTES,
	dateiAblage,
	ladeQuizAblage,
	quizAblagePfad,
	schreibeQuizAblage,
} from '../quiz-ablage.js'
import type { QuizDurchlauf } from '../quiz-regeln.js'
import { createBoardPersistence } from '../persistence.js'

let dir: string
beforeEach(() => {
	dir = tempDataDir()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const durchlauf = (): QuizDurchlauf => ({
	lauf: 'Xy3kP0aQ9bR_',
	hash: '0a1b2c3d4e5f',
	anzahl: 3,
	begonnen: '2026-11-23T09:12:00.000Z',
	personen: {
		'3f2a9c01d4e5b6a7': { name: 'Anna Teil', seit: 1763889120000, antworten: [2, null, null] },
	},
})

describe('Pfad', () => {
	it('liegt im Ordner des Boards', () => {
		expect(quizAblagePfad('/d', { courseId: 'k1', modul: 'primary' })).toBe('/d/k1/quiz.json')
		expect(quizAblagePfad('/d', { courseId: 'k1', modul: 'trail' })).toBe('/d/k1/trail/quiz.json')
	})
})

describe('Ablage', () => {
	it('schreiben und lesen ergibt dasselbe, kein .tmp bleibt', async () => {
		const datei = quizAblagePfad(dir, { courseId: 'k1', modul: 'trail' })
		const quizze = { 'frame:q#1': durchlauf() }
		await schreibeQuizAblage(datei, quizze)
		const { logger } = captureLogger()
		expect(await ladeQuizAblage(datei, logger)).toEqual(quizze)
		expect(JSON.parse(readFileSync(datei, 'utf-8'))).toMatchObject({ version: 1 })
		expect(readdirSync(join(dir, 'k1', 'trail')).filter((n) => n.endsWith('.tmp'))).toEqual([])
	})

	it('fehlende Datei ist leer', async () => {
		const { logger, lines } = captureLogger()
		expect(await ladeQuizAblage(join(dir, 'gibt-es-nicht', 'quiz.json'), logger)).toEqual({})
		expect(lines.filter((l) => l.level >= 50)).toEqual([])
	})

	it('leere Ablage löscht die Datei', async () => {
		const datei = quizAblagePfad(dir, { courseId: 'k1', modul: 'primary' })
		await schreibeQuizAblage(datei, { 'frame:q#1': durchlauf() })
		expect(existsSync(datei)).toBe(true)
		await schreibeQuizAblage(datei, {})
		expect(existsSync(datei)).toBe(false)
		// nochmal ohne Datei: kein Fehler
		await schreibeQuizAblage(datei, {})
	})

	it.each([
		['kein JSON', 'das ist {kein json'],
		['falsche Version', JSON.stringify({ version: 2, quizze: {} })],
		['falsche Form', JSON.stringify({ version: 1, quizze: { 'frame:q#1': { lauf: 'x' } } })],
		['falscher Schlüssel', JSON.stringify({ version: 1, quizze: { 'q#1': durchlauf() } })],
		[
			'falsche Antwortenlänge',
			JSON.stringify({
				version: 1,
				quizze: { 'frame:q#1': { ...durchlauf(), anzahl: 5 } },
			}),
		],
	])('kaputte Datei (%s) wird beiseitegelegt', async (_name, inhalt) => {
		const datei = quizAblagePfad(dir, { courseId: 'k1', modul: 'primary' })
		mkdirSync(join(dir, 'k1'), { recursive: true })
		writeFileSync(datei, inhalt)
		const { logger, lines } = captureLogger()
		expect(await ladeQuizAblage(datei, logger)).toEqual({})
		expect(existsSync(datei)).toBe(false)
		const kaputt = readdirSync(join(dir, 'k1')).filter((n) => n.startsWith('quiz.json.kaputt-'))
		expect(kaputt).toHaveLength(1)
		expect(readFileSync(join(dir, 'k1', kaputt[0]), 'utf-8')).toBe(inhalt)
		expect(lines.some((l) => l.level === 50 && l.msg?.startsWith('Quiz-Ablage nicht lesbar'))).toBe(
			true,
		)
	})

	it('Datei über der Grenze gilt wie kaputt, die Meldung nennt die Grenze aus der Konstante', async () => {
		const datei = quizAblagePfad(dir, { courseId: 'k1', modul: 'primary' })
		mkdirSync(join(dir, 'k1'), { recursive: true })
		writeFileSync(datei, ' '.repeat(QUIZ_ABLAGE_MAX_BYTES + 1))
		const { logger, lines } = captureLogger()
		expect(await ladeQuizAblage(datei, logger)).toEqual({})
		expect(existsSync(datei)).toBe(false)
		const meldung = lines.find((l) => l.msg?.startsWith('Quiz-Ablage nicht lesbar'))
		expect(meldung?.grund).toBe(`über ${QUIZ_ABLAGE_MAX_BYTES / (1024 * 1024)} MiB`)
	})
})

describe('Größe', () => {
	it('die größte erlaubte Ablage (50 Quizze, 300 Personen, 20 Fragen) wird geschrieben und wieder geladen', async () => {
		const datei = quizAblagePfad(dir, { courseId: 'k1', modul: 'primary' })
		const quizze: Record<string, QuizDurchlauf> = {}
		for (let q = 1; q <= 50; q++) {
			const personen: QuizDurchlauf['personen'] = {}
			for (let p = 0; p < 300; p++) {
				personen[`gast/k-2026-11-21-trail-a1b2c3/1/${String(p).padStart(16, '0')}`] = {
					name: `Teilnehmerin mit einem recht langen Namen ${p}`,
					seit: 1763889120000 + p,
					antworten: Array.from({ length: 20 }, (_, i) =>
						i % 5 === 4 ? null : ((i % 4) as 0 | 1 | 2 | 3),
					),
				}
			}
			quizze[`frame:quiz-${q}#1`] = { ...durchlauf(), anzahl: 20, personen }
		}
		await schreibeQuizAblage(datei, quizze)
		expect(statSync(datei).size).toBeGreaterThan(1024 * 1024)
		expect(statSync(datei).size).toBeLessThanOrEqual(QUIZ_ABLAGE_MAX_BYTES)
		const { logger, lines } = captureLogger()
		expect(await ladeQuizAblage(datei, logger)).toEqual(quizze)
		expect(lines.filter((l) => l.level >= 50)).toEqual([])
	})
})

describe('Zurücksetzen', () => {
	it('entfernt quiz.json und alle quiz.json.kaputt-* des Boards, nichts anderes', async () => {
		const { logger } = captureLogger()
		const ablage = dateiAblage(dir, logger)
		const board = { courseId: 'k1', modul: 'primary' } as const
		mkdirSync(join(dir, 'k1', 'trail'), { recursive: true })
		writeFileSync(join(dir, 'k1', 'quiz.json'), '{}')
		writeFileSync(join(dir, 'k1', 'quiz.json.kaputt-2026-11-21T10-00-00'), 'Anna')
		writeFileSync(join(dir, 'k1', 'kurs.bin'), 'x')
		writeFileSync(join(dir, 'k1', 'trail', 'quiz.json.kaputt-2026-11-21T10-00-00'), 'x')
		await ablage.zuruecksetzen?.(board)
		expect(readdirSync(join(dir, 'k1')).sort()).toEqual(['kurs.bin', 'trail'])
		expect(readdirSync(join(dir, 'k1', 'trail'))).toHaveLength(1)
		// ohne Ordner: kein Fehler
		await ablage.zuruecksetzen?.({ courseId: 'nichts', modul: 'primary' })
	})
})

describe('Dokument-Ablage', () => {
	it('hasDocuments sieht ein Board mit nur quiz.json nicht', async () => {
		const { logger } = captureLogger()
		const persistence = createBoardPersistence({ dataDir: dir, logger })
		await schreibeQuizAblage(quizAblagePfad(dir, { courseId: 'k1', modul: 'primary' }), {
			'frame:q#1': durchlauf(),
		})
		await schreibeQuizAblage(quizAblagePfad(dir, { courseId: 'k1', modul: 'trail' }), {
			'frame:q#1': durchlauf(),
		})
		expect(await persistence.hasDocuments('k1', 'primary')).toBe(false)
		expect(await persistence.hasDocuments('k1', 'trail')).toBe(false)
		expect(await persistence.listBoards()).toEqual([])
	})
})
