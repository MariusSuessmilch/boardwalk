/**
 * server/board/persistence.ts — Dateiablage der Board-Dokumente.
 *
 *   <dataDir>/<board>/<doc>.bin                      aktueller Stand (Y.encodeStateAsUpdate)
 *   <dataDir>/<board>/snapshots/<doc>-<ISO>.bin.gz   stündliche Snapshots (gzip), nach 24 h einer je Tag, 7 Tage
 *   <dataDir>/<board>/quarantine/<doc>-<ISO>.bin     nicht lesbare Dateien
 *   <dataDir>/<board>/backups/<doc>-<ISO>.bin        beim Reset archivierte Generationen, 90 Tage (cleanup.ts)
 *
 * <board> ist der Ordner eines Boards (boardPrefix in rooms.ts): `<courseId>` für den Kurs mit `rootFolder` (wie vor
 * den Modulen, Live-Daten bleiben gültig), `<courseId>/<modul>` für jedes andere Modul. Alles, was Boards durchläuft
 * (Auflisten, Snapshots, Archive, Verweis-Suche), nimmt die Kurse des Index **und** jeden Kursordner, der im Raum auf
 * der Platte liegt: Ein Kurs, der in der Iteration fehlt, zählte nicht mehr als Verweis, und das Aufräumen löschte
 * die Dateien seiner Boards (cleanup.ts). Bilder und PDFs liegen je Raum in
 * `<dataDir>/<courseId>/assets/` (asset-files.ts). <doc> ist `kurs`, `arbeit` (Generation 0) oder `arbeit@<n>`
 * (siehe boardDocFileBase in rooms.ts).
 *
 * <ISO> ist der Zeitstempel im Dateinamen-tauglichen Format des Altsystems
 * (`:` und `.` durch `-` ersetzt), z.B. 2026-10-14T12-00-00-000Z.
 *
 * Schreiben ist atomar (tmp-Datei im selben Ordner + rename). Eine Datei, die
 * sich nicht als Yjs-Update lesen lässt, wird nie überschrieben: Sie wandert
 * in die Quarantäne, und das Dokument startet leer.
 *
 * Laden wendet die Datei genau einmal an, direkt im Dokument von Hocuspocus
 * (loadInto); geprüft wird im selben Schritt. Snapshots wiederherstellen:
 * `gunzip -c <snapshot>.bin.gz > <doc>.bin` (ältere Snapshots ohne `.gz` sind
 * unkomprimiert), siehe docs/runbooks/board-reset.md.
 */

import { randomBytes } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip as gunzipCb, gzip as gzipCb } from 'node:zlib'
import type { Logger } from 'pino'
import * as Y from 'yjs'
import { courses, defaultCourseOrThrow } from './courses.js'
import { modulNamenFehler, type BoardModul } from './module.js'
import { istRaumVerworfen } from './verworfene-raeume.js'
import {
	boardDocFileBase,
	boardPrefix,
	isValidCourseId,
	parseBoardDocFileBase,
	parseBoardDocName,
	type BoardDocRef,
	type BoardKey,
} from './rooms.js'

const DAY_MS = 24 * 60 * 60 * 1000
export const DEFAULT_SNAPSHOT_RETENTION_MS = 7 * DAY_MS
/** Bis zu diesem Alter bleiben alle (stündlichen) Snapshots, danach einer je Tag und Dokument. */
export const SNAPSHOT_KEEP_ALL_MS = DAY_MS

const gzip = promisify(gzipCb)
const gunzip = promisify(gunzipCb)

export interface BoardPersistenceOptions {
	dataDir: string
	logger: Logger
	snapshotRetentionMs?: number
	/** Nur Tests: läuft unmittelbar bevor der Snapshot-Ordner eines Boards angelegt wird */
	beforeCreateSnapshotDir?: (board: BoardKey) => Promise<void>
}

