/**
 * Kopie der Vorlage in ein neues Board (kopie.ts): Inhalt, Verweise, Kurs-Dokument, Stand aus dem Speicher,
 * Vorlage unverändert, Fehlerfälle und Laden durch die gewöhnliche Persistenz bzw. den Board-Server.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Y from 'yjs'
import { kopiereVorlage, type VorlageZugriff } from '../kopie.js'
import { createBoardPersistence } from '../persistence.js'
import type { BoardModul } from '../module.js'
import { boardDocName } from '../rooms.js'
import {
	captureLogger,
	setupAuth,
	startBoardTestServer,
	tempDataDir,
	type AuthFixture,
} from './helpers.js'

const BILD = 'a'.repeat(64) + '.png'
const PDF = 'b'.repeat(64) + '.pdf'
const VORSCHAU = 'c'.repeat(64) + '.webp'
const ZIEL = 'k-2026-11-19-trail-3f9a1c'

let dataDir: string
let persistence: ReturnType<typeof createBoardPersistence>
/** Stand im Speicher je Dokumentname (wie Hocuspocus ihn hielte) */
let speicher: Map<string, Uint8Array>
let generationen: Partial<Record<BoardModul, number>>

const zugriff: VorlageZugriff = {
	generation: async (modul) => generationen[modul] ?? 0,
	speicherstand: (name) => speicher.get(name) ?? null,
}

