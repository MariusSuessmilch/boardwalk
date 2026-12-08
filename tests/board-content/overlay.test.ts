/**
 * The overlay mechanism (scripts/apply-overlay.ts): `--clean` removes exactly what was copied. A clone that keeps a
 * content folder as `overlay/` inside the repository is checked too: everything in it lands in a path that Git ignores.
 * A plain clone has no such folder (the content folder lives elsewhere, docs/content-folder.md); those two tests are
 * skipped then.
 */
import { spawnSync } from 'node:child_process'
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const BUILT = join(resolve(__dirname, '../..'), 'tests/content/built')

const ROOT = resolve(__dirname, '../..')

function files(directory: string, base = directory): string[] {
	if (!existsSync(directory)) return []
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name)
		return entry.isDirectory() ? files(path, base) : [path.slice(base.length + 1)]
	})
}

/** Files of overlay/ that deliberately replace a tracked file of the engine; the clean-up restores the original. */
const REPLACES_TRACKED = ['public/board-content/courses.json', 'server/board-content/courses.json']
const hasOverlayFolder = existsSync(join(ROOT, 'overlay'))

describe('overlay/ files are not tracked after they are copied', () => {
	const hasGit = spawnSync('git', ['-C', ROOT, 'rev-parse', '--git-dir']).status === 0
	it.skipIf(!hasGit || !hasOverlayFolder)('every target path of overlay/ is ignored by Git', () => {
		const targets = files(join(ROOT, 'overlay')).filter((path) => !REPLACES_TRACKED.includes(path))
		const open = targets.filter(
			(path) =>
				spawnSync('git', ['-C', ROOT, 'check-ignore', '-q', '--no-index', '--', path]).status !== 0,
		)
		expect(open, 'add these paths to .gitignore (section "overlay")').toEqual([])
	})
})

describe('overlay/ files that replace tracked files', () => {
	it.skipIf(!hasOverlayFolder)('are the course index and nothing else', () => {
		const tracked = spawnSync('git', ['-C', ROOT, 'ls-files'], {
			encoding: 'utf8',
			maxBuffer: 1 << 26,
		})
		if (tracked.status !== 0) return
		const trackedFiles = new Set(tracked.stdout.split('\n'))
		const replacing = files(join(ROOT, 'overlay')).filter((path) => trackedFiles.has(path))
		expect(replacing.sort()).toEqual([...REPLACES_TRACKED].sort())
	})
})

describe('apply-overlay.ts and --clean', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'overlay-test-'))
	afterAll(() => rmSync(tmp, { recursive: true, force: true }))

	const run = (...args: string[]) =>
		spawnSync(
			join(ROOT, 'node_modules/.bin/tsx'),
			[join(tmp, 'scripts', 'apply-overlay.ts'), ...args],
			{
				cwd: tmp,
				encoding: 'utf8',
			},
		)

	it('copies, records a manifest and removes only what it copied', () => {
		mkdirSync(join(tmp, 'scripts'), { recursive: true })
		writeFileSync(join(tmp, 'package.json'), '{"type":"module"}')
		copyFileSync(join(ROOT, 'scripts/apply-overlay.ts'), join(tmp, 'scripts/apply-overlay.ts'))
		mkdirSync(join(tmp, 'overlay/a/b'), { recursive: true })
		writeFileSync(join(tmp, 'overlay/a/b/new.txt'), 'new')
		writeFileSync(join(tmp, 'overlay/a/existing.txt'), 'from overlay')
		mkdirSync(join(tmp, 'a'), { recursive: true })
		writeFileSync(join(tmp, 'a/existing.txt'), 'tracked original')
		writeFileSync(join(tmp, 'a/other.txt'), 'untouched')

		expect(run().status).toBe(0)
		expect(readFileSync(join(tmp, 'a/b/new.txt'), 'utf8')).toBe('new')
		expect(readFileSync(join(tmp, 'a/existing.txt'), 'utf8')).toBe('from overlay')
		const manifest = JSON.parse(readFileSync(join(tmp, '.overlay-manifest'), 'utf8'))
		expect(manifest).toEqual({
			source: expect.stringMatching(/overlay$/),
			copied: ['a/b/new.txt'],
			replaced: ['a/existing.txt'],
		})

		// a second run keeps the record
		expect(run().status).toBe(0)
		expect(JSON.parse(readFileSync(join(tmp, '.overlay-manifest'), 'utf8'))).toEqual(manifest)

		const cleaned = run('--clean')
		expect(cleaned.status).toBe(0)
		expect(existsSync(join(tmp, 'a/b'))).toBe(false)
		expect(existsSync(join(tmp, '.overlay-manifest'))).toBe(false)
		// everything else stays; the replaced file is named and gets its original content back
		expect(readFileSync(join(tmp, 'a/other.txt'), 'utf8')).toBe('untouched')
		expect(readFileSync(join(tmp, 'a/existing.txt'), 'utf8')).toBe('tracked original')
		expect(cleaned.stdout).toMatch(/a\/existing\.txt existed before .*restored/)
		expect(existsSync(join(tmp, '.overlay-replaced'))).toBe(false)
	}, 30_000)
})

