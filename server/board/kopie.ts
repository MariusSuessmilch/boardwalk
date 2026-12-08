/**
 * server/board/kopie.ts — neues Kurs-Board aus der Vorlage anlegen (Spec docs/superpowers/specs/2026-11-19-kurs-boards-design.md,
 * „Kopie beim Anlegen“). Nur Dateien auf der Platte: Der Server lädt das neue Board beim ersten Verbinden wie jedes
 * andere (persistence.loadInto). Die HTTP-Route und die Anbindung an Hocuspocus kommen später (VorlageZugriff).
 *
 *   Arbeitsdokument   tiefe Kopie des Arbeitsdokuments der aktuellen Generation von `vorlage/<modul>`; ist es im Speicher
 *                     geöffnet, zählt dieser Stand (auch ungespeichert), sonst die Datei. Es landet als Generation 0.
 *   Dateien           Verweise `/board/assets/vorlage/<datei>` zeigen danach auf `/board/assets/<zielRaum>/<datei>`, die
 *                     Dateien liegen in `<dataDir>/<zielRaum>/assets/`. Fehlt eine Datei, bleibt der Verweis umgeschrieben
 *                     und die Datei steht im Ergebnis unter `fehlendeAssets`.
 *   Kurs-Dokument     nur `hidden` und die gültigen Einträge von `slideTexts` (Folientexte, slide-text.ts) aus dem
 *                     Kurs-Dokument der Vorlage; kein Timer, kein Folgen, keine `arbeitGeneration` (fehlt sie, gilt 0,
 *                     wie bei jedem frischen Board; generations.current). Spätere Änderungen der Vorlage kommen nicht
 *                     nach, Änderungen am Kurs-Board bleiben dort.
 *
 * Die Vorlage wird nur gelesen. Gibt es sie noch nicht, entsteht ein leeres Board. Geschrieben wird in einen
 * Zwischenordner `<dataDir>/.kopie-<zufall>/` (kein gültiger Raumname, listCourseIds sieht ihn nicht), erst am Ende
 * wird der fertige Raumordner umbenannt; scheitert etwas, bleibt nichts liegen. Hat der Zielraum schon Daten, bricht
 * die Kopie vorher ab.
 */

import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { Logger } from 'pino'
import * as Y from 'yjs'
import { ASSET_FILE_SOURCE, BOARD_ASSETS_PATH, referencedAssetFiles } from './asset-files.js'
import { SLIDE_TEXT_MAP, SLIDE_TEXT_MAX_ENTRIES, slideTextViolation } from './slide-text.js'
import { istVorlageRaum, VORLAGE_RAUM, type BoardModul } from './module.js'
import { createBoardPersistence } from './persistence.js'
import { boardDocName, isValidCourseId } from './rooms.js'

/**
 * Zugriff auf den Stand der Vorlage, der nur der laufende Server kennt (Schritt 7 verdrahtet Hocuspocus und
 * BoardGenerations); in Tests ein Stellvertreter.
 */
export interface VorlageZugriff {
	/** Aktuelle Generation des Arbeitsdokuments von `vorlage/<modul>` (BoardGenerations.current) */
	generation(modul: BoardModul): Promise<number>
	/**
	 * Stand des Dokuments aus dem Speicher (`Y.encodeStateAsUpdate`), wenn Hocuspocus es gerade geöffnet hat, sonst
	 * `null` (dann gilt die Datei). `documentName` wie in rooms.ts, z. B. `vorlage/karriere/arbeit@2`.
	 */
	speicherstand(documentName: string): Uint8Array | null
}

export interface KopieOptionen {
	modul: BoardModul
	/** Raum des neuen Boards (`k-<datum>-<modul>-<6 Hex>`) */
	zielRaum: string
	/** Wurzel der Board-Dateien (`server/data/board`) */
	dataDir: string
	zugriff: VorlageZugriff
	logger?: Logger
}

export interface KopieErgebnis {
	zielRaum: string
	modul: BoardModul
	/** Generation der Vorlage, aus der kopiert wurde */
	vorlageGeneration: number
	/** Dateinamen der kopierten Dateien */
	kopierteAssets: string[]
	/** Dateinamen, auf die das Arbeitsdokument verweist, die in der Vorlage aber fehlen */
	fehlendeAssets: string[]
	/** Anzahl der umgeschriebenen Verweise */
	umgeschriebeneVerweise: number
}