beforeEach(() => {
	dataDir = tempDataDir()
	persistence = createBoardPersistence({ dataDir, logger: captureLogger().logger })
	speicher = new Map()
	generationen = {}
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

function shape(doc: Y.Doc, id: string, type: string, props: Record<string, unknown>) {
	const map = doc.getMap('shapes').set(id, new Y.Map<unknown>())
	map.set('id', id)
	map.set('type', type)
	map.set('pos', { parentId: null, x: 1, y: 2 })
	const p = map.set('props', new Y.Map<unknown>()) as Y.Map<unknown>
	for (const [k, v] of Object.entries(props)) p.set(k, v)
}

const assetUrl = (raum: string, datei: string) => `/board/assets/${raum}/${datei}`

function vorlageArbeit(): Y.Doc {
	const doc = new Y.Doc()
	shape(doc, 'shape:notiz', 'note', { text: 'Hallo Vorlage' })
	shape(doc, 'shape:bild', 'image', {
		w: 100,
		h: 50,
		src: assetUrl('vorlage', BILD),
		previewSrc: assetUrl('vorlage', VORSCHAU),
	})
	return doc
}

function vorlageKurs(): Y.Doc {
	const doc = new Y.Doc()
	doc.getMap('hidden').set('frame:3', true)
	doc.getMap('hidden').set('frame:4', false)
	doc.getMap('session').set('timer', { durationMs: 1, running: true })
	doc.getMap('session').set('followUserId', 'tina@example.com')
	doc.getMap('session').set('arbeitGeneration', 0)
	return doc
}

function assetDatei(raum: string, datei: string, inhalt: string) {
	const dir = join(dataDir, raum, 'assets')
	mkdirSync(dir, { recursive: true })
	writeFileSync(join(dir, datei), inhalt)
}

async function vorlageAnlegen(modul: BoardModul) {
	await persistence.store(boardDocName('vorlage', 'arbeit', 0, modul), vorlageArbeit())
	await persistence.store(boardDocName('vorlage', 'kurs', 0, modul), vorlageKurs())
	assetDatei('vorlage', BILD, 'bild-bytes')
	assetDatei('vorlage', VORSCHAU, 'vorschau-bytes')
}

async function lade(name: string): Promise<Y.Doc> {
	const doc = new Y.Doc()
	const bytes = await persistence.loadInto(name, doc)
	expect(bytes).toBeGreaterThan(0)
	return doc
}

/** Alle Dateien unter `dir` (relativ) mit Inhalt, für den Vorher-nachher-Vergleich. */
function dateiBaum(dir: string): Record<string, string> {
	const out: Record<string, string> = {}
	const gehe = (rel: string) => {
		for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
			const r = join(rel, e.name)
			if (e.isDirectory()) gehe(r)
			else out[r] = readFileSync(join(dir, r)).toString('base64')
		}
	}
	if (existsSync(dir)) gehe('')
	return out
}

describe.each([
	{ modul: 'trail' as const, arbeit: 'trail/arbeit.bin', kurs: 'trail/kurs.bin' },
	{ modul: 'primary' as const, arbeit: 'arbeit.bin', kurs: 'kurs.bin' },
])('Kopie für $modul', ({ modul, arbeit, kurs }) => {
	it('übernimmt Notiz, schreibt Bildverweise um, kopiert Dateien und übernimmt nur hidden', async () => {
		await vorlageAnlegen(modul)
		const ergebnis = await kopiereVorlage({ modul, zielRaum: ZIEL, dataDir, zugriff })

		expect(ergebnis).toMatchObject({
			zielRaum: ZIEL,
			modul,
			vorlageGeneration: 0,
			kopierteAssets: [BILD, VORSCHAU],
			fehlendeAssets: [],
			umgeschriebeneVerweise: 2,
		})
		expect(existsSync(join(dataDir, ZIEL, arbeit))).toBe(true)
		expect(existsSync(join(dataDir, ZIEL, kurs))).toBe(true)

		const a = await lade(boardDocName(ZIEL, 'arbeit', 0, modul))
		const shapes = a.getMap('shapes').toJSON() as Record<string, { props: Record<string, unknown> }>
		expect(shapes['shape:notiz'].props.text).toBe('Hallo Vorlage')
		expect(shapes['shape:bild'].props.src).toBe(assetUrl(ZIEL, BILD))
		expect(shapes['shape:bild'].props.previewSrc).toBe(assetUrl(ZIEL, VORSCHAU))
		expect(JSON.stringify(shapes)).not.toContain('/board/assets/vorlage/')
		expect(readFileSync(join(dataDir, ZIEL, 'assets', BILD), 'utf-8')).toBe('bild-bytes')
		expect(readFileSync(join(dataDir, ZIEL, 'assets', VORSCHAU), 'utf-8')).toBe('vorschau-bytes')

		const k = await lade(boardDocName(ZIEL, 'kurs', 0, modul))
		expect(k.getMap('hidden').toJSON()).toEqual({ 'frame:3': true })
		expect(k.getMap('session').toJSON()).toEqual({})
	})

	it('lässt die Vorlage unverändert (Zustandsvektor, Dateien, Inhalte)', async () => {
		await vorlageAnlegen(modul)
		const name = boardDocName('vorlage', 'arbeit', 0, modul)
		const vorher = Y.encodeStateVector(await lade(name))
		const baumVorher = dateiBaum(join(dataDir, 'vorlage'))

		await kopiereVorlage({ modul, zielRaum: ZIEL, dataDir, zugriff })

		expect(Y.encodeStateVector(await lade(name))).toEqual(vorher)
		expect(dateiBaum(join(dataDir, 'vorlage'))).toEqual(baumVorher)
	})

	it('lädt nach der Kopie über die gewöhnliche Persistenz (Ordner, Generation, Board-Liste)', async () => {
		await vorlageAnlegen(modul)
		await kopiereVorlage({ modul, zielRaum: ZIEL, dataDir, zugriff })
		expect(await persistence.hasDocuments(ZIEL, modul)).toBe(true)
		expect(await persistence.generationFromFiles(ZIEL, modul)).toBe(0)
		expect(await persistence.listBoards()).toContainEqual({ courseId: ZIEL, modul })
		// kein Rest des Zwischenordners
		expect(readdirSync(dataDir).filter((n) => n.startsWith('.'))).toEqual([])
	})
})

describe('Quiz in der Vorlage', () => {
	it('das Kurs-Board bekommt weder quiz, quizStand noch quiz.json', async () => {
		await vorlageAnlegen('trail')
		const kurs = vorlageKurs()
		kurs.getMap('quiz').set('frame:q#1', { lauf: 'Xy3kP0aQ9bR_', phase: 'frage' })
		kurs.getMap('quizStand').set('frame:q#1', { antworten: 3 })
		await persistence.store(boardDocName('vorlage', 'kurs', 0, 'trail'), kurs)
		writeFileSync(join(dataDir, 'vorlage', 'trail', 'quiz.json'), '{"version":1,"quizze":{}}')

		await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })

		const k = await lade(boardDocName(ZIEL, 'kurs', 0, 'trail'))
		expect(k.getMap('hidden').toJSON()).toEqual({ 'frame:3': true })
		expect(k.getMap('quiz').size).toBe(0)
		expect(k.getMap('quizStand').size).toBe(0)
		expect(existsSync(join(dataDir, ZIEL, 'trail', 'quiz.json'))).toBe(false)
		// die Vorlage behält ihre Datei
		expect(existsSync(join(dataDir, 'vorlage', 'trail', 'quiz.json'))).toBe(true)
	})
})