describe('a content folder outside the repository', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'content-folder-test-'))
	afterAll(() => rmSync(tmp, { recursive: true, force: true }))
	const repo = join(tmp, 'engine clone')
	const folder = join(tmp, 'my content', 'folder')
	const INDEX = 'public/board-content/courses.json'
	const COURSE = 'public/board-content/mycourse'

	const git = (...args: string[]) =>
		spawnSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], {
			encoding: 'utf8',
		})
	const status = () => git('status', '--porcelain').stdout
	const run = (args: string[], env: Record<string, string> = {}) =>
		spawnSync(
			join(ROOT, 'node_modules/.bin/tsx'),
			[join(repo, 'scripts', 'apply-overlay.ts'), ...args],
			{
				cwd: repo,
				encoding: 'utf8',
				env: { ...process.env, BOARDWALK_CONTENT_FOLDER: '', ...env },
			},
		)
	const courseIds = () =>
		(JSON.parse(readFileSync(join(repo, INDEX), 'utf8')).courses as { id: string }[]).map(
			(c) => c.id,
		)
	const put = (base: string, path: string, content: string) => {
		mkdirSync(join(base, path, '..'), { recursive: true })
		writeFileSync(join(base, path), content)
	}
	const copyDirectory = (from: string, to: string) =>
		spawnSync('cp', ['-R', from, to], { encoding: 'utf8' })

	it('applies a folder given with --from, lists its course and is clean after --clean', () => {
		mkdirSync(join(repo, 'scripts'), { recursive: true })
		writeFileSync(join(repo, 'package.json'), '{"type":"module"}')
		copyFileSync(join(ROOT, 'scripts/apply-overlay.ts'), join(repo, 'scripts/apply-overlay.ts'))
		mkdirSync(join(repo, 'public/board-content'), { recursive: true })
		copyFileSync(join(BUILT, INDEX), join(repo, INDEX))
		writeFileSync(join(repo, '.gitignore'), 'public/theme/\n')
		expect(git('init', '-q').status).toBe(0)
		expect(git('add', '-A').status).toBe(0)
		expect(git('commit', '-q', '-m', 'engine').status).toBe(0)
		expect(status()).toBe('')

		// the content folder: one course, a theme, a changed course index
		copyDirectory(join(BUILT, 'public/board-content/sample'), join(tmp, 'sample-copy'))
		mkdirSync(join(folder, COURSE), { recursive: true })
		spawnSync('cp', ['-R', join(tmp, 'sample-copy') + '/.', join(folder, COURSE)])
		put(folder, 'public/theme/theme.css', ':root { --board-font: serif; }')
		const index = JSON.parse(readFileSync(join(repo, INDEX), 'utf8'))
		index.courses.push({ id: 'mycourse', name: 'My course', order: 3, guide: 'none' })
		put(folder, INDEX, JSON.stringify(index, null, '\t') + '\n')

		const applied = run(['--from', folder])
		expect(applied.status, applied.stderr).toBe(0)
		expect(courseIds()).toContain('mycourse')
		expect(existsSync(join(repo, COURSE, 'manifest.json'))).toBe(true)
		expect(existsSync(join(repo, 'public/theme/theme.css'))).toBe(true)
		const manifest = JSON.parse(readFileSync(join(repo, '.overlay-manifest'), 'utf8'))
		expect(manifest.source).toMatch(/my content[\\/]folder$/)
		expect(manifest.replaced).toEqual([INDEX])
		// the course id is unknown to .gitignore: it is listed in .git/info/exclude, the replaced index shows as modified
		expect(status().trim()).toBe(`M ${INDEX}`)
		const exclude = readFileSync(join(repo, '.git/info/exclude'), 'utf8')
		expect(exclude).toContain('BEGIN boardwalk content folder')
		expect(exclude).toContain('/public/board-content/mycourse/manifest.json')
		expect(exclude).not.toContain('public/theme') // covered by .gitignore already

		const cleaned = run(['--clean'])
		expect(cleaned.status, cleaned.stderr).toBe(0)
		expect(status()).toBe('')
		expect(existsSync(join(repo, COURSE))).toBe(false)
		expect(existsSync(join(repo, 'public/theme'))).toBe(false)
		expect(courseIds()).not.toContain('mycourse')
		expect(readFileSync(join(repo, '.git/info/exclude'), 'utf8')).not.toContain('boardwalk')
		expect(existsSync(join(repo, '.overlay-manifest'))).toBe(false)
	}, 60_000)

	it('a second apply removes what is gone from the folder and restores a replaced file', () => {
		expect(run([], { BOARDWALK_CONTENT_FOLDER: folder }).status).toBe(0) // the variable selects the folder
		expect(existsSync(join(repo, COURSE, 'manifest.json'))).toBe(true)
		expect(status()).not.toBe('')

		rmSync(join(folder, COURSE), { recursive: true })
		rmSync(join(folder, INDEX))
		rmSync(join(folder, 'public/theme'), { recursive: true })
		put(folder, 'public/other.txt', 'x')
		const again = run(['--from', folder])
		expect(again.status, again.stderr).toBe(0)
		expect(existsSync(join(repo, COURSE))).toBe(false)
		expect(existsSync(join(repo, 'public/theme'))).toBe(false)
		expect(readFileSync(join(repo, 'public/other.txt'), 'utf8')).toBe('x')
		expect(courseIds()).not.toContain('mycourse') // the index has its original back
		expect(JSON.parse(readFileSync(join(repo, '.overlay-manifest'), 'utf8'))).toMatchObject({
			copied: ['public/other.txt'],
			replaced: [],
		})
		expect(status()).toBe('')

		expect(run(['--clean']).status).toBe(0)
		expect(existsSync(join(repo, 'public/other.txt'))).toBe(false)
		expect(status()).toBe('')
	}, 60_000)

	it('says so and exits 0 without a content folder, and fails for a missing one', () => {
		const none = run([])
		expect(none.status).toBe(0)
		expect(none.stdout).toMatch(/no content folder/)
		const missing = run(['--from', join(tmp, 'nowhere')])
		expect(missing.status).toBe(1)
		expect(missing.stderr).toMatch(/not a folder/)
	}, 30_000)
})