const VORLAGE_PRAEFIX = `${BOARD_ASSETS_PATH}/${VORLAGE_RAUM}/`
const VORLAGE_VERWEIS = new RegExp(
	`${VORLAGE_PRAEFIX.replace(/\//g, '\\/')}(${ASSET_FILE_SOURCE})`,
	'g',
)

/** Ersetzt Verweise in einem Text; `zaehler.n` zählt die Treffer. */
function ersetzeVerweise(text: string, zielRaum: string, zaehler: { n: number }): string {
	return text.replace(VORLAGE_VERWEIS, (_, datei: string) => {
		zaehler.n++
		return `${BOARD_ASSETS_PATH}/${zielRaum}/${datei}`
	})
}

/** Schreibt die Verweise unterhalb von `container` (Y.Map oder Y.Array) um, auch in verschachtelten Werten. */
function schreibeUm(
	container: Y.Map<unknown> | Y.Array<unknown>,
	zielRaum: string,
	zaehler: { n: number },
): void {
	const neu = (wert: unknown): { geaendert: boolean; wert?: unknown } => {
		if (typeof wert === 'string') {
			const ersetzt = ersetzeVerweise(wert, zielRaum, zaehler)
			return ersetzt === wert ? { geaendert: false } : { geaendert: true, wert: ersetzt }
		}
		if (wert instanceof Y.Map || wert instanceof Y.Array) {
			schreibeUm(wert, zielRaum, zaehler)
			return { geaendert: false }
		}
		if (wert !== null && typeof wert === 'object' && !(wert instanceof Uint8Array)) {
			const json = JSON.stringify(wert)
			if (!json.includes(VORLAGE_PRAEFIX)) return { geaendert: false }
			return { geaendert: true, wert: JSON.parse(ersetzeVerweise(json, zielRaum, zaehler)) }
		}
		return { geaendert: false }
	}
	if (container instanceof Y.Map) {
		for (const [key, wert] of [...container.entries()]) {
			const r = neu(wert)
			if (r.geaendert) container.set(key, r.wert)
		}
	} else {
		container.toArray().forEach((wert, i) => {
			const r = neu(wert)
			if (!r.geaendert) return
			container.delete(i, 1)
			container.insert(i, [r.wert])
		})
	}
}

async function existiert(pfad: string): Promise<boolean> {
	try {
		await stat(pfad)
		return true
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
		throw err
	}
}

/** Hat der Raumordner Inhalt? Ein leerer Ordner zählt nicht (rename braucht dann nur rmdir davor). */
async function belegt(raumDir: string): Promise<boolean> {
	try {
		return (await readdir(raumDir)).length > 0
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
		throw err
	}
}