describe('Quiz-Durchlauf in der Vorlage erreicht kein Kurs-Board', () => {
	const KEY = 'frame:q#1'
	const lauf = (phase: string) => ({
		lauf: 'Xy3kP0aQ9bR_',
		hash: '0a1b2c3d4e5f',
		anzahl: 2,
		phase,
		frage: 1,
	})
	const quizJson = JSON.stringify({
		version: 1,
		quizze: {
			[KEY]: {
				lauf: 'Xy3kP0aQ9bR_',
				hash: '0a1b2c3d4e5f',
				anzahl: 2,
				begonnen: '2026-11-22T10:00:00.000Z',
				personen: { 'tina@example.com': { name: 'Tina', seit: 1, antworten: [1, 2] } },
			},
		},
	})

	it.each(['frage', 'beendet'])(
		'Stand der Vorlage im Speicher (Phase %s) mit Summen und Antworten: das neue Board ist leer',
		async (phase) => {
			await vorlageAnlegen('trail')
			const kurs = vorlageKurs()
			kurs.getMap('quiz').set(KEY, lauf(phase))
			kurs.getMap('quizStand').set(KEY, {
				lauf: 'Xy3kP0aQ9bR_',
				hash: '0a1b2c3d4e5f',
				frage: 1,
				antworten: 1,
				verteilung: [0, 1, 0, 0],
			})
			speicher.set('vorlage/trail/kurs', Y.encodeStateAsUpdate(kurs))
			writeFileSync(join(dataDir, 'vorlage', 'trail', 'quiz.json'), quizJson)

			await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })

			const k = await lade(boardDocName(ZIEL, 'kurs', 0, 'trail'))
			expect(k.getMap('quiz').size).toBe(0)
			expect(k.getMap('quizStand').size).toBe(0)
			// keine Datei des neuen Boards enthält den Durchlauf (auch nicht roh im Yjs-Stand)
			for (const base64 of Object.values(dateiBaum(join(dataDir, ZIEL)))) {
				expect(Buffer.from(base64, 'base64').toString('latin1')).not.toContain('Xy3kP0aQ9bR_')
			}
			expect(existsSync(join(dataDir, ZIEL, 'trail', 'quiz.json'))).toBe(false)
			expect(readdirSync(join(dataDir, ZIEL, 'trail')).filter((n) => n.includes('quiz'))).toEqual(
				[],
			)
		},
	)
})

