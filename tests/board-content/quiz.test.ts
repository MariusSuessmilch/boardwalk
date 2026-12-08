import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { baueFragment, ladeFolie } from '../../scripts/board-content/fragment'
import { pruefeLokaleFolie } from '../../scripts/board-content/lokal'
import {
	baueContentQuiz,
	leseQuizQuelle,
	normalisiereFarbe,
	pruefeQuizBereich,
	quizAusgabeDatei,
	quizDateienVon,
	setzeQuiz,
} from '../../scripts/board-content/quiz'
import type { ContentFrame } from '../../src/board/content/types'

const FIXTURE = join(__dirname, 'fixtures', 'quiz')
const tmp: string[] = []
afterEach(() => {
	for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Folienordner mit folie.html (Körper `koerper`) und Dateien (Name → Inhalt); gibt den Pfad der folie.html zurück. */
function folie(koerper: string, dateien: Record<string, string | Buffer> = {}): string {
	const dir = mkdtempSync(join(tmpdir(), 'quiz-'))
	tmp.push(dir)
	mkdirSync(join(dir, 'tag02', '20-quiz'), { recursive: true })
	const pfad = join(dir, 'tag02', '20-quiz', 'folie.html')
	writeFileSync(
		pfad,
		`<!DOCTYPE html><html lang="de"><head><title>Quiz</title></head><body>${koerper}</body></html>`,
	)
	for (const [name, inhalt] of Object.entries(dateien))
		writeFileSync(join(dir, 'tag02', '20-quiz', name), inhalt)
	copyFileSync(join(FIXTURE, 'quiz.json'), join(dir, 'tag02', 'aussen.json'))
	copyFileSync(join(FIXTURE, 'quiz.json'), join(dir, 'tag02', '20-quiz', 'quiz.json'))
	return pfad
}

const bereich = (datei: string, innen = '<p>Standbild</p>') =>
	`<div class="quiz" data-quiz="${datei}">${innen}</div>`

describe('setzeQuiz', () => {
	it('nummeriert zwei Bereiche in Dokumentreihenfolge, das Fragment trägt die Nummer', () => {
		const pfad = folie(`${bereich('quiz.json')}${bereich('quiz.json')}`)
		const geladen = ladeFolie(pfad)
		const liste = setzeQuiz(geladen.doc, pfad)
		expect(liste.map((q) => [q.nr, q.datei.split('/').pop()])).toEqual([
			[1, 'quiz.json'],
			[2, 'quiz.json'],
		])
		const fragment = baueFragment(geladen, { url: (u: string) => u })
		expect(fragment).toContain('data-quiz="1"')
		expect(fragment).toContain('data-quiz="2"')
		expect(fragment).not.toContain('quiz.json')
	})

	it('Folie ohne Bereich: leere Liste', () => {
		const pfad = folie('<p>Nichts</p>')
		expect(setzeQuiz(ladeFolie(pfad).doc, pfad)).toEqual([])
	})

	it.each([
		['fehlende Datei', bereich('fehlt.json'), {}, /gibt es nicht/],
		[
			'Datei außerhalb des Ordners',
			bereich('../aussen.json'),
			{},
			/aus dem Ordner der Folie hinaus/,
		],
		['falsche Endung', bereich('quiz.txt'), { 'quiz.txt': '{}' }, /keine \.json-Datei/],
		[
			'Datei über 64 KB',
			bereich('gross.json'),
			{ 'gross.json': 'x'.repeat(64 * 1024 + 1) },
			/64 KB/,
		],
		['leeres Attribut', bereich(''), {}, /ohne Datei/],
		['Bereich im Bereich', bereich('quiz.json', bereich('quiz.json')), {}, /Bereich im Bereich/],
		[
			'interaktiver Bereich im Bereich',
			bereich(
				'quiz.json',
				'<div data-interaktiv="spiel.html"><button data-interaktiv-start></button></div>',
			),
			{},
			/data-interaktiv/,
		],
		['data-miro im Bereich', bereich('quiz.json', '<p data-miro="code">x</p>'), {}, /data-miro/],
		[
			'Link im Bereich',
			bereich('quiz.json', '<a href="https://example.org">x</a>'),
			{},
			/a\[href\]/,
		],
	])('wirft bei %s', (_name, koerper, dateien, meldung) => {
		const pfad = folie(koerper, dateien)
		expect(() => setzeQuiz(ladeFolie(pfad).doc, pfad)).toThrow(meldung)
	})
})

describe('leseQuizQuelle', () => {
	it('gibt Datei, bereinigten Text und 12-stelligen Hash zurück', () => {
		const q = leseQuizQuelle(join(FIXTURE, 'quiz.json'))
		expect(q.datei.titel).toBe('Mini-Quiz')
		expect(q.hash).toMatch(/^[0-9a-f]{12}$/)
		expect(q.json.endsWith('\n')).toBe(true)
		expect(q.json.startsWith('{\n\t"titel"')).toBe(true)
	})

	it('gleiche Fragen in anderem Format ergeben denselben Hash, eine geänderte Antwort einen anderen', () => {
		const a = leseQuizQuelle(join(FIXTURE, 'quiz.json'))
		const b = leseQuizQuelle(join(FIXTURE, 'quiz-kompakt.json'))
		const c = leseQuizQuelle(join(FIXTURE, 'quiz-geaendert.json'))
		expect(b.hash).toBe(a.hash)
		expect(b.json).toBe(a.json)
		expect(c.hash).not.toBe(a.hash)
	})

	it('wirft bei ungültigem JSON und ungültigem Inhalt mit Dateiname', () => {
		const pfad = folie('', { 'kaputt.json': '{', 'leer.json': '{"titel":"x","fragen":[]}' })
		const ordner = pfad.replace(/folie\.html$/, '')
		expect(() => leseQuizQuelle(join(ordner, 'kaputt.json'))).toThrow(/kaputt\.json/)
		expect(() => leseQuizQuelle(join(ordner, 'leer.json'))).toThrow(/leer\.json.*Fragen/)
	})
})

describe('baueContentQuiz', () => {
	it('rechnet die Box mit skaliere um und trägt Titel, URL, Hash und Zahl der Fragen ein', () => {
		const q = leseQuizQuelle(join(FIXTURE, 'quiz.json'))
		const eintrag = baueContentQuiz(
			1,
			q,
			'lokal-quiz-n8n',
			'/board-content/primary/',
			[100, 200, 800, 400],
			2,
		)
		expect(eintrag).toEqual({
			nr: 1,
			titel: 'Mini-Quiz',
			url: '/board-content/primary/quiz/lokal-quiz-n8n-1.json',
			hash: q.hash,
			anzahl: 2,
			box: { x: 200, y: 400, w: 1600, h: 800 },
		})
	})
})

describe('Ausgabedateien', () => {
	it('quizAusgabeDatei und quizDateienVon nennen quiz/<slug>-<n>.json', () => {
		expect(quizAusgabeDatei('lokal-quiz-n8n', 1)).toBe('quiz/lokal-quiz-n8n-1.json')
		const frame = {
			quiz: [
				{ nr: 1, url: '/board-content/primary/quiz/lokal-quiz-n8n-1.json' },
				{ nr: 2, url: '/board-content/primary/quiz/lokal-quiz-n8n-2.json' },
			],
		} as unknown as ContentFrame
		expect(quizDateienVon(frame, '/aus', '/board-content/primary/')).toEqual([
			'/aus/quiz/lokal-quiz-n8n-1.json',
			'/aus/quiz/lokal-quiz-n8n-2.json',
		])
		expect(quizDateienVon({} as ContentFrame, '/aus', '/b/')).toEqual([])
	})
})

describe('lokale Folien', () => {
	it('Quiz-Bereiche sind erlaubt, interaktive Bereiche nicht', () => {
		expect(() => pruefeLokaleFolie('p/folie.html', 0)).not.toThrow()
		expect(() => pruefeLokaleFolie('p/folie.html', 1)).toThrow(/keine interaktiven Bereiche/)
	})
})

describe('pruefeQuizBereich (Festlegung 2)', () => {
	const ok =
		(w: number, h: number, folie = 1600) =>
		() =>
			pruefeQuizBereich([0, 0, w, h], folie, 'folie.html')

	it('nimmt das Bezugsmaß 1080 × 746 auf 1600 und 1296 × 895 auf 1920 an', () => {
		expect(ok(1080, 746)).not.toThrow()
		expect(ok(1296, 895, 1920)).not.toThrow()
	})

	it('Verhältnis an den Grenzen 1,40 und 1,50 gilt', () => {
		expect(ok(1050, 750)).not.toThrow()
		expect(ok(1050, 700)).not.toThrow()
	})

	it('zu schmal (Verhältnis unter 1,40): Abbruch mit Soll und Ist', () => {
		expect(ok(1000, 746)).toThrow(/1,40 bis 1,50.*1,34/)
	})

	it('zu flach (Verhältnis über 1,50): Abbruch mit Soll und Ist', () => {
		expect(ok(1200, 746)).toThrow(/1,40 bis 1,50.*1,61/)
	})

	it('zu klein (Breite unter 60 % der Folienbreite): Abbruch mit Soll und Ist', () => {
		expect(ok(900, 620)).toThrow(/mindestens 960.*900/)
		expect(ok(1100, 760, 1920)).toThrow(/mindestens 1152.*1100/)
	})

	it('die Meldung nennt die Folie', () => {
		expect(ok(1000, 746)).toThrow(/folie\.html/)
	})
})

describe('normalisiereFarbe (Festlegung 3)', () => {
	it.each([
		['#CC8A7A', '#cc8a7a'],
		['  #b3705f ', '#b3705f'],
		['#fa0', '#ffaa00'],
		['rgb(101, 157, 242)', '#659df2'],
		['RGB(36 87 168)', '#2457a8'],
		['rgba(252, 214, 0, 1)', '#fcd600'],
	])('%s wird %s', (roh, soll) => {
		expect(normalisiereFarbe(roh)).toBe(soll)
	})

	it.each([
		[''],
		['   '],
		['red'],
		['var(--x)'],
		['rgb(300, 0, 0)'],
		['rgba(0, 0, 0, 0.5)'],
		['#12'],
	])('Unlesbares („%s“) fällt weg', (roh) => {
		expect(normalisiereFarbe(roh)).toBeUndefined()
	})

	it('undefined bleibt undefined', () => {
		expect(normalisiereFarbe(undefined)).toBeUndefined()
	})
})

describe('baueContentQuiz mit Akzent', () => {
	it('trägt akzent und akzentDunkel ein, wo sie lesbar sind, sonst keine Felder', () => {
		const q = leseQuizQuelle(join(FIXTURE, 'quiz.json'))
		const mit = baueContentQuiz(1, q, 's', '/b/', [0, 0, 100, 70], 1, {
			akzent: '#659df2',
			akzentDunkel: '#2457a8',
		})
		expect(mit).toMatchObject({ akzent: '#659df2', akzentDunkel: '#2457a8' })
		const ohne = baueContentQuiz(1, q, 's', '/b/', [0, 0, 100, 70], 1, {})
		expect(Object.keys(ohne)).not.toContain('akzent')
		expect(Object.keys(ohne)).not.toContain('akzentDunkel')
	})
})
