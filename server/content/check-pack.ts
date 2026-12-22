/**
 * Runs every check over one built course: the folder in the layout of `public/board-content/<course>/` and, optionally,
 * its trainer guide (which the import writes to `server/board-content/<course>/leitfaden.json`, outside the folder).
 * Returns all findings; an empty list means the pack may be published.
 */
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
	checkGuide,
	checkPackFiles,
	checkPackFile,
	NO_ALLOWANCES,
	PUBLIC_GUIDE_FILE,
	type PackAllowances,
	type PackFile,
} from './files-check.js'
import {
	checkManifestCross,
	courseIdProblem,
	parseManifest,
	type PackManifest,
} from './manifest-schema.js'
import { packPathOfUrl } from './url-check.js'
import { finding, type Finding } from './types.js'

export interface CheckPackInput {
	course: string
	files: PackFile[]
	/** Trainer guide kept outside the pack (`leitfaden.json` inside the pack is checked as well). */
	guide?: { file: string; read(): Buffer }
}

export interface CheckPackResult {
	findings: Finding[]
	/**
	 * Pack paths that the manifest names in its address fields and that slides and SVG files refer to, sorted. Free text
	 * (titles, labels, slide text) is never read for addresses.
	 */
	references: string[]
}

/** Pack paths of the address fields of a valid manifest. */
export function manifestReferences(manifest: PackManifest, course: string): string[] {
	const prefix = `/board-content/${course}/`
	const found = new Set<string>()
	const add = (url: string | undefined) => {
		if (url === undefined) return
		const result = packPathOfUrl(url, prefix)
		if ('path' in result) found.add(result.path)
	}
	for (const frame of manifest.frames) {
		add(frame.slide.html)
		add(frame.slide.thumb)
		add(frame.slide.thumbSmall)
		for (const doc of frame.kopiertexte) add(doc.url)
		for (const area of frame.interaktiv ?? []) {
			add(area.url)
			for (const file of area.dateien ?? []) add(file.url)
		}
		for (const area of frame.quiz ?? []) add(area.url)
		for (const video of frame.videos ?? []) {
			add(video.video)
			add(video.poster)
			add(video.untertitel)
		}
		for (const video of frame.slideVideos ?? []) {
			add(video.url)
			add(video.subtitles)
		}
		for (const element of frame.elemente) add(element.src)
	}
	if (manifest.leitfaden) add(manifest.leitfaden.url)
	return [...found]
}

/** Lists a folder recursively. Anything that is not a regular file (a link, a device) is reported by the caller. */
export function readPackFolder(folder: string): { files: PackFile[]; findings: Finding[] } {
	const files: PackFile[] = []
	const findings: Finding[] = []
	const walk = (relative: string) => {
		for (const name of readdirSync(join(folder, relative)).sort()) {
			const path = relative === '' ? name : `${relative}/${name}`
			const full = join(folder, path)
			const stat = lstatSync(full)
			if (stat.isDirectory()) walk(path)
			else if (stat.isFile()) files.push({ path, size: stat.size, read: () => readFileSync(full) })
			else
				findings.push(
					finding('file-not-regular', path, 'links and special files are not allowed in a pack'),
				)
		}
	}
	walk('')
	return { files, findings }
}

/** What a valid manifest allows beyond the fixed layout (see `PackAllowances`). */
function allowancesOf(manifest: PackManifest | null, course: string): PackAllowances {
	if (!manifest) return NO_ALLOWANCES
	const prefix = `/board-content/${course}/`
	const pathOf = (url: string) => {
		const result = packPathOfUrl(url, prefix)
		return 'path' in result ? result.path : null
	}
	const interactiveScripts = new Set<string>()
	for (const frame of manifest.frames) {
		for (const area of frame.interaktiv ?? []) {
			const page = pathOf(area.url)
			if (!page || !/^interaktiv\/[^/]+\.html$/.test(page)) continue
			const folder = `${page.slice(0, -'.html'.length)}/`
			for (const file of area.dateien ?? []) {
				const path = pathOf(file.url)
				if (
					path &&
					path.startsWith(folder) &&
					!path.slice(folder.length).includes('/') &&
					path.endsWith('.js')
				)
					interactiveScripts.add(path)
			}
		}
	}
	const publicGuide = manifest.leitfaden
		? pathOf(manifest.leitfaden.url) === PUBLIC_GUIDE_FILE
		: false
	return { interactiveScripts, publicGuide }
}

export function checkPack(input: CheckPackInput): CheckPackResult {
	const { course, files } = input
	const bad = courseIdProblem(course)
	if (bad)
		return { findings: [finding('manifest-course-id', 'manifest.json', bad)], references: [] }

	// The manifest is checked first; what it allows (an engine script, the public guide) only counts if it is valid.
	let parsed: ReturnType<typeof parseManifest> | null = null
	const checked = checkPackFiles(files, course, (raw) => {
		parsed = parseManifest(raw, course)
		return allowancesOf(parsed.manifest, course)
	})
	const findings = [...checked.findings]
	const paths = new Set(files.map((f) => f.path))

	const references = new Set<string>()
	for (const refs of checked.refs.values()) for (const ref of refs) references.add(ref)
	let frameIds: Set<string> | null = null
	if (!paths.has('manifest.json')) {
		findings.push(finding('manifest-missing', 'manifest.json', 'a pack needs a manifest.json'))
	} else if (parsed) {
		const { manifest, findings: manifestFindings } = parsed as ReturnType<typeof parseManifest>
		findings.push(...manifestFindings)
		if (manifest) {
			frameIds = new Set(manifest.frames.map((f) => f.id))
			for (const ref of manifestReferences(manifest, course)) references.add(ref)
			findings.push(
				...checkManifestCross({ manifest, course, files: paths, markers: checked.markers }),
			)
		}
	}

	// Every pack file that a slide or an SVG refers to must exist.
	for (const [from, refs] of checked.refs) {
		for (const ref of refs) {
			if (!paths.has(ref))
				findings.push(finding('reference-missing', from, `${ref} is not in the pack`))
		}
	}

	const guideInPack = checked.json.get('leitfaden.json')
	if (guideInPack !== undefined)
		findings.push(...checkGuide(guideInPack, course, 'leitfaden.json', frameIds))
	// The public guide is shown to every role of the course: the same check as the staff guide
	const publicGuide = checked.json.get(PUBLIC_GUIDE_FILE)
	if (publicGuide !== undefined)
		findings.push(...checkGuide(publicGuide, course, PUBLIC_GUIDE_FILE, frameIds))
	if (input.guide) {
		const result = checkPackFile(
			{ path: 'leitfaden.json', size: input.guide.read().length, read: input.guide.read },
			course,
		)
		const relabelled = result.findings.map((f) => ({ ...f, file: input.guide!.file }))
		findings.push(...relabelled)
		if (result.json !== undefined)
			findings.push(...checkGuide(result.json, course, input.guide.file, frameIds))
	}
	return { findings, references: [...references].sort() }
}

/** Convenience for the import, the CLI and the tests: a pack folder on disk and its guide file, if there is one. */
export function checkPackFolder(
	course: string,
	folder: string,
	guideFile: string | null,
): Finding[] {
	const { files, findings } = readPackFolder(folder)
	const guide =
		guideFile === null ? undefined : { file: guideFile, read: () => readFileSync(guideFile) }
	return [...findings, ...checkPack({ course, files, guide }).findings]
}
