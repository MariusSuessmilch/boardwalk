/**
 * server/board/generations.ts — Generationen des Arbeitsdokuments und Reset eines Boards.
 *
 * Ein Board ist (Raum, Modul), siehe rooms.ts; Generationen und Reset gelten je Board. Ein Reset leert das
 * Arbeitsdokument nicht in place: Ein Client mit altem lokalem Stand würde per CRDT alles wieder hochladen.
 * Stattdessen heißt das Arbeitsdokument `<präfix>/arbeit@<n>`; `n` steht im Kurs-Dokument desselben Boards unter
 * `session.arbeitGeneration` und wird nur hier (Server) geschrieben. Reset:
 *
 *   1. `n` im Kurs-Dokument hochzählen (auch wenn das Board nicht geladen ist: laden, schreiben, speichern).
 *      Verbundene Clients sehen den Wechsel und verbinden sich mit frischem Y.Doc neu.
 *   2. Verbindungen zur alten Generation schließen; `onAuthenticate` lässt nur noch die aktuelle zu.
 *   3. alte Generation nach `backups/` archivieren (Stand aus dem Speicher: Sie bleibt über eine server-eigene
 *      Verbindung geladen, bis das Archiv steht) und ihre Datei entfernen; Speichern der alten Generation wird ab
 *      Schritt 1 übersprungen.
 *   4. Asset-Dateien des Raums ohne Verweis entfernen. Bilder und PDFs liegen je Raum, nicht je Board: Es zählen die
 *      Verweise aller Boards des Raums (referencedAssets), nur die alte Generation nicht mehr.
 *
 * Resets desselben Boards laufen nacheinander (Cron und Knopf gleichzeitig). `resetAll` (Cron, „alle zurücksetzen“)
 * lässt die Vorlage und die Kurs-Boards aus (istReservierterRaum in module.ts): Sie bleiben dauerhaft.
 */

import path from 'node:path'
import type { Hocuspocus, LocalTransactionOrigin } from '@hocuspocus/server'
import { isTransactionOrigin } from '@hocuspocus/server'
import type { Logger } from 'pino'
import * as Y from 'yjs'
import { pruneAssets, referencedAssetFiles } from './asset-files.js'
import { courses, defaultCourseOrThrow } from './courses.js'
import { istReservierterRaum, type BoardModul } from './module.js'
import type { BoardPersistence } from './persistence.js'
import {
	boardDocName,
	boardPrefix,
	isValidCourseId,
	parseBoardDocName,
	type BoardDocRef,
	type BoardKey,
} from './rooms.js'

/** Schlüssel in `kurs.session`; gespiegelt in src/board/sync/kurs.ts (ARBEIT_GENERATION_KEY). */
export const ARBEIT_GENERATION_KEY = 'arbeitGeneration'

/** Kontext der server-eigenen Schreibzugriffe (DirectConnection); kein BoardContext, zählt nicht als Aktivität. */
export const SERVER_CONTEXT = Object.freeze({ server: 'board-generations' })

const SERVER_ORIGIN: LocalTransactionOrigin = { source: 'local', context: SERVER_CONTEXT }

