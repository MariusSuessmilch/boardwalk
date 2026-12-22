/**
 * The generic import (`scripts/board-content/`) knows no company course, no path into the company's source repository,
 * no Miro extract, no handbook parser and no call of the company's video tool. All of that is an adapter in `overlay/`
 * (see scripts/board-content/adapter.ts). This test scans the generic files for such words; what is left is listed
 * below with the reason, and every entry has to match something (a stale entry fails the test).
 *
 * Files that `npm run overlay` copied into the folder are the overlay's, not the generic import's: they are skipped.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const GENERIC = join(ROOT, 'scripts', 'board-content')

/** Words that tie the generic import to one organisation (case-insensitive). */
const COMPANY =
	/automation|karriere|einstieg|tool-praxistag|kursunterlagen|handbuch|handbook|miro|design\/logos|uebungsfirma|übungsfirma|video\.py|tools\/video|build_leitfaden|onlinekurs/i

interface Allowed {
	file: RegExp
	/** Matches the lines of that file that may keep the word. */
	line: RegExp
	reason: string
}

const ALLOWED: Allowed[] = [
	{
		file: /^(marken|quiz|render|import|slide-quality|slide-video)\.ts$/,
		line: /data-miro|miro-quelle|miro-kopiertext|miroFrameId/i,
		reason:
			'names of the slide source format (attribute `data-miro`, head meta `miro-quelle` and `miro-kopiertext`) and the manifest field `miroFrameId`; they are part of the contract of existing slide sources and manifests, renaming them needs a migration of every source and every stored course',
	},
	{
		file: /^adapter\.ts$/,
		line: /miroFrameId/,
		reason: 'the manifest field `miroFrameId` in the frame type that guide builders receive',
	},
	{
		file: /^import\.ts$/,
		line: /\bhandbuch: KONFIG\.ordner/,
		reason:
			'stored key `quelle.handbuch` of leitfaden.json (read by the server and the tests of existing courses); it names the folder of the guide source, whatever it is',
	},
]

function files(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name)
		if (entry.isDirectory()) return files(path)
		return /\.(ts|tsx|html|json|css)$/.test(entry.name) ? [path] : []
	})
}

/** Generic files only: those that the overlay put there are skipped. */
function genericFiles(): string[] {
	return files(GENERIC).filter((path) => !existsSync(join(ROOT, 'overlay', relative(ROOT, path))))
}

function hits(): { file: string; line: number; text: string }[] {
	return genericFiles().flatMap((path) =>
		readFileSync(path, 'utf8')
			.split('\n')
			.flatMap((text, i) =>
				COMPANY.test(text)
					? [
							{
								file: relative(GENERIC, path).split('\\').join('/'),
								line: i + 1,
								text: text.trim(),
							},
						]
					: [],
			),
	)
}

describe('the generic import contains nothing of one organisation', () => {
	const found = hits()

	it('every hit is on the allow list', () => {
		const open = found.filter(
			(h) => !ALLOWED.some((a) => a.file.test(h.file) && a.line.test(h.text)),
		)
		expect(
			open.map((h) => `${h.file}:${h.line}  ${h.text}`),
			'move this to the adapter (overlay/) or add it to the allow list with a reason',
		).toEqual([])
	})

	it('every allow-list entry still matches something', () => {
		for (const a of ALLOWED) {
			expect(
				found.some((h) => a.file.test(h.file) && a.line.test(h.text)),
				a.reason,
			).toBe(true)
		}
	})

	it('scans the generic files (and not nothing)', () => {
		expect(genericFiles().length).toBeGreaterThan(15)
		expect(genericFiles().map((p) => relative(GENERIC, p))).toContain('import.ts')
	})
})