describe('Stand der Vorlage', () => {
	it('Stand aus dem Speicher schlägt die Platte, auch bei hidden', async () => {
		await vorlageAnlegen('trail')
		const imSpeicher = new Y.Doc()
		Y.applyUpdate(imSpeicher, Y.encodeStateAsUpdate(await lade('vorlage/trail/arbeit@0')))
		shape(imSpeicher, 'shape:neu', 'note', { text: 'noch nicht gespeichert' })
		speicher.set('vorlage/trail/arbeit@0', Y.encodeStateAsUpdate(imSpeicher))
		const kursSpeicher = new Y.Doc()
		kursSpeicher.getMap('hidden').set('frame:9', true)
		speicher.set('vorlage/trail/kurs', Y.encodeStateAsUpdate(kursSpeicher))

		await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })

		const a = await lade(boardDocName(ZIEL, 'arbeit', 0, 'trail'))
		expect(Object.keys(a.getMap('shapes').toJSON())).toContain('shape:neu')
		const k = await lade(boardDocName(ZIEL, 'kurs', 0, 'trail'))
		expect(k.getMap('hidden').toJSON()).toEqual({ 'frame:9': true })
	})

	it('nimmt das Arbeitsdokument der aktuellen Generation, die Kopie startet mit Generation 0', async () => {
		await vorlageAnlegen('trail')
		const g2 = new Y.Doc()
		shape(g2, 'shape:g2', 'note', { text: 'Generation 2' })
		await persistence.store('vorlage/trail/arbeit@2', g2)
		generationen.trail = 2

		const ergebnis = await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })

		expect(ergebnis.vorlageGeneration).toBe(2)
		const a = await lade(boardDocName(ZIEL, 'arbeit', 0, 'trail'))
		expect(Object.keys(a.getMap('shapes').toJSON())).toEqual(['shape:g2'])
		expect(existsSync(join(dataDir, ZIEL, 'trail', 'arbeit@2.bin'))).toBe(false)
	})

	it('fehlende Vorlage ergibt ein leeres Board ohne Fehler', async () => {
		const ergebnis = await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })
		expect(ergebnis).toMatchObject({ kopierteAssets: [], fehlendeAssets: [] })
		const a = await lade(boardDocName(ZIEL, 'arbeit', 0, 'trail'))
		expect(a.getMap('shapes').size).toBe(0)
		const k = await lade(boardDocName(ZIEL, 'kurs', 0, 'trail'))
		expect(k.getMap('hidden').size).toBe(0)
		expect(existsSync(join(dataDir, 'vorlage'))).toBe(false)
	})
})

