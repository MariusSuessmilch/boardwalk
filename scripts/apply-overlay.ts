/**
 * Copies a content folder over the working tree: `<folder>/<path>` becomes `<path>`. Files only; existing files are
 * replaced. The content folder holds what belongs to one installation (courses, theme, import adapter, settings,
 * documents) and mirrors the repository tree. It can be any folder, typically in the user's own repository (see
 * docs/content-folder.md). Run it with `npm run overlay` or, on the server before the build, with plain Node
 * (`node --experimental-strip-types scripts/apply-overlay.ts`; only Node built-ins are used).
 *
 * Which folder: `--from <folder>`, else the environment variable `BOARDWALK_CONTENT_FOLDER`, else `overlay/` in the
 * repository if it exists. With none of them there is nothing to apply (exit 0).
 *
 * The copied paths and the folder are recorded in `.overlay-manifest` (Git-ignored). `npm run overlay:clean`
 * (`--clean`) removes exactly the files recorded there and then the manifest; it needs no argument. A file that the
 * folder replaced (a target that existed before and was not copied by an earlier run) is never removed by the
 * clean-up: it is listed as `replaced` in the manifest. Before it is overwritten the first time, its content is saved
 * under `.overlay-replaced/` (Git-ignored); the clean-up puts it back from there (a replaced file without a saved copy
 * is only named, restore it with Git). The course index is such a file.
 *
 * A second run with a changed folder first removes what the folder no longer contains: a copied file is deleted, a
 * replaced file gets its saved original back. The folder is the truth, the tree follows it.
 *
 * Git: copied paths that no `.gitignore` rule covers (the folder's course ids are unknown to the engine) are listed in
 * `.git/info/exclude` between two marker lines, so `git status` stays clean. The clean-up removes the block. Replaced
 * files are not listed: a tracked file shows as modified until the clean-up restores it.
 */
import { spawnSync } from 'node:child_process'
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	rmdirSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const manifestFile = join(root, '.overlay-manifest')
const savedFolder = join(root, '.overlay-replaced')
const BEGIN =
	'# BEGIN boardwalk content folder (written by npm run overlay, removed by npm run overlay:clean)'
const END = '# END boardwalk content folder'

interface Manifest {
	/** The content folder of the last run (absolute path); informational. */
	source?: string
	/** Paths (relative to the repository root) that the folder created or refreshed. */
	copied: string[]
	/** Paths that existed before and were overwritten; the clean-up restores them from `.overlay-replaced/`. */
	replaced: string[]
}

function readManifest(): Manifest {
	try {
		const json = JSON.parse(readFileSync(manifestFile, 'utf8')) as Partial<Manifest>
		return { source: json.source, copied: json.copied ?? [], replaced: json.replaced ?? [] }
	} catch {
		return { copied: [], replaced: [] }
	}
}

/** The content folder: `--from`, the environment variable, or `overlay/`; null when there is none. */
function findSource(): string | null {
	const flag = process.argv.indexOf('--from')
	if (flag !== -1) {
		const value = process.argv[flag + 1]
		if (!value || value.startsWith('--')) throw new Error('overlay: --from needs a folder')
		return explicit(value, '--from')
	}
	const fromEnvironment = process.env.BOARDWALK_CONTENT_FOLDER
	if (fromEnvironment) return explicit(fromEnvironment, 'BOARDWALK_CONTENT_FOLDER')
	const fallback = join(root, 'overlay')
	return existsSync(fallback) ? fallback : null
}

function explicit(value: string, origin: string): string {
	const folder = resolve(process.cwd(), value)
	if (!existsSync(folder) || !statSync(folder).isDirectory()) {
		throw new Error(`overlay: ${origin} points to ${folder}, which is not a folder`)
	}
	if (folder === root)
		throw new Error('overlay: the content folder cannot be the repository itself')
	return folder
}

function listFiles(base: string, directory = base): string[] {
	const files: string[] = []
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const from = join(directory, entry.name)
		if (entry.isDirectory()) files.push(...listFiles(base, from))
		else if (entry.isFile())
			files.push(
				from
					.slice(base.length + 1)
					.split(sep)
					.join('/'),
			)
	}
	return files.sort()
}

/** Removes empty folders from the file's folder upwards, never the repository root. */
function removeEmptyFolders(file: string): void {
	let directory = dirname(join(root, file))
	while (directory !== root && directory.startsWith(root)) {
		try {
			rmdirSync(directory)
		} catch {
			return
		}
		directory = dirname(directory)
	}
}

function git(args: string[], input?: string) {
	return spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', input, maxBuffer: 1 << 28 })
}

/** `.git/info/exclude` (shared by all worktrees of the repository), or null when this is not a Git checkout. */
function excludeFile(): string | null {
	const result = git(['rev-parse', '--git-path', 'info/exclude'])
	return result.status === 0 ? resolve(root, result.stdout.trim()) : null
}

function withoutBlock(text: string): string {
	const begin = text.indexOf(BEGIN)
	if (begin === -1) return text
	const end = text.indexOf(END, begin)
	const after = end === -1 ? text.length : end + END.length
	return text.slice(0, begin).replace(/\n*$/, '\n') + text.slice(after).replace(/^\n/, '')
}

