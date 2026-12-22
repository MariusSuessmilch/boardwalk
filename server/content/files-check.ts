/* eslint-disable no-irregular-whitespace -- the byte order mark is matched on purpose */
/**
 * Checks of the files of a pack (design C.5 "Other files" and "Paths"): path rules for every file, the type of a file
 * by its extension within its folder and by its first bytes, size limits, and the content rules of each kind (slide
 * fragments, SVG assets, quiz files, interactive pages, the trainer guide).
 *
 * Layout of a pack (the output of the import in `public/board-content/<course>/`):
 *
 *   manifest.json, import-bericht.json, leitfaden.json (optional)
 *   leitfaden-oeffentlich.json    only if the manifest declares a public trainer guide
 *   slides/<name>.html            thumbs/<name>.webp   thumbs-s/<name>.webp
 *   assets/**                     png jpg jpeg gif webp svg
 *   docs/<name>.<ext>             txt md csv json xlsx pdf
 *   quiz/<name>.json              interaktiv/<name>.html   interaktiv/<dir>/<file>.wasm|wad
 *                                 interaktiv/<dir>/<file>.js   only if the manifest names it (see PackAllowances)
 *   videos/<name>.mp4|webp|vtt
 *
 * Everything else is rejected.
 */
import { z } from 'zod'
import { artFuerEndung, type DateiArt } from '../board/datei-arten.js'
import { KOPF_BYTES, kopfPasst, textPruefer } from '../board/asset-inhalt.js'
import { checkFragment, type FragmentMarkers } from './fragment-check.js'
import { allowlistVerstoesse } from './guide-allowlist.js'
import { checkInteractivePage } from './interactive-check.js'
import { checkPackPath, checkPathCollisions } from './paths.js'
import { pruefeQuizDatei } from './quiz-check.js'
import { finding, type Finding } from './types.js'

const KIB = 1024
const MIB = 1024 * KIB

export type FileKind =
	| 'manifest'
	| 'report'
	| 'guide'
	| 'slide'
	| 'thumbnail'
	| 'image'
	| 'svg'
	| 'document'
	| 'quiz'
	| 'interactive-page'
	| 'interactive-file'
	| 'video'
	| 'video-poster'
	| 'subtitles'

/** Size limits per kind (design C.4). */
export const SIZE_LIMITS: Readonly<Record<FileKind, number>> = {
	manifest: 4 * MIB,
	report: 4 * MIB,
	guide: 4 * MIB,
	slide: 512 * KIB,
	thumbnail: 200 * KIB,
	image: 20 * MIB,
	svg: 2 * MIB,
	document: 5 * MIB,
	quiz: 64 * KIB,
	// parsed as a whole; more (a film as a data: address) exhausts the memory of the check and once took the server down
	'interactive-page': 4 * MIB,
	'interactive-file': 50 * MIB,
	video: 50 * MIB,
	'video-poster': 2 * MIB,
	subtitles: MIB,
}

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp']
const DOCUMENT_EXTENSIONS = ['txt', 'md', 'csv', 'json', 'xlsx', 'pdf']

/** File name of the public trainer guide (`manifest.leitfaden`), at the pack root and nowhere else. */
export const PUBLIC_GUIDE_FILE = 'leitfaden-oeffentlich.json'

/** What a valid manifest allows beyond the fixed layout. Without a manifest: nothing. */
export interface PackAllowances {
	/**
	 * Paths `interaktiv/<dir>/<name>.js` that the manifest names among the large files (`dateien`) of the area whose page
	 * is `interaktiv/<dir>.html`. Such a script (an engine like the one of the Doom slide) runs only inside the sandboxed
	 * iframe of its area: the board fetches it and passes it in with postMessage, the page runs it there
	 * (`sandbox="allow-scripts"` without `allow-same-origin`, a policy without network), never in the app itself.
	 */
	interactiveScripts: ReadonlySet<string>
	/** The manifest declares a public trainer guide at `PUBLIC_GUIDE_FILE`. */
	publicGuide: boolean
}

export const NO_ALLOWANCES: PackAllowances = { interactiveScripts: new Set(), publicGuide: false }