describe('Fehlerfälle', () => {
	it('Zielraum mit Daten: Fehler, nichts überschrieben', async () => {
		await vorlageAnlegen('trail')
		const altes = new Y.Doc()
		shape(altes, 'shape:alt', 'note', { text: 'alt' })
		await persistence.store(boardDocName(ZIEL, 'arbeit', 0, 'trail'), altes)
		const vorher = dateiBaum(join(dataDir, ZIEL))

		await expect(
			kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff }),
		).rejects.toThrow(/schon Daten/)

		expect(dateiBaum(join(dataDir, ZIEL))).toEqual(vorher)
		expect(readdirSync(dataDir).filter((n) => n.startsWith('.'))).toEqual([])
	})

	it('Zielraum mit Daten eines anderen Moduls zählt ebenfalls', async () => {
		await persistence.store(boardDocName(ZIEL, 'arbeit', 0, 'primary'), new Y.Doc())
		await expect(
			kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff }),
		).rejects.toThrow(/schon Daten/)
	})

	it('weist ungültige Zielräume und die Vorlage selbst ab', async () => {
		for (const zielRaum of ['vorlage', 'Vorlage', '../x', 'a/b', '']) {
			await expect(kopiereVorlage({ modul: 'trail', zielRaum, dataDir, zugriff })).rejects.toThrow(
				/Ungültiger Zielraum/,
			)
		}
	})

	it('meldet fehlende Asset-Dateien, die Kopie steht trotzdem', async () => {
		await vorlageAnlegen('trail')
		rmSync(join(dataDir, 'vorlage', 'assets', VORSCHAU))

		const ergebnis = await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })

		expect(ergebnis.kopierteAssets).toEqual([BILD])
		expect(ergebnis.fehlendeAssets).toEqual([VORSCHAU])
		const a = await lade(boardDocName(ZIEL, 'arbeit', 0, 'trail'))
		const props = (
			a.getMap('shapes').toJSON() as Record<string, { props: Record<string, unknown> }>
		)['shape:bild'].props
		expect(props.previewSrc).toBe(assetUrl(ZIEL, VORSCHAU))
	})

	it('PDF-Verweise werden wie Bilder behandelt', async () => {
		await vorlageAnlegen('trail')
		const doc = vorlageArbeit()
		shape(doc, 'shape:pdf', 'pdf', { w: 1, h: 1, src: assetUrl('vorlage', PDF), page: 1 })
		await persistence.store('vorlage/trail/arbeit@0', doc)
		assetDatei('vorlage', PDF, 'pdf-bytes')
		const ergebnis = await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })
		expect(ergebnis.kopierteAssets).toContain(PDF)
		expect(readFileSync(join(dataDir, ZIEL, 'assets', PDF), 'utf-8')).toBe('pdf-bytes')
	})

	it('Verweise neuer Shapes (file, video) werden umgeschrieben und die Dateien kopiert, json nicht als js', async () => {
		await vorlageAnlegen('trail')
		const JSON_DATEI = 'd'.repeat(64) + '.json'
		const VIDEO = 'e'.repeat(64) + '.mp4'
		const XLSX = 'f'.repeat(64) + '.xlsx'
		const doc = vorlageArbeit()
		shape(doc, 'shape:json', 'file', {
			w: 1,
			h: 1,
			src: assetUrl('vorlage', JSON_DATEI),
			name: 'a.json',
			bytes: 5,
		})
		shape(doc, 'shape:video', 'video', {
			w: 1,
			h: 1,
			src: assetUrl('vorlage', VIDEO),
			name: 'v.mp4',
			bytes: 5,
		})
		shape(doc, 'shape:xlsx', 'file', {
			w: 1,
			h: 1,
			src: assetUrl('vorlage', XLSX),
			name: 't.xlsx',
			bytes: 5,
		})
		await persistence.store('vorlage/trail/arbeit@0', doc)
		assetDatei('vorlage', JSON_DATEI, 'json-bytes')
		assetDatei('vorlage', VIDEO, 'video-bytes')
		assetDatei('vorlage', XLSX, 'xlsx-bytes')
		const ergebnis = await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })
		expect(ergebnis.kopierteAssets).toEqual(expect.arrayContaining([JSON_DATEI, VIDEO, XLSX]))
		expect(ergebnis.fehlendeAssets).toEqual([])
		expect(readFileSync(join(dataDir, ZIEL, 'assets', JSON_DATEI), 'utf-8')).toBe('json-bytes')
		const kopie = await lade(boardDocName(ZIEL, 'arbeit', 0, 'trail'))
		const json = JSON.stringify(kopie.getMap('shapes').toJSON())
		expect(json).toContain(`/board/assets/${ZIEL}/${JSON_DATEI}`)
		expect(json).toContain(`/board/assets/${ZIEL}/${VIDEO}`)
		expect(json).not.toContain('/board/assets/vorlage/')
	})

	it('unlesbare Vorlage: wie beim Laden im Server in Quarantäne, neues Board startet leer', async () => {
		await vorlageAnlegen('trail')
		writeFileSync(join(dataDir, 'vorlage', 'trail', 'arbeit.bin'), Buffer.from([1, 2, 3, 99]))
		await expect(
			kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff }),
		).resolves.toMatchObject({ zielRaum: ZIEL })
		const a = await lade(boardDocName(ZIEL, 'arbeit', 0, 'trail'))
		expect(a.getMap('shapes').size).toBe(0)
		expect(readdirSync(join(dataDir, 'vorlage', 'trail', 'quarantine'))).toHaveLength(1)
		expect(readdirSync(dataDir).filter((n) => n.startsWith('.'))).toEqual([])
	})

	it('räumt auf, wenn das Schreiben mittendrin scheitert', async () => {
		await vorlageAnlegen('trail')
		// Asset-Ziel unmöglich: Die Vorlage hat statt einer Datei ein Verzeichnis gleichen Namens
		rmSync(join(dataDir, 'vorlage', 'assets', BILD))
		mkdirSync(join(dataDir, 'vorlage', 'assets', BILD))

		await expect(
			kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff }),
		).rejects.toThrow()

		expect(existsSync(join(dataDir, ZIEL))).toBe(false)
		expect(readdirSync(dataDir).filter((n) => n.startsWith('.'))).toEqual([])
	})
})

