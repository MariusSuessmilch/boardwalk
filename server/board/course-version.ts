/**
 * server/board/course-version.ts: builds the folder of one published version of an uploaded course,
 * `<AUTH_DATA_DIR>/inhalte/<course>@<12 hex>/`.
 *
 * A version holds exactly the checked files of the draft that belong in a pack folder: `manifest.json`, the public
 * guide, and everything below a pack folder (`slides/`, `assets/` ...). The staff guide (`leitfaden.json`), the import
 * report and anything else at the pack root are not part of it, whatever a slide or a title says. Files whose bytes are
 * stored unchanged are hard-linked from the draft (`fs.link`, a streamed copy when linking fails), so a publish costs
 * no disk for them and no memory. That is safe because a draft file is never written in place (course-drafts.ts
 * `installDraftFile`: temporary file, then rename, so the draft gets a new inode and the version keeps the old one).
 * Only the files that carry pack addresses are rewritten (`/board-content/<course>/` becomes `/board/inhalt/<stand>/`),
 * one at a time: the manifest, the slides and the public guide.
 *
 * The folder is built beside the target and renamed. It ends with a marker file `.version.json` (course, stand, time,
 * the checked files with their hashes): a folder with the marker is never deleted by the cleanup, whatever the registry
 * says, and a folder under the same name without a matching marker is never adopted.
 */

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { constants, copyFile, link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { InhaltFehler, inhalteDir, standUrl, VERSION_MARKER_FILE } from './inhalte.js'

export const MARKER_FILE = VERSION_MARKER_FILE
export const PUBLIC_GUIDE = 'leitfaden-oeffentlich.json'

export interface VersionMarker {
	course: string
	stand: string
	publishedAt: string
	/** Pack path to the sha256 of its bytes in the draft. */
	files: Record<string, string>
}

/** The checked paths that enter a version: the manifest, the public guide and every file below a pack folder. */
export function versionPaths(checked: Iterable<string>): string[] {
	return [...checked]
		.filter((p) => p.includes('/') || p === 'manifest.json' || p === PUBLIC_GUIDE)
		.sort()
}

/** Reads the marker of a version folder; `null` when there is none or it cannot be read. */
export async function readMarker(folder: string): Promise<VersionMarker | null> {
	try {
		const raw = JSON.parse(await readFile(path.join(folder, MARKER_FILE), 'utf8')) as VersionMarker
		return typeof raw.course === 'string' && typeof raw.stand === 'string' ? raw : null
	} catch {
		return null
	}
}

/** Links a file; copies it when the file system will not link (another device, no permission). */
async function linkOrCopy(from: string, to: string): Promise<void> {
	try {
		await link(from, to)
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code
		if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'EMLINK' && code !== 'ENOTSUP') throw err
		await copyFile(from, to, constants.COPYFILE_FICLONE)
	}
}

export interface BuildVersionInput {
	course: string
	stand: string
	/** The draft folder. */
	draftDir: string
	/** The checked files of the draft: pack path to sha256 of the stored bytes. */
	hashes: Record<string, string>
	root?: string
}

/**
 * Builds the version. Throws `InhaltFehler` when a folder of this name exists that this course did not write.
 * Returns the paths the version holds.
 */
export async function buildVersion(input: BuildVersionInput): Promise<string[]> {
	const { course, stand, draftDir: source, hashes } = input
	const root = input.root ?? inhalteDir()
	const target = path.join(root, stand)
	const prefix = `/board-content/${course}/`
	const next = standUrl(stand)

	if (existsSync(target)) {
		const marker = await readMarker(target)
		if (marker?.course !== course || marker.stand !== stand) {
			throw new InhaltFehler(
				`A folder named ${stand} exists on the server and was not written by a publish of this course; it is left as it is.`,
			)
		}
		return versionPaths(Object.keys(marker.files))
	}

	const paths = versionPaths(Object.keys(hashes))
	await mkdir(root, { recursive: true })
	const temp = path.join(root, `.tmp-${randomBytes(6).toString('hex')}`)
	try {
		await mkdir(temp)
		for (const p of paths) {
			const from = path.join(source, ...p.split('/'))
			const to = path.join(temp, ...p.split('/'))
			await mkdir(path.dirname(to), { recursive: true })
			if (p === 'manifest.json' || p === PUBLIC_GUIDE || /^slides\/[^/]+\.html$/.test(p)) {
				const text = (await readFile(from)).toString('utf8')
				if (text.includes(prefix)) {
					await writeFile(to, text.replaceAll(prefix, next))
					continue
				}
			}
			await linkOrCopy(from, to)
		}
		const marker: VersionMarker = {
			course,
			stand,
			publishedAt: new Date().toISOString(),
			files: Object.fromEntries(paths.map((p) => [p, hashes[p]])),
		}
		await writeFile(path.join(temp, MARKER_FILE), JSON.stringify(marker))
		try {
			await rename(temp, target)
		} catch (err) {
			// a second publish of the same draft was faster; its folder has the same content
			if (!existsSync(target)) throw err
		}
	} finally {
		await rm(temp, { recursive: true, force: true })
	}
	return paths
}