/** Generation aus dem Kurs-Dokument; `null`, wenn sie fehlt oder unbrauchbar ist. */
function storedGeneration(kursDoc: Y.Doc): number | null {
	const value = kursDoc.getMap('session').get(ARBEIT_GENERATION_KEY)
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** Generation aus dem Kurs-Dokument; fehlt sie (oder ist sie unbrauchbar), gilt 0. */
export function readGeneration(kursDoc: Y.Doc): number {
	return storedGeneration(kursDoc) ?? 0
}

/**
 * Hält `session.arbeitGeneration` server-geschrieben: Ändert ein Client (Staff darf `kurs` schreiben) das Feld,
 * wird der vorige Wert sofort wiederhergestellt. Server-Schreibzugriffe kommen als `source: 'local'`.
 */
export function guardGenerationField(kursDoc: Y.Doc, log?: Logger): void {
	const session = kursDoc.getMap('session')
	session.observe((event, transaction) => {
		if (!event.keysChanged.has(ARBEIT_GENERATION_KEY)) return
		const origin = transaction.origin
		if (isTransactionOrigin(origin) && origin.source === 'local') return
		const previous = event.changes.keys.get(ARBEIT_GENERATION_KEY)?.oldValue
		kursDoc.transact(() => {
			if (previous === undefined) session.delete(ARBEIT_GENERATION_KEY)
			else session.set(ARBEIT_GENERATION_KEY, previous)
		}, SERVER_ORIGIN)
		log?.warn({ previous }, 'Client wollte arbeitGeneration ändern; zurückgesetzt')
	})
}

export interface ResetResult {
	courseId: string
	modul: BoardModul
	previousGeneration: number
	generation: number
	/** Archiv der alten Generation relativ zum Datenordner, `null` wenn sie leer war */
	archiveFile: string | null
	/** geschlossene Verbindungen zur alten Generation */
	closedConnections: number
	/** entfernte Asset-Dateien ohne Verweis */
	removedAssets: number
}

export interface ResetAllResult {
	results: ResetResult[]
	errors: { courseId: string; modul: BoardModul; error: string }[]
}

export interface BoardGenerations {
	/** Aktuelle Generation des Boards (aus seinem Kurs-Dokument, im Speicher gemerkt); Ohne Modul der Standardkurs des Index. */
	current(courseId: string, modul?: BoardModul): Promise<number>
	/** Darf dieses Dokument geöffnet bzw. gespeichert werden? (`kurs` immer, `arbeit` nur in der aktuellen Generation) */
	isCurrent(ref: BoardDocRef): Promise<boolean>
	/** Setzt ein Board zurück; `null`, wenn es es nicht gibt (keine Dokumente, nichts geladen). */
	reset(courseId: string, modul?: BoardModul): Promise<ResetResult | null>
	/**
	 * Alle Boards mit Dokumenten (Dateien oder geladen) zurücksetzen, außer Vorlage und Kurs-Boards; Fehler je Board
	 * werden gesammelt.
	 */
	resetAll(): Promise<ResetAllResult>
	/** Boards mit Dokumenten (gespeichert oder geladen), nach Raum und Modul sortiert. */
	listBoards(): Promise<BoardKey[]>
	/**
	 * Asset-Dateien, auf die die Boards des Raums verweisen: Kurs-Dokument und aktuelles Arbeitsdokument jedes Moduls
	 * sowie alle geladenen Dokumente des Raums (Stand im Speicher, auch ungespeichert). `ohne`: Dokumentname, der nicht
	 * zählt (Reset: die alte Generation). Wirft, wenn ein Dokument nicht lesbar ist.
	 */
	referencedAssets(courseId: string, ohne?: string): Promise<Set<string>>
}

export interface BoardGenerationsOptions {
	hocuspocus: Hocuspocus
	persistence: BoardPersistence
	/** Wurzel der Raumdateien (für Assets und relative Archivpfade) */
	dataDir: string
	logger: Logger
	/** Nach Schritt 1 eines Resets aufgerufen (Quiz leeren); ein Fehler wird nur geloggt, der Reset gelingt. */
	nachReset?: (board: BoardKey) => Promise<void>
}

export function createBoardGenerations(options: BoardGenerationsOptions): BoardGenerations {
	const { hocuspocus, persistence, dataDir, logger: log, nachReset } = options
	/** Generation je Board (Schlüssel boardPrefix) */
	const known = new Map<string, number>()
	const locks = new Map<string, Promise<unknown>>()

	async function current(
		courseId: string,
		modul: BoardModul = defaultCourseOrThrow(),
	): Promise<number> {
		const key = boardPrefix({ courseId, modul })
		const cached = known.get(key)
		if (cached !== undefined) return cached
		const kursName = boardDocName(courseId, 'kurs', 0, modul)
		const loaded = hocuspocus.documents.get(kursName)
		let generation: number | null
		if (loaded) {
			generation = storedGeneration(loaded)
		} else {
			const doc = new Y.Doc()
			try {
				await persistence.loadInto(kursName, doc)
				generation = storedGeneration(doc)
			} finally {
				doc.destroy()
			}
		}
		if (generation === null) {
			// Fehlt sie (Raum ohne Reset, oder kurs.bin war unlesbar und liegt in der Quarantäne), darf keine schon
			// benutzte Generation wieder aufleben: sonst tauchte eine alte arbeit@<n>.bin beim n-ten Reset wieder auf,
			// und Clients mit altem lokalem Stand von arbeit@<n> mischten ihn per CRDT in die neue Generation.
			generation = await persistence.generationFromFiles(courseId, modul)
			if (generation > 0 && !known.has(key)) {
				log.warn(
					{ courseId, modul, generation },
					'arbeitGeneration fehlte im Kurs-Dokument; aus den Dateien',
				)
				await writeGeneration(courseId, modul, generation)
			}
		}
		// Ein Reset kann inzwischen gesetzt haben; dessen Wert gilt.
		if (!known.has(key)) known.set(key, generation)
		return known.get(key)!
	}

	async function isCurrent(ref: BoardDocRef): Promise<boolean> {
		return ref.kind !== 'arbeit' || ref.generation === (await current(ref.courseId, ref.modul))
	}

	/** Gehört das Dokument `name` zum Board? */
	const isOf = (name: string, board: BoardKey) => {
		const ref = parseBoardDocName(name)
		return ref !== null && ref.courseId === board.courseId && ref.modul === board.modul
	}

	async function listBoards(): Promise<BoardKey[]> {
		const boards = new Map<string, BoardKey>()
		for (const board of await persistence.listBoards()) boards.set(boardPrefix(board), board)
		for (const name of hocuspocus.documents.keys()) {
			const ref = parseBoardDocName(name)
			if (ref) boards.set(boardPrefix(ref), { courseId: ref.courseId, modul: ref.modul })
		}
		// Räume wie bisher nach Code-Einheiten (Array.sort), im Raum in der Reihenfolge des Index (unbekannte Kurse am Ende)
		const order = (modul: string) => {
			const i = courses().courses.findIndex((c) => c.id === modul)
			return i < 0 ? Number.MAX_SAFE_INTEGER : i
		}
		return [...boards.values()].sort((a, b) =>
			a.courseId !== b.courseId
				? a.courseId < b.courseId
					? -1
					: 1
				: order(a.modul) - order(b.modul) || (a.modul < b.modul ? -1 : a.modul > b.modul ? 1 : 0),
		)
	}

	const shapesJson = (doc: Y.Doc) => JSON.stringify(doc.getMap('shapes').toJSON())

	async function referencedAssets(courseId: string, ohne?: string): Promise<Set<string>> {
		// Ein Ordner im Raum, den der Index nicht erklärt (oder ein kaputter Index): Seine Verweise ließen sich nicht
		// mitzählen, also gibt es keinen Stand. Reset und Aufräumen lassen die Dateien dann liegen (cleanup.ts).
		if (!courses().ok)
			throw new Error('Kursindex fehlt oder ist ungültig: Verweise nicht ermittelbar')
		const unknown = await persistence.unknownBoardFolders(courseId)
		if (unknown.length > 0) {
			throw new Error(
				`Raum ${courseId} hat Board-Ordner ohne Eintrag im Kursindex (${unknown.join(', ')}): Verweise nicht ermittelbar`,
			)
		}
		const names = new Set<string>()
		for (const modul of courses().courses.map((c) => c.id)) {
			names.add(boardDocName(courseId, 'kurs', 0, modul))
			names.add(boardDocName(courseId, 'arbeit', await current(courseId, modul), modul))
		}
		for (const name of hocuspocus.documents.keys()) {
			if (parseBoardDocName(name)?.courseId === courseId) names.add(name)
		}
		if (ohne !== undefined) names.delete(ohne)
		const keep = new Set<string>()
		for (const name of names) {
			const loaded = hocuspocus.documents.get(name)
			let json: string
			if (loaded) {
				json = shapesJson(loaded)
			} else {
				const doc = new Y.Doc()
				try {
					await persistence.loadInto(name, doc)
					json = shapesJson(doc)
				} finally {
					doc.destroy()
				}
			}
			for (const file of referencedAssetFiles(json, courseId)) keep.add(file)
		}
		return keep
	}

	function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
		const previous = locks.get(key) ?? Promise.resolve()
		const run = previous.then(fn, fn)
		const settled = run.then(
			() => {},
			() => {},
		)
		locks.set(key, settled)
		void settled.then(() => {
			if (locks.get(key) === settled) locks.delete(key)
		})
		return run
	}

	/**
	 * Schreibt `generation` ins Kurs-Dokument und speichert es sofort selbst. Nicht dem Trennen der DirectConnection
	 * überlassen: Hocuspocus schluckt Fehler beim Speichern und entlädt das Dokument danach trotzdem, dann stünde die
	 * neue Generation nur noch in `known`, kurs.bin hätte die alte, und alle Clients hingen an `stale-generation`.
	 * Scheitert das Speichern, wird der vorige Wert im Speicher wiederhergestellt (verbundene Clients wechseln
	 * zurück) und der Fehler geworfen.
	 */
	async function writeGeneration(courseId: string, modul: BoardModul, generation: number) {
		const kursName = boardDocName(courseId, 'kurs', 0, modul)
		const direct = await hocuspocus.openDirectConnection(kursName, SERVER_CONTEXT)
		const doc = direct.document!
		const before = doc.getMap('session').get(ARBEIT_GENERATION_KEY)
		try {
			await direct.transact((d) => d.getMap('session').set(ARBEIT_GENERATION_KEY, generation))
			await doc.saveMutex.runExclusive(() => persistence.store(kursName, doc))
		} catch (err) {
			await direct.transact((d) => {
				const session = d.getMap('session')
				if (before === undefined) session.delete(ARBEIT_GENERATION_KEY)
				else session.set(ARBEIT_GENERATION_KEY, before)
			})
			throw err
		} finally {
			// entlädt das Dokument, wenn sonst niemand verbunden ist
			await direct.disconnect()
		}
	}

	async function resetBoard(courseId: string, modul: BoardModul): Promise<ResetResult | null> {
		if (!isValidCourseId(courseId)) return null
		const board: BoardKey = { courseId, modul }
		const loaded = [...hocuspocus.documents.keys()].some((name) => isOf(name, board))
		if (!loaded && !(await persistence.hasDocuments(courseId, modul))) return null

		const key = boardPrefix(board)
		const resetAt = new Date()
		const previousGeneration = await current(courseId, modul)
		const generation = previousGeneration + 1
		const oldName = boardDocName(courseId, 'arbeit', previousGeneration, modul)

		// Alte Generation festhalten (laden, falls nötig): Clients verlassen sie, sobald sie den Wechsel sehen, und
		// Speichern ist ab dem Wechsel gesperrt. Ohne diese Verbindung würde Hocuspocus sie entladen, und Änderungen
		// der letzten Sekunden (noch im Debounce) fehlten im Archiv.
		const hold = await hocuspocus.openDirectConnection(oldName, SERVER_CONTEXT)
		const doc = hold.document!
		let archived: string | null
		let closedConnections = 0
		let keepLoaded = false
		try {
			// 1. Generation hochzählen: erst im Speicher (onAuthenticate, onStoreDocument), dann im Kurs-Dokument
			// (gespeichert, bevor es weitergeht). Scheitert das, gilt wieder, was im Kurs-Dokument steht.
			known.set(key, generation)
			try {
				await writeGeneration(courseId, modul, generation)
			} catch (err) {
				known.delete(key)
				throw err
			}

			// Quiz des Boards leeren (Vorgabe: neue Gruppe, neues Quiz); ein Fehler verhindert den Reset nicht.
			if (nachReset) {
				try {
					await nachReset(board)
				} catch (err) {
					log.error({ err, courseId, modul }, 'Quiz nach dem Reset nicht geleert')
				}
			}

			// 2. Übrige Verbindungen zur alten Generation schließen; danach ändert sie niemand mehr.
			// `hold` hält sie geladen.
			closedConnections = doc.getConnections().length
			hocuspocus.closeConnections(oldName)

			// 3. Stand aus dem Speicher archivieren, Datei der alten Generation entfernen.
			const empty = Y.encodeStateVector(doc).byteLength <= 1
			try {
				archived = await doc.saveMutex.runExclusive(() =>
					// leer: nur eine evtl. vorhandene Datei wegräumen (archive liefert dann null, wenn keine da war)
					empty
						? persistence.archive(oldName)
						: persistence.archive(oldName, Y.encodeStateAsUpdate(doc)),
				)
			} catch (err) {
				// Ohne Archiv nicht entladen, bevor gespeichert ist: Hocuspocus speichert die alte Generation nicht mehr
				// (isCurrent), und ungespeicherte Änderungen gingen mit `hold` verloren. Die Datei bleibt dann liegen.
				try {
					await doc.saveMutex.runExclusive(() => persistence.store(oldName, doc))
					log.error(
						{ err, courseId, modul, documentName: oldName },
						'Archiv der alten Generation fehlgeschlagen; Stand in ihrer Datei gespeichert',
					)
				} catch (storeErr) {
					keepLoaded = true
					log.error(
						{ err, storeErr, courseId, modul, documentName: oldName },
						'Archiv und Speichern der alten Generation fehlgeschlagen; bleibt im Speicher',
					)
				}
				throw err
			}
		} finally {
			// Speichern der alten Generation wird übersprungen (isCurrent), danach entlädt Hocuspocus sie.
			if (!keepLoaded) await hold.disconnect()
		}

		// 4. Assets ohne Verweis entfernen: Bilder und PDFs gehören dem Raum, die anderen Boards behalten ihre. Sind die
		// Verweise nicht ermittelbar (Datei unlesbar), bleibt alles liegen; das stündliche Aufräumen versucht es erneut.
		let removed: string[] = []
		try {
			const keep = await referencedAssets(courseId, oldName)
			removed = await pruneAssets({ dataDir, courseId, keep, olderThan: resetAt })
		} catch (err) {
			log.error({ err, courseId, modul }, 'Assets nach dem Reset nicht aufgeräumt')
		}

		const result: ResetResult = {
			courseId,
			modul,
			previousGeneration,
			generation,
			archiveFile: archived ? path.relative(dataDir, archived) : null,
			closedConnections,
			removedAssets: removed.length,
		}
		log.info(result, 'Board zurückgesetzt')
		return result
	}

	const reset = (courseId: string, modul: BoardModul = defaultCourseOrThrow()) =>
		withLock(boardPrefix({ courseId, modul }), () => resetBoard(courseId, modul))

	return {
		current,
		isCurrent,
		listBoards,
		referencedAssets,
		reset,
		async resetAll() {
			const out: ResetAllResult = { results: [], errors: [] }
			for (const { courseId, modul } of await listBoards()) {
				// Vorlage und Kurs-Boards bleiben dauerhaft
				if (istReservierterRaum(courseId)) continue
				// Board eines Kurses, den der Index nicht kennt: nicht anfassen (kein Archiv, keine neue Generation)
				if (!courses().has(modul)) {
					log.error({ courseId, modul }, 'Board-Reset übersprungen: Kurs nicht im Kursindex')
					continue
				}
				try {
					const result = await reset(courseId, modul)
					if (result) out.results.push(result)
				} catch (err) {
					log.error({ err, courseId, modul }, 'Board-Reset fehlgeschlagen')
					out.errors.push({
						courseId,
						modul,
						error: err instanceof Error ? err.message : String(err),
					})
				}
			}
			return out
		},
	}
}
