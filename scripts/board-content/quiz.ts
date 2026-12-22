/**
 * Quiz-Bereiche einer Folie (Board: src/board/react/quiz/). Plan docs/superpowers/plans/2026-11-21-quiz.md, Abschnitt 3.
 *
 * In folie.html zeichnet ein Element mit data-quiz="<datei>.json" den Bereich aus; die Datei liegt im Ordner der Folie
 * (höchstens 64 KB, Format siehe src/board/content/quiz.ts). In den Bereich zeichnet der Import das
 * Standbild (gewöhnlicher Folieninhalt, Treue-Check wie sonst). Der Import nummeriert die Bereiche in Dokumentreihenfolge (data-quiz="<n>"), prüft die Datei,
 * schreibt die bereinigte Fassung nach quiz/<slug>-<n>.json und trägt ContentFrame.quiz ein (mit der im Original
 * gemessenen Lage des Bereichs). Erlaubt auch auf lokalen Folien.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import {
	kanonischeQuizDatei,
	pruefeQuizDatei,
	QUIZ_BREITE,
	QUIZ_HOEHE,
	standbildMass,
} from '../../src/board/content/quiz'
import type { ContentFrame, ContentQuiz, QuizDatei } from '../../src/board/content/types'
import { skaliere } from './marken'
import type { DrawnArea } from './drawn-areas'
import { baueStandbild } from './quiz-standbild'

export const QUIZ_ATTRIBUT = 'data-quiz'
export const QUIZ_MAX_BYTES = 64 * 1024

export interface QuizQuelle {
	nr: number
	/** Absoluter Pfad der Fragedatei. */
	datei: string
}

export interface QuizGelesen {
	datei: QuizDatei
	/** Ausgabedatei: bereinigt, mit Tabs eingerückt, mit Zeilenumbruch am Ende. */
	json: string
	/** 12 Hex: SHA-256 von JSON.stringify(kanonischeQuizDatei(datei)). */
	hash: string
}

/**
 * Bereiche nummerieren und ihre Dateien finden. Fehler: Datei fehlt, liegt außerhalb des Folienordners, ist keine
 * .json-Datei oder größer als 64 KB; Bereich im Bereich; im Bereich ein [data-interaktiv], [data-miro] oder a[href]
 * (die Karte deckt ihn zu).
 */
export function setzeQuiz(doc: Document, pfad: string): QuizQuelle[] {
	const ordner = dirname(pfad)
	return Array.from(doc.querySelectorAll(`[${QUIZ_ATTRIBUT}]`)).map((el, i) => {
		const angabe = (el.getAttribute(QUIZ_ATTRIBUT) ?? '').trim()
		const was = `${QUIZ_ATTRIBUT}="${angabe}" in ${pfad}`
		if (!angabe) throw new Error(`${QUIZ_ATTRIBUT} ohne Datei in ${pfad}`)
		const datei = resolve(ordner, angabe)
		const rel = relative(ordner, datei)
		if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
			throw new Error(`${was}: zeigt aus dem Ordner der Folie hinaus`)
		}
		if (extname(datei).toLowerCase() !== '.json') throw new Error(`${was}: keine .json-Datei`)
		if (!existsSync(datei) || !statSync(datei).isFile())
			throw new Error(`${was}: ${datei} gibt es nicht`)
		if (statSync(datei).size > QUIZ_MAX_BYTES) throw new Error(`${was}: größer als 64 KB`)
		if (el.querySelector(`[${QUIZ_ATTRIBUT}]`)) throw new Error(`${was}: Bereich im Bereich`)
		for (const verboten of ['data-interaktiv', 'data-miro']) {
			if (el.hasAttribute(verboten) || el.querySelector(`[${verboten}]`)) {
				throw new Error(`${was}: im Bereich steht ${verboten}, die Quiz-Karte deckt es zu`)
			}
		}
		if (el.matches('a[href]') || el.querySelector('a[href]')) {
			throw new Error(`${was}: im Bereich steht ein Link (a[href]), die Quiz-Karte deckt ihn zu`)
		}
		el.setAttribute(QUIZ_ATTRIBUT, String(i + 1))
		return { nr: i + 1, datei }
	})
}