export async function kopiereVorlage(optionen: KopieOptionen): Promise<KopieErgebnis> {
	const { modul, zielRaum, zugriff } = optionen
	const dataDir = path.resolve(optionen.dataDir)
	if (!isValidCourseId(zielRaum) || istVorlageRaum(zielRaum.toLowerCase())) {
		throw new Error(`Ungültiger Zielraum: ${JSON.stringify(zielRaum)}`)
	}
	const raumDir = path.join(dataDir, zielRaum)
	if (await belegt(raumDir)) throw new Error(`Zielraum ${zielRaum} hat schon Daten`)

	// Nur lesen: Persistenz der Vorlage auf dem echten Datenordner, geschrieben wird nur im Zwischenordner.
	const vorlage = createBoardPersistence({ dataDir, logger: optionen.logger ?? noopLogger() })
	const ladeDoc = async (name: string): Promise<Y.Doc> => {
		const doc = new Y.Doc()
		const stand = zugriff.speicherstand(name)
		if (stand) Y.applyUpdate(doc, stand)
		else await vorlage.loadInto(name, doc)
		return doc
	}

	const vorlageGeneration = await zugriff.generation(modul)
	const quelleArbeit = await ladeDoc(boardDocName(VORLAGE_RAUM, 'arbeit', vorlageGeneration, modul))
	const quelleKurs = await ladeDoc(boardDocName(VORLAGE_RAUM, 'kurs', 0, modul))

	const zwischen = path.join(dataDir, `.kopie-${randomBytes(6).toString('hex')}`)
	const zaehler = { n: 0 }
	const kopierte: string[] = []
	const fehlende: string[] = []
	const docs: Y.Doc[] = [quelleArbeit, quelleKurs]
	try {
		// Arbeitsdokument: vollständige Kopie samt Geschichte, danach die Verweise in einer Transaktion umschreiben
		const arbeit = new Y.Doc()
		docs.push(arbeit)
		Y.applyUpdate(arbeit, Y.encodeStateAsUpdate(quelleArbeit))
		const dateien = referencedAssetFiles(
			JSON.stringify(arbeit.getMap('shapes').toJSON()),
			VORLAGE_RAUM,
		)
		arbeit.transact(() => schreibeUm(arbeit.getMap('shapes'), zielRaum, zaehler))

		// Kurs-Dokument: `hidden` (Folie → true) und die gültigen Folientexte
		const kurs = new Y.Doc()
		docs.push(kurs)
		kurs.transact(() => {
			const hidden = kurs.getMap<boolean>('hidden')
			for (const [id, wert] of quelleKurs.getMap<unknown>('hidden').entries()) {
				if (wert === true) hidden.set(id, true)
			}
			const texte = kurs.getMap<unknown>(SLIDE_TEXT_MAP)
			for (const [key, wert] of quelleKurs.getMap<unknown>(SLIDE_TEXT_MAP).entries()) {
				if (texte.size >= SLIDE_TEXT_MAX_ENTRIES) break
				if (slideTextViolation(key, wert) === null) texte.set(key, wert)
			}
		})

		const ziel = createBoardPersistence({
			dataDir: zwischen,
			logger: optionen.logger ?? noopLogger(),
		})
		await ziel.store(boardDocName(zielRaum, 'kurs', 0, modul), kurs)
		await ziel.store(boardDocName(zielRaum, 'arbeit', 0, modul), arbeit)

		if (dateien.size > 0) {
			const zielAssets = path.join(zwischen, zielRaum, 'assets')
			await mkdir(zielAssets, { recursive: true })
			for (const datei of [...dateien].sort()) {
				try {
					await copyFile(
						path.join(dataDir, VORLAGE_RAUM, 'assets', datei),
						path.join(zielAssets, datei),
					)
					kopierte.push(datei)
				} catch (err) {
					if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
					fehlende.push(datei)
				}
			}
		}

		// Erst jetzt ist das Board vollständig: umbenennen. Ein leerer Zielordner (z. B. von einem früheren
		// Fehlversuch) steht im Weg; ein inzwischen gefüllter lässt rename mit ENOTEMPTY scheitern.
		if (await existiert(raumDir)) await rmdir(raumDir)
		await rename(path.join(zwischen, zielRaum), raumDir)
	} finally {
		await rm(zwischen, { recursive: true, force: true })
		for (const doc of docs) doc.destroy()
	}

	const ergebnis: KopieErgebnis = {
		zielRaum,
		modul,
		vorlageGeneration,
		kopierteAssets: kopierte,
		fehlendeAssets: fehlende,
		umgeschriebeneVerweise: zaehler.n,
	}
	if (fehlende.length > 0) {
		optionen.logger?.warn(
			{ zielRaum, modul, fehlendeAssets: fehlende },
			'Kopie aus der Vorlage: Asset-Dateien fehlen',
		)
	}
	optionen.logger?.info(
		{ zielRaum, modul, vorlageGeneration, assets: kopierte.length },
		'Board aus der Vorlage kopiert',
	)
	return ergebnis
}

/** persistence.ts verlangt einen Logger; ohne übergebenen wird nichts protokolliert. */
function noopLogger(): Logger {
	const stumm = () => {}
	const logger: unknown = new Proxy(
		{},
		{ get: (_t, prop) => (prop === 'child' ? () => logger : stumm) },
	)
	return logger as Logger
}