export interface BoardPersistence {
	/**
	 * Wendet die gespeicherte Datei einmal auf `doc` an (frisches, leeres Dokument) und prüft dabei, dass sie
	 * vollständig ist. Liefert die Größe der Datei in Bytes, 0 wenn nichts geladen wurde (nie gespeichert oder in
	 * Quarantäne verschoben, `doc` bleibt dann leer). Wirft, wenn eine kaputte Datei `doc` schon teilweise
	 * verändert hat (Datei ist dann in Quarantäne; ein neuer Versuch startet leer).
	 */
	loadInto(documentName: string, doc: Y.Doc): Promise<number>
	/** Schreibt den Stand atomar; liefert die geschriebenen Bytes. */
	store(documentName: string, doc: Y.Doc): Promise<number>
	/**
	 * Archiviert ein Dokument nach `backups/<doc>-<ISO>.bin` und entfernt dessen Datei. `state` ist der aktuelle
	 * Stand aus dem Speicher (geladenes Dokument); ohne ihn wird die Datei archiviert. Pfad des Archivs oder
	 * `null`, wenn es nichts zu archivieren gab.
	 */
	archive(documentName: string, state?: Uint8Array): Promise<string | null>
	/** Raum-IDs mit eigenem Ordner unter dataDir. */
	listCourseIds(): Promise<string[]>
	/** Gibt es im Board (Raum, Modul) eine gespeicherte Dokumentdatei (kurs oder arbeit einer Generation)? */
	hasDocuments(courseId: string, modul?: BoardModul): Promise<boolean>
	/**
	 * Boards mit Dokumentdateien, nach Raum, dann die Kurse des Index in seiner Reihenfolge, dann Kursordner auf der
	 * Platte, die nicht im Index stehen (alphabetisch).
	 */
	listBoards(): Promise<BoardKey[]>
	/** Kurse, die in einem Raum Boards haben können: der Index und jeder Kursordner im Raum (ohne den Kurs `rootFolder`). */
	boardModules(courseId: string): Promise<BoardModul[]>
	/**
	 * Was im Raum liegt, das der Index nicht erklärt: Kursordner eines unbekannten Kurses, ein Ordner mit dem Namen des
	 * Kurses `rootFolder` (seine Boards liegen im Raumordner, nicht dort), `.` für Dokumentdateien im Raumordner, wenn
	 * kein Kurs `rootFolder` hat. Leer = alles erklärt.
	 */
	unknownBoardFolders(courseId: string): Promise<string[]>
	/**
	 * Kleinste Generation, die zu den Dateien des Boards passt: höchste vorhandene `arbeit@<n>.bin` bzw. eins mehr
	 * als die höchste archivierte (`backups/`). 0 ohne solche Dateien. Für ein Kurs-Dokument ohne Generation
	 * (z. B. nach Quarantäne von kurs.bin).
	 */
	generationFromFiles(courseId: string, modul?: BoardModul): Promise<number>
	/** Snapshot geänderter Dokumente + Aufräumen alter Snapshots, über alle Boards. */
	snapshot(now?: Date): Promise<{ created: string[]; deleted: string[] }>
	/**
	 * Löscht Archive in `backups/` des Boards, deren Zeitstempel im Namen vor `olderThan` liegt; gibt die Pfade zurück.
	 */
	pruneBackups(courseId: string, olderThan: Date, modul?: BoardModul): Promise<string[]>
}

export function fileStamp(date: Date): string {
	return date.toISOString().replace(/[:.]/g, '-')
}

/** `base` = Dateiname ohne Endung (`kurs`, `arbeit`, `arbeit@<n>`). */
export function snapshotFileName(base: string, date: Date): string {
	return `${base}-${fileStamp(date)}.bin.gz`
}

/** Snapshot-Dateiname, gzip (`.bin.gz`) oder unkomprimiert (`.bin`, vor dem 15.10.2026). */
const STAMPED_FILE =
	/^([a-z]+(?:@\d+)?)-(\d{4}-\d{2}-\d{2})(T\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.bin(\.gz)?$/

function parseSnapshotFileName(
	name: string,
): { base: string; time: number; day: string; gzipped: boolean } | null {
	const m = STAMPED_FILE.exec(name)
	if (!m || !parseBoardDocFileBase(m[1])) return null
	const time = Date.parse(`${m[2]}${m[3]}:${m[4]}:${m[5]}.${m[6]}Z`)
	return Number.isNaN(time) ? null : { base: m[1], time, day: m[2], gzipped: m[7] !== undefined }
}

const ARCHIVE_FILE =
	/^([a-z]+(?:@\d+)?)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-\d+)?\.bin$/

/** Dokumentdateien im Ordner eines Boards (`kurs.bin`, `arbeit.bin`, `arbeit@<n>.bin`) → Dateiname ohne Endung. */
function docFileBases(names: string[]): string[] {
	return names
		.filter((n) => n.endsWith('.bin') && parseBoardDocFileBase(n.slice(0, -4)) !== null)
		.map((n) => n.slice(0, -4))
}

function isErrno(err: unknown, code: string): boolean {
	return (err as NodeJS.ErrnoException | null)?.code === code
}