/** Fragedatei lesen, prüfen (`pruefeQuizDatei`) und Ausgabe samt Hash bilden. */
export function leseQuizQuelle(datei: string): QuizGelesen {
	let roh: unknown
	try {
		roh = JSON.parse(readFileSync(datei, 'utf8'))
	} catch (fehler) {
		throw new Error(`${datei}: kein gültiges JSON (${(fehler as Error).message})`)
	}
	const kanonisch = kanonischeQuizDatei(pruefeQuizDatei(roh, datei))
	const hash = createHash('sha256').update(JSON.stringify(kanonisch)).digest('hex').slice(0, 12)
	return { datei: kanonisch, json: JSON.stringify(kanonisch, null, '\t') + '\n', hash }
}

/** Datei eines Quiz-Bereichs im Ausgabeordner. */
export function quizAusgabeDatei(slug: string, nr: number): string {
	return `quiz/${slug}-${nr}.json`
}

/** Eintrag im Manifest; `box` ist die im Original gemessene Lage in CSS-Pixeln der Folie, `skala` Frame-Breite / Folienbreite. */
export function baueContentQuiz(
	nr: number,
	gelesen: QuizGelesen,
	slug: string,
	basisUrl: string,
	box: [number, number, number, number],
	skala: number,
	farben: { akzent?: string; akzentDunkel?: string } = {},
): ContentQuiz {
	return {
		nr,
		titel: gelesen.datei.titel,
		url: basisUrl + quizAusgabeDatei(slug, nr),
		hash: gelesen.hash,
		anzahl: gelesen.datei.fragen.length,
		box: skaliere(box, skala),
		...(farben.akzent ? { akzent: farben.akzent } : {}),
		...(farben.akzentDunkel ? { akzentDunkel: farben.akzentDunkel } : {}),
	}
}

const VERHAELTNIS_MIN = 1.4
const VERHAELTNIS_MAX = 1.5
const MIN_ANTEIL_BREITE = 0.6
const komma = (x: number) => x.toFixed(2).replace('.', ',')

/**
 * Bereich im Original (`box` = [x, y, w, h] in CSS-Pixeln der Folie): Verhältnis 1,40 bis 1,50 und Breite mindestens
 * 60 % der Folienbreite, sonst Fehler mit Soll und Ist (die Karte wird gleichmäßig eingepasst, siehe quizFaktor).
 */
export function pruefeQuizBereich(box: readonly number[], folienbreite: number, was: string): void {
	const [, , b, h] = box as [number, number, number, number]
	const bezug = standbildMass(folienbreite)
	const soll = `Bezugsmaß ${QUIZ_BREITE} × ${QUIZ_HOEHE}, bei ${folienbreite} px Folienbreite ${bezug.w} × ${bezug.h}`
	const verhaeltnis = Math.round((b / h) * 100) / 100
	if (verhaeltnis < VERHAELTNIS_MIN || verhaeltnis > VERHAELTNIS_MAX) {
		throw new Error(
			`${was}: Quiz-Bereich hat das Verhältnis Breite zu Höhe ${komma(b / h)} (${Math.round(b)} × ${Math.round(h)} px). Soll: ${komma(VERHAELTNIS_MIN)} bis ${komma(VERHAELTNIS_MAX)} (${soll}). Ist: ${komma(b / h)}`,
		)
	}
	const mindest = Math.ceil(folienbreite * MIN_ANTEIL_BREITE)
	if (b < mindest) {
		throw new Error(
			`${was}: Quiz-Bereich ist zu schmal. Soll: Breite mindestens ${mindest} px (60 % der Folienbreite ${folienbreite} px; ${soll}). Ist: ${Math.round(b)} px`,
		)
	}
}