export interface PackFile {
	/** Path relative to the pack, with `/`. */
	path: string
	size: number
	/** Reads the whole file. Called at most once per check. */
	read(): Buffer
}

function extensionOf(path: string): string {
	const name = path.slice(path.lastIndexOf('/') + 1)
	const dot = name.lastIndexOf('.')
	return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** What a file is, from its place in the pack and what the manifest allows; `null` for a file that has no place. */
export function classifyPackFile(
	path: string,
	allow: PackAllowances = NO_ALLOWANCES,
): FileKind | null {
	const parts = path.split('/')
	const extension = extensionOf(path)
	const [folder] = parts
	if (parts.length === 1) {
		if (path === 'manifest.json') return 'manifest'
		if (path === 'import-bericht.json') return 'report'
		if (path === 'leitfaden.json') return 'guide'
		if (path === PUBLIC_GUIDE_FILE && allow.publicGuide) return 'guide'
		return null
	}
	switch (folder) {
		case 'slides':
			return parts.length === 2 && extension === 'html' ? 'slide' : null
		case 'thumbs':
		case 'thumbs-s':
			return parts.length === 2 && extension === 'webp' ? 'thumbnail' : null
		case 'assets':
			if (IMAGE_EXTENSIONS.includes(extension)) return 'image'
			return extension === 'svg' ? 'svg' : null
		case 'docs':
			return parts.length === 2 && DOCUMENT_EXTENSIONS.includes(extension) ? 'document' : null
		case 'quiz':
			return parts.length === 2 && extension === 'json' ? 'quiz' : null
		case 'interaktiv':
			if (parts.length === 2 && extension === 'html') return 'interactive-page'
			if (parts.length === 3 && (extension === 'wasm' || extension === 'wad'))
				return 'interactive-file'
			if (parts.length === 3 && extension === 'js' && allow.interactiveScripts.has(path))
				return 'interactive-file'
			return null
		case 'videos':
			if (parts.length !== 2) return null
			if (extension === 'mp4') return 'video'
			if (extension === 'webp') return 'video-poster'
			return extension === 'vtt' ? 'subtitles' : null
		default:
			return null
	}
}

export interface FileResult {
	findings: Finding[]
	refs: string[]
	markers?: FragmentMarkers
	/** Parsed content of JSON kinds (manifest, guide), for the callers that go on with it. */
	json?: unknown
}

/** Decodes UTF-8 strictly; `null` when the bytes are not valid UTF-8 or contain NUL. */
function decodeText(bytes: Buffer): string | null {
	if (bytes.includes(0)) return null
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
	} catch {
		return null
	}
}