async function exists(file: string): Promise<boolean> {
	try {
		await stat(file)
		return true
	} catch (err) {
		if (isErrno(err, 'ENOENT')) return false
		throw err
	}
}

/** `<dir>/<base>.bin`, bei Namensgleichheit `<base>-1.bin`, `<base>-2.bin` … */
async function freeName(dir: string, base: string): Promise<string> {
	let target = path.join(dir, `${base}.bin`)
	for (let i = 1; await exists(target); i++) target = path.join(dir, `${base}-${i}.bin`)
	return target
}

/** tmp-Datei im Zielordner schreiben, fsync, dann rename. Bei Fehler bleibt kein tmp zurück. */
export async function writeAtomic(file: string, data: Uint8Array): Promise<void> {
	const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
	try {
		const fh = await open(tmp, 'wx')
		try {
			await fh.writeFile(data)
			await fh.sync()
		} finally {
			await fh.close()
		}
		await rename(tmp, file)
	} catch (err) {
		await rm(tmp, { force: true })
		throw err
	}
}

/**
 * Wendet `data` auf `doc` an und wirft, wenn es kein vollständiges Yjs-Update ist (nicht dekodierbar oder fehlende
 * Abhängigkeiten, die Yjs als pending zurückhält).
 */
function applyValidUpdate(doc: Y.Doc, data: Uint8Array): void {
	Y.applyUpdate(doc, data)
	if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null) {
		throw new Error('Yjs-Update unvollständig (fehlende Abhängigkeiten)')
	}
}

/** Hat das gescheiterte Anwenden `doc` verändert? Nur zurückgehaltene (pending) Teile zählen nicht. */
function untouched(doc: Y.Doc): boolean {
	return doc.store.clients.size === 0
}