/** `#rrggbb` (klein) aus `#rgb`, `#rrggbb` und deckendem `rgb(...)`/`rgba(...)`; Unlesbares ergibt `undefined`. */
export function normalisiereFarbe(roh: string | undefined | null): string | undefined {
	const s = (roh ?? '').trim().toLowerCase()
	const kurz = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s)
	if (kurz) return `#${kurz[1]}${kurz[1]}${kurz[2]}${kurz[2]}${kurz[3]}${kurz[3]}`
	if (/^#[0-9a-f]{6}$/.test(s)) return s
	const f = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s)
	if (!f) return undefined
	if (f[4] !== undefined && Number.parseFloat(f[4]) / (f[4].endsWith('%') ? 100 : 1) !== 1)
		return undefined
	const teile = [f[1], f[2], f[3]].map(Number)
	if (teile.some((t) => t > 255)) return undefined
	return '#' + teile.map((t) => t!.toString(16).padStart(2, '0')).join('')
}

/**
 * Akzentfarben der Folie aus ihren Stylesheets, für das Standbild (gezeichnet, bevor ein Browser die Folie öffnet): Die
 * letzte Angabe gilt, `var(--…)` wird einmal aufgelöst. Die Karte bekommt die Farben, die der Browser misst.
 */
export function leseAkzent(
	doc: Document,
	pfad: string,
): { akzent?: string; akzentDunkel?: string } {
	const css = Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href], style'))
		.map((el) => {
			if (el.localName === 'style') return el.textContent ?? ''
			const datei = resolve(dirname(pfad), decodeURIComponent(el.getAttribute('href')!))
			return existsSync(datei) ? readFileSync(datei, 'utf8') : ''
		})
		.concat(...[doc.documentElement, doc.body].map((el) => el.getAttribute('style') ?? ''))
		.join('\n')
		.replace(/\/\*[^]*?\*\//g, '')
	const wert = (name: string) =>
		[...css.matchAll(new RegExp(`(?<![\\w-])${name}\\s*:\\s*([^;}]+)`, 'g'))].at(-1)?.[1]?.trim()
	const farbe = (name: string) => {
		const roh = wert(name)
		const verweis = /^var\(\s*(--[\w-]+)/.exec(roh ?? '')?.[1]
		return normalisiereFarbe(verweis ? wert(verweis) : roh)
	}
	return { akzent: farbe('--module-accent'), akzentDunkel: farbe('--module-accent-dark') }
}

/**
 * Nach `setzeQuiz`: Der Import zeichnet in jeden Bereich das Standbild (Sprache aus `<html lang>`, ohne Angabe Englisch);
 * Größe und Rahmen kommen vom Standbild, der Ort bleibt der der Folie. Was vorher im Bereich stand, wird ersetzt: Auf dem
 * Board verdeckt es die Karte, und Kurse aus der Zeit, in der das Standbild von Hand in die Folie kam, bekommen so das
 * neue Aussehen.
 */
export function zeichneQuizBereiche(
	doc: Document,
	dateien: QuizDatei[],
	folienbreite: number,
	pfad: string,
): DrawnArea[] {
	if (dateien.length === 0) return []
	const farben = leseAkzent(doc, pfad)
	const sprache = /^de\b/i.test(doc.documentElement.lang) ? 'de' : 'en'
	return Array.from(doc.querySelectorAll(`[${QUIZ_ATTRIBUT}]`)).flatMap((_, index) => {
		const datei = dateien[index]
		if (!datei) return []
		const block = new JSDOM(baueStandbild(datei, folienbreite, sprache, farben)).window.document
			.body.firstElementChild!
		return [
			{
				selector: `[${QUIZ_ATTRIBUT}]`,
				index,
				// flex: none, damit eine Folie mit flex den Bereich nicht staucht
				style: `${block.getAttribute('style')}; flex: none; max-width: none`,
				html: block.innerHTML,
			},
		]
	})
}

/** Dateien der Quiz-Bereiche eines Frames im Ausgabeordner (zum Aufräumen von --nur-lokal). */
export function quizDateienVon(frame: ContentFrame, ausgabe: string, basisUrl: string): string[] {
	return (frame.quiz ?? [])
		.filter((q) => q.url.startsWith(basisUrl))
		.map((q) => join(ausgabe, q.url.slice(basisUrl.length)))
}
