/**
 * server/board/asset-files.ts — Ablage der hochgeladenen Board-Dateien ohne HTTP-Teil (den hat assets.ts): Dateinamen,
 * Verweise aus dem Arbeitsdokument und das Aufräumen (beim Reset: generations.ts, stündlich: cleanup.ts).
 *
 *   <dataDir>/<courseId>/assets/<sha256>.<ext>   URL: /board/assets/<courseId>/<sha256>.<ext>
 */

import { readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { SPEICHER_ENDUNGEN } from './datei-arten.js'
import { isValidCourseId } from './rooms.js'

export const BOARD_ASSETS_PATH = '/board/assets'

/**
 * Name einer abgelegten Datei (inhaltsadressiert) als Muster-Quelle ohne Anker, für Suchmuster. Endungen aus
 * datei-arten.ts, längste zuerst, und mit Wortgrenze, damit `.json` nicht als `.js` und `.html` nicht als `.htm` gilt.
 */
export const ASSET_FILE_SOURCE = `[0-9a-f]{64}\\.(${SPEICHER_ENDUNGEN.join('|')})(?![A-Za-z0-9])`

/** Name einer abgelegten Datei (inhaltsadressiert), verankert. */
export const ASSET_FILE_PATTERN = new RegExp(`^${ASSET_FILE_SOURCE}$`)

/** Dateinamen der Assets des Raums, auf die `text` (z. B. JSON des Arbeitsdokuments) per URL verweist. */
export function referencedAssetFiles(text: string, courseId: string): Set<string> {
	const files = new Set<string>()
	const prefix = `${BOARD_ASSETS_PATH}/${courseId}/`
	for (let i = text.indexOf(prefix); i !== -1; i = text.indexOf(prefix, i + 1)) {
		const m = new RegExp(`^${ASSET_FILE_SOURCE}`).exec(text.slice(i + prefix.length))
		if (m) files.add(m[0])
	}
	return files
}

/**
 * Löscht die Assets des Raums, die nicht in `keep` stehen und vor `olderThan` geschrieben wurden (Reset: nichts
 * anfassen, was während des Resets hochgeladen wurde). Gibt die gelöschten Dateinamen zurück.
 */
export async function pruneAssets(options: {
	dataDir: string
	courseId: string
	keep: ReadonlySet<string>
	olderThan: Date
}): Promise<string[]> {
	const { courseId, keep, olderThan } = options
	if (!isValidCourseId(courseId)) return []
	const dir = path.join(path.resolve(options.dataDir), courseId, 'assets')
	let names: string[]
	try {
		names = await readdir(dir)
	} catch {
		return []
	}
	const removed: string[] = []
	for (const name of names) {
		if (!ASSET_FILE_PATTERN.test(name) || keep.has(name)) continue
		const file = path.join(dir, name)
		const info = await stat(file).catch(() => null)
		if (!info || info.mtimeMs >= olderThan.getTime()) continue
		await rm(file, { force: true })
		removed.push(name)
	}
	return removed
}

/** tmp-Datei eines Uploads (assets.ts), auch aus älteren Versionen (`.<datei>.<zufall>.tmp`). */
const UPLOAD_TMP_PATTERN = /^\..+\.tmp$/

/** Löscht liegengebliebene Upload-tmp-Dateien des Raums, die vor `olderThan` zuletzt geschrieben wurden. */
export async function pruneStaleUploads(options: {
	dataDir: string
	courseId: string
	olderThan: Date
}): Promise<string[]> {
	const { courseId, olderThan } = options
	if (!isValidCourseId(courseId)) return []
	const dir = path.join(path.resolve(options.dataDir), courseId, 'assets')
	let names: string[]
	try {
		names = await readdir(dir)
	} catch {
		return []
	}
	const removed: string[] = []
	for (const name of names) {
		if (!UPLOAD_TMP_PATTERN.test(name)) continue
		const info = await stat(path.join(dir, name)).catch(() => null)
		if (!info || info.mtimeMs >= olderThan.getTime()) continue
		await rm(path.join(dir, name), { force: true })
		removed.push(name)
	}
	return removed
}
