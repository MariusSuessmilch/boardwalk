/**
 * server/board/quiz-ablage.ts: `quiz.json` je Board (Plan 2.6).
 *
 * Liegt im Ordner des Boards neben den Dokumentdateien (`<dataDir>/<boardPrefix>/quiz.json`); die Dokument-Ablage
 * (persistence.ts) kennt nur `.bin`-Dateien und sieht sie nicht. Je Quiz steht nur der aktuelle Durchlauf darin.
 * Eine unlesbare oder ungültige Datei wird nie überschrieben, sondern zu `quiz.json.kaputt-<ISO>`.
 */

import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { Logger } from 'pino'
import { fileStamp, writeAtomic } from './persistence.js'
import {
	QUIZ_HASH_MUSTER,
	QUIZ_LAUF_MUSTER,
	QUIZ_MAX_FRAGEN,
	QUIZ_MAX_PERSONEN,
	QUIZ_MAX_QUIZZE_JE_BOARD,
	QUIZ_SCHLUESSEL_MUSTER,
	type QuizAntwortwert,
} from './quiz-protokoll.js'
import type { QuizDurchlauf, QuizPersonEintrag } from './quiz-regeln.js'
import { boardPrefix, type BoardKey } from './rooms.js'
import { istRaumVerworfen } from './verworfene-raeume.js'

/**
 * Ladegrenze, aus den Höchstwerten des Protokolls abgeleitet: 50 Quizze × 300 Personen × (Schlüssel, Name, Zeit und
 * 20 Antworten, rund 300 Byte, großzügig 1 KiB je Person mit langem Namen) = rund 15 MB; die Grenze liegt bei 15 MiB.
 * Eine Ablage in den erlaubten Grenzen (gemessen: rund 3 MB bei kurzen Namen) darf nie als kaputt beiseitegelegt werden.
 */
export const QUIZ_ABLAGE_MAX_BYTES =
	Math.ceil((QUIZ_MAX_QUIZZE_JE_BOARD * QUIZ_MAX_PERSONEN * 1024) / (1024 * 1024)) * 1024 * 1024
export type QuizAblageInhalt = Record<string, QuizDurchlauf>

/** Speicher des Quiz eines Boards; austauschbar (Tests). */
export interface QuizAblage {
	laden(board: BoardKey): Promise<QuizAblageInhalt>
	/** leer: Datei löschen */
	speichern(board: BoardKey, quizze: QuizAblageInhalt): Promise<void>
	/** Board-Reset: `quiz.json` und alle `quiz.json.kaputt-*` dieses Boards löschen (sie enthalten Namen und Antworten) */
	zuruecksetzen?(board: BoardKey): Promise<void>
}

export function quizAblagePfad(dataDir: string, board: BoardKey): string {
	return path.join(dataDir, ...boardPrefix(board).split('/'), 'quiz.json')
}

function istObjekt(x: unknown): x is Record<string, unknown> {
	return typeof x === 'object' && x !== null && !Array.isArray(x)
}

function leseAntworten(x: unknown, anzahl: number): QuizAntwortwert[] | null {
	if (!Array.isArray(x) || x.length !== anzahl) return null
	for (const w of x) {
		if (w !== null && !(Number.isInteger(w) && w >= 0 && w <= 3)) return null
	}
	return x as QuizAntwortwert[]
}

function lesePerson(x: unknown, anzahl: number): QuizPersonEintrag | null {
	if (!istObjekt(x)) return null
	const { name, seit, antworten } = x
	if (typeof name !== 'string' || typeof seit !== 'number' || !Number.isFinite(seit)) return null
	const werte = leseAntworten(antworten, anzahl)
	return werte ? { name, seit, antworten: werte } : null
}

