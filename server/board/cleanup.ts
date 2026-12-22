/**
 * server/board/cleanup.ts — stündliches Aufräumen der Board-Daten (Zeitplan in server.ts).
 *
 *   assets/<sha256>.<ext>   (jede Art aus datei-arten.ts) ohne Verweis und älter als 24 h → gelöscht. Assets liegen je Raum; Verweise (wie in
 *                           asset-files.ts) aus Kurs-Dokument und aktuellem Arbeitsdokument jedes Boards des Raums
 *                           (jedes Modul) und allen geladenen Dokumenten des Raums (Stand im Speicher, auch
 *                           ungespeichert; generations.referencedAssets). Die 24 h decken die Zeit zwischen Upload
 *                           und dem Anlegen des Shapes ab; erneutes Hochladen derselben Datei frischt ihren
 *                           Zeitstempel auf (assets.ts).
 *   assets/.*.tmp           liegengebliebene Uploads, älter als 24 h → gelöscht
 *   backups/<doc>-<ISO>.bin Archive aus Resets je Board, älter als 90 Tage (Zeitstempel im Namen) → gelöscht; nicht
 *                           in Vorlage und Kurs-Boards (sie bleiben dauerhaft, module.ts)
 *
 * Lässt sich der Verweis-Stand eines Raums nicht ermitteln (Datei unlesbar o. Ä.), bleiben dessen Assets unberührt.
 *
 * Sicherheitsregeln (Kursindex courses.ts): Fehlt der Index oder ist er ungültig, überspringt jeder Lauf jeden Raum und
 * loggt einen Fehler. Hat ein Raum einen Board-Ordner, den der Index nicht erklärt (Kurs unbekannt, siehe
 * persistence.unknownBoardFolders), überspringt der Lauf diesen ganzen Raum (nichts darin wird gelöscht: Assets,
 * Uploads, Archive) und loggt einen Fehler mit Raum und Ordnernamen. Sonst zählten die Dokumente jenes Boards nicht als
 * Verweise, und seine hochgeladenen Dateien gingen nach 24 h still verloren.
 */

import type { Hocuspocus } from '@hocuspocus/server'
import type { Logger } from 'pino'
import { pruneAssets, pruneStaleUploads } from './asset-files.js'
import type { BoardGenerations } from './generations.js'
import { courses } from './courses.js'
import { istReservierterRaum } from './module.js'
import type { BoardPersistence } from './persistence.js'
import { parseBoardDocName } from './rooms.js'

const HOUR_MS = 60 * 60 * 1000
export const UNREFERENCED_ASSET_MAX_AGE_MS = 24 * HOUR_MS
export const BACKUP_MAX_AGE_MS = 90 * 24 * HOUR_MS

export interface BoardCleanupResult {
	removedAssets: number
	removedUploads: number
	removedBackups: number
}

export interface BoardCleanup {
	run(now?: Date): Promise<BoardCleanupResult>
}

export function createBoardCleanup(options: {
	hocuspocus: Hocuspocus
	persistence: BoardPersistence
	generations: BoardGenerations
	dataDir: string
	logger: Logger
}): BoardCleanup {
	const { hocuspocus, persistence, generations, dataDir, logger: log } = options

	async function run(now = new Date()): Promise<BoardCleanupResult> {
		const result: BoardCleanupResult = { removedAssets: 0, removedUploads: 0, removedBackups: 0 }
		const registry = courses()
		if (!registry.ok) {
			log.error(
				{ problem: registry.problem },
				'Board-Aufräumen übersprungen: Kursindex fehlt oder ist ungültig, alle Räume bleiben unberührt',
			)
			return result
		}
		const rooms = new Set(await persistence.listCourseIds())
		for (const name of hocuspocus.documents.keys()) {
			const ref = parseBoardDocName(name)
			if (ref) rooms.add(ref.courseId)
		}
		const assetCutoff = new Date(now.getTime() - UNREFERENCED_ASSET_MAX_AGE_MS)
		const backupCutoff = new Date(now.getTime() - BACKUP_MAX_AGE_MS)
		for (const courseId of rooms) {
			let folders: string[]
			try {
				folders = await persistence.unknownBoardFolders(courseId)
			} catch (err) {
				log.error({ err, courseId }, 'Board-Aufräumen übersprungen: Raumordner nicht lesbar')
				continue
			}
			if (folders.length > 0) {
				log.error(
					{ courseId, folders },
					'Board-Aufräumen übersprungen: Raum hat Board-Ordner ohne Eintrag im Kursindex, nichts darin wird gelöscht',
				)
				continue
			}
			const step = async (what: string, fn: () => Promise<unknown[]>) => {
				try {
					return (await fn()).length
				} catch (err) {
					log.error({ err, courseId, what }, 'Board-Aufräumen fehlgeschlagen')
					return 0
				}
			}
			// Verweise unbekannt (Fehler in referencedAssets) → keine Assets löschen
			const assets = await step('assets', async () =>
				pruneAssets({
					dataDir,
					courseId,
					keep: await generations.referencedAssets(courseId),
					olderThan: assetCutoff,
				}),
			)
			const uploads = await step('uploads', () =>
				pruneStaleUploads({ dataDir, courseId, olderThan: assetCutoff }),
			)
			const backups = await step('backups', async () => {
				const removed: string[] = []
				if (istReservierterRaum(courseId)) return removed
				// ohne den Kurs `rootFolder` gäbe es kein Archiv im Raumordner, dann stünde er nicht im Index
				const root = registry.rootFolderCourse()
				const moduls = [
					...(root === null ? [] : [root]),
					...(await persistence.boardModules(courseId)),
				]
				for (const modul of moduls) {
					removed.push(...(await persistence.pruneBackups(courseId, backupCutoff, modul)))
				}
				return removed
			})
			result.removedAssets += assets
			result.removedUploads += uploads
			result.removedBackups += backups
			if (assets + uploads + backups > 0) {
				log.info({ courseId, assets, uploads, backups }, 'Board aufgeräumt')
			}
		}
		return result
	}

	return { run }
}