describe('Board-Server', () => {
	let fx: AuthFixture
	beforeAll(async () => {
		fx = await setupAuth()
	})
	afterAll(() => fx.cleanup())

	it('lädt das kopierte Board beim ersten Verbinden wie jedes andere', async () => {
		const server = await startBoardTestServer()
		try {
			const p = createBoardPersistence({
				dataDir: server.dataDir,
				logger: captureLogger().logger,
			})
			const doc = vorlageArbeit()
			await p.store('vorlage/trail/arbeit@0', doc)
			await kopiereVorlage({
				modul: 'trail',
				zielRaum: ZIEL,
				dataDir: server.dataDir,
				zugriff,
			})

			const direct = await server.hocuspocus.openDirectConnection(
				boardDocName(ZIEL, 'arbeit', 0, 'trail'),
				{},
			)
			try {
				const shapes = direct.document!.getMap('shapes').toJSON() as Record<string, unknown>
				expect(Object.keys(shapes).sort()).toEqual(['shape:bild', 'shape:notiz'])
			} finally {
				await direct.disconnect()
			}
		} finally {
			await server.close()
		}
	})
})

describe('Folientexte in der Vorlage', () => {
	const eintrag = {
		original: 'abc123',
		texte: ['Neu'],
		von: 'Anna',
		am: '2026-11-22T10:00:00.000Z',
	}

	it('das Kurs-Board bekommt die gültigen Folientexte der Vorlage, Änderungen danach bleiben dort', async () => {
		await vorlageAnlegen('trail')
		const kurs = vorlageKurs()
		kurs.getMap('slideTexts').set('frame:a#0', eintrag)
		kurs.getMap('slideTexts').set('frame:a#3', { ...eintrag, texte: ['Zwei', 'Teile'] })
		kurs.getMap('slideTexts').set('kaputt', { ...eintrag, texte: 'x' })
		await persistence.store(boardDocName('vorlage', 'kurs', 0, 'trail'), kurs)

		await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })

		const k = await lade(boardDocName(ZIEL, 'kurs', 0, 'trail'))
		expect(k.getMap('slideTexts').toJSON()).toEqual({
			'frame:a#0': eintrag,
			'frame:a#3': { ...eintrag, texte: ['Zwei', 'Teile'] },
		})
		// die Vorlage behält ihren Stand, auch den ungültigen Eintrag (die Kopie liest nur)
		const v = await lade(boardDocName('vorlage', 'kurs', 0, 'trail'))
		expect(v.getMap('slideTexts').size).toBe(3)
	})

	it('ohne Folientexte bleibt die Karte leer', async () => {
		await vorlageAnlegen('trail')
		await kopiereVorlage({ modul: 'trail', zielRaum: ZIEL, dataDir, zugriff })
		const k = await lade(boardDocName(ZIEL, 'kurs', 0, 'trail'))
		expect(k.getMap('slideTexts').size).toBe(0)
	})
})