export function createBoardPersistence(options: BoardPersistenceOptions): BoardPersistence {
	const { dataDir, logger } = options
	const retentionMs = options.snapshotRetentionMs ?? DEFAULT_SNAPSHOT_RETENTION_MS

	/** Ordner eines Boards: der Raumordner (Automation) bzw. sein Unterordner `<modul>` */
	const boardDir = (board: BoardKey) => path.join(dataDir, ...boardPrefix(board).split('/'))
	const docFile = (ref: BoardDocRef) => path.join(boardDir(ref), `${boardDocFileBase(ref)}.bin`)

	function requireRef(documentName: string): BoardDocRef {
		const ref = parseBoardDocName(documentName)
		if (!ref) throw new Error(`Ungültiger Board-Dokumentname: ${JSON.stringify(documentName)}`)
		return ref
	}

	async function quarantine(ref: BoardDocRef, file: string, documentName: string, err: unknown) {
		const dir = path.join(boardDir(ref), 'quarantine')
		await mkdir(dir, { recursive: true })
		const target = await freeName(dir, `${boardDocFileBase(ref)}-${fileStamp(new Date())}`)
		await rename(file, target)
		logger.error(
			{ err, documentName, quarantineFile: target },
			'Board-Dokument nicht lesbar, in Quarantäne verschoben; starte leer',
		)
	}

	async function loadInto(documentName: string, doc: Y.Doc): Promise<number> {
		const ref = requireRef(documentName)
		const file = docFile(ref)
		let data: Buffer
		try {
			data = await readFile(file)
		} catch (err) {
			if (isErrno(err, 'ENOENT')) return 0
			throw err
		}
		try {
			applyValidUpdate(doc, data)
		} catch (err) {
			await quarantine(ref, file, documentName, err)
			if (!untouched(doc)) {
				throw new Error(`Board-Dokument ${documentName} teilweise geladen und verworfen`, {
					cause: err,
				})
			}
			doc.store.pendingStructs = null
			doc.store.pendingDs = null
			return 0
		}
		return data.byteLength
	}

	async function store(documentName: string, doc: Y.Doc): Promise<number> {
		const ref = requireRef(documentName)
		await mkdir(boardDir(ref), { recursive: true })
		const data = Y.encodeStateAsUpdate(doc)
		await writeAtomic(docFile(ref), data)
		return data.byteLength
	}

	async function archive(documentName: string, state?: Uint8Array): Promise<string | null> {
		const ref = requireRef(documentName)
		const file = docFile(ref)
		let data: Uint8Array | null = state ?? null
		if (!data) {
			try {
				data = await readFile(file)
			} catch (err) {
				if (!isErrno(err, 'ENOENT')) throw err
			}
		}
		if (!data) return null
		const dir = path.join(boardDir(ref), 'backups')
		await mkdir(dir, { recursive: true })
		const target = await freeName(dir, `${boardDocFileBase(ref)}-${fileStamp(new Date())}`)
		await writeAtomic(target, data)
		await rm(file, { force: true })
		return target
	}

	async function listCourseIds(): Promise<string[]> {
		const entries = (await exists(dataDir)) ? await readdir(dataDir, { withFileTypes: true }) : []
		return entries.filter((e) => e.isDirectory() && isValidCourseId(e.name)).map((e) => e.name)
	}

	async function hasDocuments(
		courseId: string,
		modul: BoardModul = defaultCourseOrThrow(),
	): Promise<boolean> {
		if (!isValidCourseId(courseId)) return false
		const dir = boardDir({ courseId, modul })
		return (await exists(dir)) && docFileBases(await readdir(dir)).length > 0
	}

	/** Kursordner im Raum: Unterordner, die wie ein Kurs heißen (nicht assets, backups, quarantine, snapshots). */
	async function courseFolders(courseId: string): Promise<string[]> {
		const room = path.join(dataDir, courseId)
		if (!isValidCourseId(courseId) || !(await exists(room))) return []
		const entries = await readdir(room, { withFileTypes: true })
		return entries
			.filter((e) => e.isDirectory() && modulNamenFehler([e.name]).length === 0)
			.map((e) => e.name)
			.sort()
	}

	async function boardModules(courseId: string): Promise<BoardModul[]> {
		const registry = courses()
		const root = registry.rootFolderCourse()
		const known = registry.courses.map((c) => c.id)
		const onDisk = (await courseFolders(courseId)).filter((f) => !known.includes(f))
		return [...known, ...onDisk].filter((m) => m !== root)
	}

	async function unknownBoardFolders(courseId: string): Promise<string[]> {
		const registry = courses()
		const root = registry.rootFolderCourse()
		const unknown = (await courseFolders(courseId)).filter((f) => !registry.has(f) || f === root)
		const room = path.join(dataDir, courseId)
		if (root === null && isValidCourseId(courseId) && (await exists(room))) {
			if (docFileBases(await readdir(room)).length > 0) unknown.push('.')
		}
		return unknown
	}

	async function listBoards(): Promise<BoardKey[]> {
		const boards: BoardKey[] = []
		const root = courses().rootFolderCourse()
		for (const courseId of (await listCourseIds()).sort()) {
			const moduls = root === null ? [] : [root]
			for (const modul of [...moduls, ...(await boardModules(courseId))]) {
				if (await hasDocuments(courseId, modul)) boards.push({ courseId, modul })
			}
		}
		return boards
	}

	async function generationFromFiles(
		courseId: string,
		modul: BoardModul = defaultCourseOrThrow(),
	): Promise<number> {
		if (!isValidCourseId(courseId)) return 0
		let generation = 0
		const dir = boardDir({ courseId, modul })
		for (const base of (await exists(dir)) ? docFileBases(await readdir(dir)) : []) {
			const ref = parseBoardDocFileBase(base)
			if (ref?.kind === 'arbeit') generation = Math.max(generation, ref.generation)
		}
		const backups = path.join(dir, 'backups')
		for (const name of (await exists(backups)) ? await readdir(backups) : []) {
			// arbeit-<ISO>.bin (Generation 0) bzw. arbeit@<n>-<ISO>[-<i>].bin
			const m = /^arbeit(?:@([1-9]\d{0,8}))?-\d{4}-\d{2}-\d{2}T/.exec(name)
			if (m) generation = Math.max(generation, (m[1] === undefined ? 0 : Number(m[1])) + 1)
		}
		return generation
	}

	async function pruneBackups(
		courseId: string,
		olderThan: Date,
		modul: BoardModul = defaultCourseOrThrow(),
	): Promise<string[]> {
		if (!isValidCourseId(courseId)) return []
		const dir = path.join(boardDir({ courseId, modul }), 'backups')
		const removed: string[] = []
		for (const name of (await exists(dir)) ? await readdir(dir) : []) {
			// <doc>-<ISO>.bin, bei Namensgleichheit <doc>-<ISO>-<i>.bin (freeName)
			const m = ARCHIVE_FILE.exec(name)
			if (!m || !parseBoardDocFileBase(m[1])) continue
			const time = Date.parse(`${m[2]}T${m[3]}:${m[4]}:${m[5]}.${m[6]}Z`)
			if (Number.isNaN(time) || time >= olderThan.getTime()) continue
			const file = path.join(dir, name)
			await rm(file, { force: true })
			removed.push(file)
		}
		return removed
	}

	async function snapshotBoard(
		board: BoardKey,
		dir: string,
		now: Date,
		created: string[],
		deleted: string[],
	) {
		// gelöschtes Kurs-Board: nichts mehr anlegen
		if (istRaumVerworfen(board.courseId)) return
		// Board ohne eigenen Ordner (anderes Modul, nie geöffnet): nichts zu tun
		if (!(await exists(dir))) return
		const snapDir = path.join(dir, 'snapshots')
		const files = (await exists(snapDir)) ? await readdir(snapDir) : []

		// Erst aufräumen, dann vergleichen: Jedes vorhandene Dokument behält mindestens einen Snapshot (den neuesten).
		// Neueste zuerst: Bei älter als SNAPSHOT_KEEP_ALL_MS bleibt so der letzte Snapshot jedes (UTC-)Tages.
		const snapshots = files
			.map((name) => ({ name, parsed: parseSnapshotFileName(name) }))
			.filter((s): s is { name: string; parsed: NonNullable<typeof s.parsed> } => s.parsed !== null)
			.sort((a, b) => b.parsed.time - a.parsed.time)
		const kept: Array<{ file: string; base: string; gzipped: boolean }> = []
		const daysSeen = new Set<string>()
		for (const { name, parsed } of snapshots) {
			const file = path.join(snapDir, name)
			const age = now.getTime() - parsed.time
			const dayKey = `${parsed.base}/${parsed.day}`
			const drop = age > retentionMs || (age > SNAPSHOT_KEEP_ALL_MS && daysSeen.has(dayKey))
			if (age > SNAPSHOT_KEEP_ALL_MS) daysSeen.add(dayKey)
			if (drop) {
				await rm(file, { force: true })
				deleted.push(file)
			} else {
				kept.push({ file, base: parsed.base, gzipped: parsed.gzipped })
			}
		}

		for (const base of docFileBases(await readdir(dir))) {
			let current: Buffer
			try {
				current = await readFile(path.join(dir, `${base}.bin`))
			} catch (err) {
				// zwischen readdir und readFile archiviert (Reset)
				if (isErrno(err, 'ENOENT')) continue
				throw err
			}
			// `kept` ist nach Zeit absteigend sortiert
			const newest = kept.find((s) => s.base === base)
			if (newest) {
				const raw = await readFile(newest.file)
				if ((newest.gzipped ? await gunzip(raw) : raw).equals(current)) continue
			}
			await options.beforeCreateSnapshotDir?.(board)
			// ohne `recursive`: Ist der Raumordner inzwischen gelöscht, scheitert das, statt ihn neu anzulegen
			if (istRaumVerworfen(board.courseId)) return
			try {
				await mkdir(snapDir)
			} catch (err) {
				if (isErrno(err, 'ENOENT')) return
				if (!isErrno(err, 'EEXIST')) throw err
			}
			const target = path.join(snapDir, snapshotFileName(base, now))
			await writeAtomic(target, await gzip(current))
			created.push(target)
		}
	}

	async function snapshot(now: Date = new Date()) {
		const created: string[] = []
		const deleted: string[] = []
		for (const courseId of await listCourseIds()) {
			// Der Raumordner (Kurs `rootFolder`; ohne ihn hat der Index keinen Namen dafür, die Dateien werden trotzdem
			// gesichert) und jeder Kursordner: die Kurse des Index und alles, was auf der Platte liegt.
			const room = path.join(dataDir, courseId)
			const targets = [
				{ modul: courses().rootFolderCourse() ?? '', dir: room },
				...(await boardModules(courseId)).map((modul) => ({ modul, dir: path.join(room, modul) })),
				...(await courseFolders(courseId))
					.filter((f) => f === courses().rootFolderCourse())
					.map((modul) => ({ modul, dir: path.join(room, modul) })),
			]
			for (const { modul, dir } of targets) {
				try {
					await snapshotBoard({ courseId, modul }, dir, now, created, deleted)
				} catch (err) {
					logger.error({ err, courseId, modul }, 'Board-Snapshot fehlgeschlagen')
				}
			}
		}
		if (created.length > 0 || deleted.length > 0) {
			logger.info(
				{ created: created.length, deleted: deleted.length },
				'Board-Snapshots geschrieben/aufgeräumt',
			)
		}
		return { created, deleted }
	}

	return {
		loadInto,
		store,
		archive,
		listCourseIds,
		hasDocuments,
		listBoards,
		boardModules,
		unknownBoardFolders,
		generationFromFiles,
		snapshot,
		pruneBackups,
	}
}