/** Checks of an SVG file that need the text: constructs that only an XML parser reads. */
function svgTextFindings(text: string, file: string): Finding[] {
	const found: Finding[] = []
	const bad = (what: string) => found.push(finding('svg-file-xml-construct', file, what))
	if (/<!ENTITY/i.test(text)) bad('<!ENTITY> declares entities that an XML parser expands')
	if (/<!DOCTYPE[^>]*\[/i.test(text)) bad('<!DOCTYPE> with an internal subset')
	if (/<!\[CDATA\[/i.test(text)) bad('CDATA sections are read differently by HTML and XML parsers')
	const withoutDeclaration = text.replace(/^﻿?\s*<\?xml\s[^>]*\?>/, '')
	if (/<\?/.test(withoutDeclaration)) bad('processing instruction (for example xml-stylesheet)')
	return found
}

function jsonOf(text: string, file: string, findings: Finding[]): unknown {
	try {
		return JSON.parse(text)
	} catch (error) {
		findings.push(finding('json-invalid', file, `not valid JSON: ${(error as Error).message}`))
		return undefined
	}
}

function magicProblem(
	kind: FileKind,
	extension: string,
	bytes: Buffer,
	file: string,
): Finding | null {
	if (kind === 'interactive-file' && extension === 'js') {
		// JavaScript has no magic bytes; it must at least be text
		const checker = textPruefer()
		return checker.update(bytes) && checker.ende()
			? null
			: finding('file-encoding', file, 'not valid UTF-8 text without NUL bytes')
	}
	if (kind === 'interactive-file') {
		const head = bytes.subarray(0, 4)
		const ok =
			extension === 'wasm'
				? head.equals(Buffer.from([0x00, 0x61, 0x73, 0x6d]))
				: ['IWAD', 'PWAD'].includes(head.toString('latin1'))
		return ok
			? null
			: finding('file-content-mismatch', file, `the first bytes do not match .${extension}`)
	}
	const art: DateiArt | undefined = artFuerEndung(extension)
	if (!art) return finding('file-type-not-allowed', file, `.${extension} is not a known type`)
	return kopfPasst(art, bytes.subarray(0, KOPF_BYTES))
		? null
		: finding('file-content-mismatch', file, `the first bytes do not match .${extension}`)
}

/** Checks one file of a pack by its kind. Path rules are not applied here, see `checkPackFiles`. */
export function checkPackFile(
	file: PackFile,
	course: string | null,
	allow: PackAllowances = NO_ALLOWANCES,
): FileResult {
	const { path } = file
	const findings: Finding[] = []
	const kind = classifyPackFile(path, allow)
	if (kind === null) {
		return {
			findings: [
				finding(
					'file-not-allowed',
					path,
					'no file of this name or type belongs in a pack here (images: png, jpg, gif, webp, svg)',
				),
			],
			refs: [],
		}
	}
	if (file.size > SIZE_LIMITS[kind]) {
		return {
			findings: [
				finding('file-too-large', path, `${file.size} bytes, at most ${SIZE_LIMITS[kind]}`),
			],
			refs: [],
		}
	}
	const bytes = file.read()
	const extension = extensionOf(path)
	let refs: string[] = []
	let markers: FragmentMarkers | undefined
	let json: unknown

	switch (kind) {
		case 'manifest':
		case 'report':
		case 'guide': {
			const text = decodeText(bytes)
			if (text === null) findings.push(finding('file-encoding', path, 'not valid UTF-8'))
			else json = jsonOf(text, path, findings)
			break
		}
		case 'slide': {
			const text = decodeText(bytes)
			if (text === null) {
				findings.push(finding('file-encoding', path, 'not valid UTF-8'))
				break
			}
			const result = checkFragment(text, { file: path, course })
			findings.push(...result.findings)
			refs = result.refs
			markers = result.markers
			break
		}
		case 'svg': {
			const text = decodeText(bytes)
			if (text === null) {
				findings.push(finding('file-encoding', path, 'not valid UTF-8'))
				break
			}
			findings.push(...svgTextFindings(text, path))
			const result = checkFragment(text, { file: path, course, mode: 'svg-file' })
			findings.push(...result.findings)
			refs = result.refs
			break
		}
		case 'document': {
			if (extension === 'xlsx' || extension === 'pdf') {
				const problem = magicProblem(kind, extension, bytes, path)
				if (problem) findings.push(problem)
			} else {
				const checker = textPruefer()
				if (!checker.update(bytes) || !checker.ende()) {
					findings.push(finding('file-encoding', path, 'not valid UTF-8 text without NUL bytes'))
				}
			}
			break
		}
		case 'quiz': {
			const text = decodeText(bytes)
			if (text === null) {
				findings.push(finding('file-encoding', path, 'not valid UTF-8'))
				break
			}
			const parsed = jsonOf(text, path, findings)
			if (parsed !== undefined) {
				try {
					pruefeQuizDatei(parsed, path)
				} catch (error) {
					findings.push(finding('quiz-invalid', path, (error as Error).message))
				}
			}
			break
		}
		case 'interactive-page': {
			const text = decodeText(bytes)
			if (text === null) findings.push(finding('file-encoding', path, 'not valid UTF-8'))
			else findings.push(...checkInteractivePage(text, path))
			break
		}
		case 'subtitles': {
			const text = decodeText(bytes)
			if (text === null || !text.replace(/^﻿/, '').startsWith('WEBVTT')) {
				findings.push(finding('file-content-mismatch', path, 'WebVTT files start with WEBVTT'))
			}
			break
		}
		default: {
			const problem = magicProblem(kind, extension, bytes, path)
			if (problem) findings.push(problem)
		}
	}
	return { findings, refs, markers, json }
}

export interface PackFilesResult {
	findings: Finding[]
	/** Markers per slide path. */
	markers: Map<string, FragmentMarkers>
	/** Pack files that each file refers to. */
	refs: Map<string, string[]>
	/** Parsed JSON of manifest, report and guide, by path. */
	json: Map<string, unknown>
}

/**
 * Path rules, collisions and the content check of every file. `allowancesOf` gets the parsed `manifest.json` (checked
 * first) and says what it allows for the other files; without it, or without a readable manifest, nothing beyond the
 * fixed layout is allowed.
 */
export function checkPackFiles(
	files: PackFile[],
	course: string | null,
	allowancesOf?: (manifestJson: unknown) => PackAllowances,
): PackFilesResult {
	const findings: Finding[] = []
	const markers = new Map<string, FragmentMarkers>()
	const refs = new Map<string, string[]>()
	const json = new Map<string, unknown>()
	let allow = NO_ALLOWANCES
	const manifestFirst = [...files].sort(
		(a, b) => Number(b.path === 'manifest.json') - Number(a.path === 'manifest.json'),
	)
	for (const file of manifestFirst) {
		const problem = checkPackPath(file.path)
		if (problem) {
			findings.push(finding(problem.rule, file.path, problem.detail))
			continue
		}
		const result = checkPackFile(file, course, allow)
		if (file.path === 'manifest.json' && result.json !== undefined && allowancesOf)
			allow = allowancesOf(result.json)
		findings.push(...result.findings)
		if (result.markers) markers.set(file.path, result.markers)
		if (result.refs.length) refs.set(file.path, result.refs)
		if (result.json !== undefined) json.set(file.path, result.json)
	}
	for (const collision of checkPathCollisions(files.map((f) => f.path))) {
		findings.push(finding(collision.rule, collision.path, collision.detail))
	}
	return { findings, markers, refs, json }
}

// --- Trainer guide ------------------------------------------------------------------------------------------------

const guideEntry = z.strictObject({
	frameId: z.string().max(200),
	folie: z.string().max(200),
	gruppe: z.string().max(100),
	/** Display name of the group from the manifest's `gruppenNamen` (shown as text) */
	gruppenName: z.string().max(200).optional(),
	nr: z.string().max(40),
	titel: z.string().max(300),
	format: z.string().max(300),
	angaben: z
		.array(
			z.strictObject({
				label: z.string().max(200),
				wert: z.string().max(200).optional(),
				zusatz: z.string().max(300).optional(),
				vorschlag: z.boolean(),
			}),
		)
		.max(50),
	html: z.string().max(100_000),
})

export function createGuideSchema(course: string) {
	return z.strictObject({
		version: z.literal(2),
		modul: z.literal(course),
		quelle: z.strictObject({
			repo: z.string().max(300),
			commit: z.string().max(100),
			handbuch: z.string().max(300),
			importiertAm: z.string().max(50),
			dateien: z.record(z.string().max(200), z.string().max(200)),
		}),
		folien: z.array(guideEntry).max(1000),
	})
}

/** The trainer guide: shape, and every HTML part against the guide allowlist. */
export function checkGuide(
	json: unknown,
	course: string,
	file: string,
	frameIds: ReadonlySet<string> | null,
): Finding[] {
	const result = createGuideSchema(course).safeParse(json)
	if (!result.success) {
		return result.error.issues.map((issue) =>
			finding('guide-schema', file, `${issue.path.join('.') || '(root)'}: ${issue.message}`),
		)
	}
	const findings: Finding[] = []
	const seen = new Set<string>()
	for (const entry of result.data.folien) {
		for (const violation of allowlistVerstoesse(entry.html)) {
			findings.push(finding('guide-html-not-allowed', file, `${entry.frameId}: ${violation}`))
		}
		if (seen.has(entry.frameId))
			findings.push(finding('guide-duplicate-frame', file, `${entry.frameId} appears twice`))
		seen.add(entry.frameId)
		if (frameIds && !frameIds.has(entry.frameId)) {
			findings.push(
				finding('guide-unknown-frame', file, `${entry.frameId} is not a frame of the manifest`),
			)
		}
	}
	return findings
}