function readExclude(file: string): string {
	try {
		return readFileSync(file, 'utf8')
	} catch {
		return ''
	}
}

/** A path as a root-anchored ignore pattern (glob characters and a leading `#` or `!` are escaped). */
function pattern(path: string): string {
	return (
		'/' +
		path
			.replace(/[\\*?[\]]/g, '\\$&')
			.replace(/^([#!])/, '\\$1')
			.replace(/ +$/, (m) => m.replace(/ /g, '\\ '))
	)
}

/** Writes the block with the given paths (or removes it when the list is empty). */
function writeExclude(paths: string[]): void {
	const file = excludeFile()
	if (!file) return
	const text = withoutBlock(readExclude(file))
	if (!paths.length && text === readExclude(file)) return
	const block = paths.length ? `${BEGIN}\n${paths.map(pattern).join('\n')}\n${END}\n` : ''
	mkdirSync(dirname(file), { recursive: true })
	writeFileSync(file, text + block)
}

/** The paths that no ignore rule of the repository covers (the block of an earlier run does not count). */
function notIgnored(paths: string[]): string[] {
	if (!paths.length || !excludeFile()) return []
	writeExclude([])
	const result = git(['check-ignore', '--no-index', '-z', '--stdin'], paths.join('\0') + '\0')
	if (result.status !== 0 && result.status !== 1) return []
	const ignored = new Set(result.stdout.split('\0'))
	return paths.filter((path) => !ignored.has(path))
}

function apply(): void {
	const source = findSource()
	if (!source) {
		console.log(
			'overlay: no content folder (no --from, no BOARDWALK_CONTENT_FOLDER, no overlay/ folder), nothing to apply',
		)
		return
	}
	const files = listFiles(source)
	const refused = files.filter((file) => file === '.git' || file.startsWith('.git/'))
	if (refused.length)
		throw new Error(`overlay: the folder holds files under .git/: ${refused.join(', ')}`)

	const earlier = readManifest()
	const copied = new Set(earlier.copied)
	const replaced = new Set(earlier.replaced)
	const wanted = new Set(files)

	// what the folder no longer contains goes away: copied files are deleted, replaced files get their original back
	for (const file of earlier.copied) {
		if (wanted.has(file)) continue
		rmSync(join(root, file), { force: true })
		removeEmptyFolders(file)
		copied.delete(file)
		console.log(`overlay: removed ${file} (no longer in the folder)`)
	}
	for (const file of earlier.replaced) {
		if (wanted.has(file)) continue
		const saved = join(savedFolder, file)
		if (existsSync(saved)) {
			copyFileSync(saved, join(root, file))
			rmSync(saved, { force: true })
			console.log(`overlay: restored ${file} (no longer in the folder)`)
		} else console.log(`overlay: ${file} is no longer in the folder, restore it with Git`)
		replaced.delete(file)
	}

	for (const file of files) {
		const to = join(root, file)
		if (existsSync(to) && !copied.has(file)) {
			if (!replaced.has(file)) {
				mkdirSync(dirname(join(savedFolder, file)), { recursive: true })
				copyFileSync(to, join(savedFolder, file))
			}
			replaced.add(file)
		} else copied.add(file)
		mkdirSync(dirname(to), { recursive: true })
		copyFileSync(join(source, file), to)
		console.log(`overlay: ${file}`)
	}
	for (const file of replaced) copied.delete(file)
	const copiedList = [...copied].sort()
	const replacedList = [...replaced].sort()
	writeFileSync(
		manifestFile,
		JSON.stringify({ source, copied: copiedList, replaced: replacedList }, null, '\t') + '\n',
	)

	const open = notIgnored([...copiedList, '.overlay-manifest', '.overlay-replaced/'])
	writeExclude(open)
	if (open.length) {
		console.log(
			`overlay: ${open.length} path(s) are not in any .gitignore, listed in .git/info/exclude`,
		)
	}
	console.log(`overlay: ${files.length} file(s) copied from ${source}`)
}

function clean(): void {
	const { copied, replaced } = readManifest()
	if (!existsSync(manifestFile)) {
		console.log('overlay: no .overlay-manifest, nothing to clean')
		return
	}
	for (const file of copied) {
		rmSync(join(root, file), { force: true })
		removeEmptyFolders(file)
	}
	rmSync(manifestFile)
	console.log(`overlay: ${copied.length} file(s) removed`)
	for (const file of replaced) {
		const saved = join(savedFolder, file)
		if (existsSync(saved)) {
			copyFileSync(saved, join(root, file))
			console.log(`overlay: ${file} existed before and was overwritten, original restored`)
		} else console.log(`overlay: ${file} existed before and was overwritten, restore it with Git`)
	}
	rmSync(savedFolder, { recursive: true, force: true })
	writeExclude([])
}

try {
	if (process.argv.includes('--clean')) clean()
	else apply()
} catch (error) {
	console.error((error as Error).message)
	process.exit(1)
}