function leseDurchlauf(x: unknown): QuizDurchlauf | null {
	if (!istObjekt(x)) return null
	const { lauf, hash, anzahl, begonnen, personen } = x
	if (typeof lauf !== 'string' || !QUIZ_LAUF_MUSTER.test(lauf)) return null
	if (typeof hash !== 'string' || !QUIZ_HASH_MUSTER.test(hash)) return null
	if (!Number.isInteger(anzahl) || (anzahl as number) < 1 || (anzahl as number) > QUIZ_MAX_FRAGEN)
		return null
	if (typeof begonnen !== 'string' || !istObjekt(personen)) return null
	const eintraege = Object.entries(personen)
	if (eintraege.length > QUIZ_MAX_PERSONEN) return null
	const aus: Record<string, QuizPersonEintrag> = {}
	for (const [userId, roh] of eintraege) {
		if (userId === '__proto__') return null
		const person = lesePerson(roh, anzahl as number)
		if (!person) return null
		aus[userId] = person
	}
	return { lauf, hash, anzahl: anzahl as number, begonnen, personen: aus }
}

function leseInhalt(x: unknown): QuizAblageInhalt | null {
	if (!istObjekt(x) || x.version !== 1 || !istObjekt(x.quizze)) return null
	const eintraege = Object.entries(x.quizze)
	if (eintraege.length > QUIZ_MAX_QUIZZE_JE_BOARD) return null
	const aus: QuizAblageInhalt = {}
	for (const [schluessel, roh] of eintraege) {
		if (!QUIZ_SCHLUESSEL_MUSTER.test(schluessel)) return null
		const durchlauf = leseDurchlauf(roh)
		if (!durchlauf) return null
		aus[schluessel] = durchlauf
	}
	return aus
}

/**
 * Liest die Ablage. Fehlt die Datei: leer. Unlesbar, ungültig oder über `QUIZ_ABLAGE_MAX_BYTES`: beiseitelegen, Log error, leer.
 * Andere Lesefehler (z. B. EIO) werden geworfen: Dann darf nichts darüber geschrieben werden.
 */
export async function ladeQuizAblage(datei: string, logger: Logger): Promise<QuizAblageInhalt> {
	let text: string
	try {
		const info = await stat(datei)
		if (info.size > QUIZ_ABLAGE_MAX_BYTES)
			return await beiseite(datei, logger, `über ${QUIZ_ABLAGE_MAX_BYTES / (1024 * 1024)} MiB`)
		text = await readFile(datei, 'utf-8')
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
		throw err
	}
	let roh: unknown
	try {
		roh = JSON.parse(text)
	} catch {
		return await beiseite(datei, logger, 'kein JSON')
	}
	const inhalt = leseInhalt(roh)
	return inhalt ?? (await beiseite(datei, logger, 'ungültige Form'))
}

async function beiseite(datei: string, logger: Logger, grund: string): Promise<QuizAblageInhalt> {
	const ziel = `${datei}.kaputt-${fileStamp(new Date())}`
	await rename(datei, ziel)
	logger.error({ datei: ziel, grund }, 'Quiz-Ablage nicht lesbar, beiseitegelegt; starte leer')
	return {}
}

/** Schreibt atomar; eine leere Ablage löscht die Datei. */
export async function schreibeQuizAblage(datei: string, quizze: QuizAblageInhalt): Promise<void> {
	if (Object.keys(quizze).length === 0) {
		await rm(datei, { force: true })
		return
	}
	await mkdir(path.dirname(datei), { recursive: true })
	await writeAtomic(datei, new TextEncoder().encode(JSON.stringify({ version: 1, quizze })))
}

/** Löscht `quiz.json` und alle `quiz.json.kaputt-*` im Ordner des Boards (nur dort, nicht in Unterordnern). */
export async function loescheQuizAblage(datei: string): Promise<void> {
	const ordner = path.dirname(datei)
	const name = path.basename(datei)
	let namen: string[]
	try {
		namen = await readdir(ordner)
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
		throw err
	}
	for (const n of namen) {
		if (n === name || n.startsWith(`${name}.kaputt-`))
			await rm(path.join(ordner, n), { force: true })
	}
}

export function dateiAblage(dataDir: string, logger: Logger): QuizAblage {
	return {
		laden: (board) => ladeQuizAblage(quizAblagePfad(dataDir, board), logger),
		speichern: async (board, quizze) => {
			// gelöschtes Kurs-Board: nie wieder etwas (und keinen Ordner) anlegen
			if (istRaumVerworfen(board.courseId)) return
			await schreibeQuizAblage(quizAblagePfad(dataDir, board), quizze)
		},
		zuruecksetzen: (board) => loescheQuizAblage(quizAblagePfad(dataDir, board)),
	}
}
