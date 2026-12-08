/**
 * scripts/push-lib.ts: the pure parts of the push command (reading a built course folder, giving it another id).
 * No code of the server is used here: the command talks to any installation through the API only.
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export interface LocalFile {
	path: string
	bytes: Buffer
}

export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

/**
 * Reads a built course folder (the output of the import) recursively. The staff trainer guide, which the import writes
 * outside the folder, is added as `leitfaden.json` from the first of `guideFile` that exists. Links and special files are an error.
 */
export function readBuiltCourse(dir: string, guideFile?: string | string[]): LocalFile[] {
	const files: LocalFile[] = []
	const walk = (relative: string) => {
		for (const name of readdirSync(join(dir, relative)).sort()) {
			const path = relative === '' ? name : `${relative}/${name}`
			const stat = lstatSync(join(dir, path))
			if (stat.isDirectory()) walk(path)
			else if (stat.isFile()) files.push({ path, bytes: readFileSync(join(dir, path)) })
			else throw new Error(`${path} is not a regular file`)
		}
	}
	walk('')
	const guide = [guideFile ?? []].flat().find((file) => existsSync(file))
	if (guide && !files.some((f) => f.path === 'leitfaden.json')) {
		files.push({ path: 'leitfaden.json', bytes: readFileSync(guide) })
	}
	return files
}

/** The course id a built folder says it has (`modul` of its manifest), or `null`. */
export function courseIdOf(files: LocalFile[]): string | null {
	const manifest = files.find((f) => f.path === 'manifest.json')
	if (!manifest) return null
	try {
		const id = (JSON.parse(manifest.bytes.toString('utf8')) as { modul?: unknown }).modul
		return typeof id === 'string' ? id : null
	} catch {
		return null
	}
}

const RETARGET = /^(manifest\.json|leitfaden(-oeffentlich)?\.json|slides\/[^/]+\.html)$/

/** Gives a built course another id: `/board-content/<from>/` becomes `/board-content/<to>/`, and `modul` follows. */
export function retarget(files: LocalFile[], from: string, to: string): LocalFile[] {
	if (from === to) return files
	return files.map((f) => {
		if (!RETARGET.test(f.path)) return f
		let text = f.bytes
			.toString('utf8')
			.replaceAll(`/board-content/${from}/`, `/board-content/${to}/`)
		if (f.path.endsWith('.json')) {
			const json = JSON.parse(text) as { modul?: unknown }
			if (json.modul === from) json.modul = to
			text = JSON.stringify(json)
		}
		return { path: f.path, bytes: Buffer.from(text, 'utf8') }
	})
}
