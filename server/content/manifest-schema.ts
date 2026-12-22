/**
 * Schema of `manifest.json` (design C.5 "Structure") and the cross-checks between the manifest, the files of the pack
 * and the markers in the slide fragments.
 *
 * The shape duplicates `BoardContentManifest` in src/board/content/types.ts, because the sync image holds only
 * server/. A type test (src/board/content/manifest-schema.types.test.ts) keeps the two in agreement.
 *
 * Additions to the type, all optional so that every manifest the import writes today is valid: `gruppen` (labels and
 * order of groups; when present, every frame's group must be one of them). Unknown keys are rejected (strict objects).
 *
 * A module's own look (`gruppenNamen`, `schriften`) and a public trainer guide (`leitfaden`) come from board.json of the
 * source. The board writes the fonts into an @font-face rule of the page; `familie` and `url` are quoted there, the
 * other values are not, so the schema allows only plain weights, styles and unicode ranges, and font files only under
 * /fonts-ofl/ of the board itself.
 */
import { z } from 'zod'
import { LINK_URL, MAIL_URL } from './allowlist.js'
import { checkPackPath } from './paths.js'
import { packPathOfUrl } from './url-check.js'
import { finding, type Finding } from './types.js'
import { isVideoPlayerUrl } from './video-embed.js'

export const MAX_SLIDES = 1000
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024

const COURSE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const FRAME_ID = /^frame:[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/
const HEX_COLOR = /^#[0-9a-f]{6}$/
const GROUP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
/** A free font of the board (public/fonts-ofl/), e.g. /fonts-ofl/atkinson-hyperlegible-next/…-latin-400-normal.woff2 */
const FONT_URL = /^\/fonts-ofl\/[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9.-]{0,127}\.(?:woff2|woff)$/
const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 -]{0,99}$/
/** One weight (400) or a range (200 800), as in @font-face */
const FONT_WEIGHT = /^[1-9]00(?: [1-9]00)?$/
/** Comma-separated unicode ranges, e.g. U+0000-00FF, U+0131 */
const UNICODE_RANGE =
	/^U\+[0-9A-F?]{1,6}(?:-[0-9A-F]{1,6})?(?:, U\+[0-9A-F?]{1,6}(?:-[0-9A-F]{1,6})?)*$/
const MAX_COORDINATE = 10_000_000

const text = (max: number) => z.string().max(max)
const coordinate = z.number().min(-MAX_COORDINATE).max(MAX_COORDINATE)
const size = z.number().positive().max(1_000_000)
const count = z.number().int().min(0).max(1_000_000_000)
const positiveInt = z.number().int().positive().max(100_000)

/** `prefix + path` as the import writes it; the path itself is checked with the pack path rules. */
function packUrl(prefix: string) {
	return z
		.string()
		.max(300)
		.superRefine((value, context) => {
			const result = packPathOfUrl(value, prefix)
			if ('problem' in result) {
				context.addIssue({
					code: 'custom',
					message: `${result.problem.rule}: ${result.problem.detail}`,
					params: { rule: result.problem.rule },
				})
			}
		})
}

/** A link to the outside: absolute http, https or mailto. */
const linkUrl = z
	.string()
	.max(2000)
	.refine((value) => LINK_URL.test(value) || MAIL_URL.test(value), {
		message: 'url-scheme-forbidden: only absolute http, https and mailto links are allowed',
		params: { rule: 'url-scheme-forbidden' },
	})

/** A relative path inside a pack, for example the slide folder `tag01/05-checkin`. */
const packRelativePath = z
	.string()
	.max(200)
	.superRefine((value, context) => {
		const problem = checkPackPath(value)
		if (problem)
			context.addIssue({
				code: 'custom',
				message: `${problem.rule}: ${problem.detail}`,
				params: { rule: problem.rule },
			})
	})

const box = z.strictObject({ x: coordinate, y: coordinate, w: size, h: size })
/** Native elements of the Miro extract may have no extent (a line, an empty text). */
const elementBox = z.strictObject({
	x: coordinate,
	y: coordinate,
	w: z.number().min(0).max(1_000_000),
	h: z.number().min(0).max(1_000_000),
})

export function createManifestSchema(course: string) {
	const prefix = `/board-content/${course}/`
	const url = packUrl(prefix)

	const slide = z.strictObject({
		html: url,
		thumb: url,
		thumbSmall: url.optional(),
		width: positiveInt,
		height: positiveInt,
	})
	const link = z.strictObject({
		url: linkUrl,
		label: text(300),
		lage: z.enum(['auf', 'unter', 'fuss']),
		box: box.optional(),
		herkunft: z.enum(['quelle', 'miro']),
		feld: text(100).optional(),
	})
	const doc = z.strictObject({
		titel: text(300),
		url,
		herkunft: z.enum(['quelle', 'miro']),
		art: z.enum(['text', 'datei']).optional(),
		dateiname: text(200).optional(),
		bytes: count.optional(),
		format: z.enum(['text', 'markdown']).optional(),
		anker: positiveInt.optional(),
	})
	const interactiveFile = z.strictObject({ name: text(200), url, bytes: count.optional() })
	const interactive = z.strictObject({
		nr: positiveInt,
		titel: text(300),
		url,
		dateien: z.array(interactiveFile).max(50).optional(),
		escImSpiel: z.literal(true).optional(),
	})
	const quiz = z.strictObject({
		nr: positiveInt,
		titel: text(300),
		url,
		hash: z.string().regex(/^[0-9a-f]{12}$/),
		anzahl: z.number().int().min(1).max(20),
		box,
		akzent: z.string().regex(HEX_COLOR).optional(),
		akzentDunkel: z.string().regex(HEX_COLOR).optional(),
	})
	const video = z.strictObject({
		baustein: text(200),
		titel: text(300),
		laenge: z.number().min(0).max(100_000),
		video: url,
		poster: url,
		untertitel: url,
		breite: positiveInt,
		hoehe: positiveInt,
		folien: z.array(packRelativePath).max(MAX_SLIDES),
	})
	const slideVideo = z
		.strictObject({
			nr: positiveInt,
			title: text(300),
			url: url.optional(),
			embed: z
				.string()
				.refine(isVideoPlayerUrl, 'not an address of a known video player')
				.optional(),
			subtitles: url.optional(),
			box,
		})
		.refine((v) => (v.url === undefined) !== (v.embed === undefined), 'needs either url or embed')
	const element = z.strictObject({
		art: z.enum(['text', 'form', 'bild']),
		box: elementBox,
		src: url.optional(),
		text: text(20_000).optional(),
		form: text(100).optional(),
		stil: z.record(z.string().max(100), z.string().max(500)).optional(),
		links: z
			.array(z.strictObject({ url: linkUrl, label: text(300) }))
			.max(100)
			.optional(),
	})
	const frame = z.strictObject({
		id: z.string().regex(FRAME_ID),
		miroFrameId: text(200),
		folie: packRelativePath,
		slug: z.string().regex(SLUG),
		gruppe: text(100),
		titel: text(300),
		x: coordinate,
		y: coordinate,
		w: size,
		h: size,
		slide,
		links: z.array(link).max(200),
		kopiertexte: z.array(doc).max(200),
		elemente: z.array(element).max(2000),
		interaktiv: z.array(interactive).max(50).optional(),
		quiz: z.array(quiz).max(50).optional(),
		videos: z.array(video).max(50).optional(),
		slideVideos: z.array(slideVideo).max(50).optional(),
		lokal: z.literal(true).optional(),
	})
	const frameId = z.string().regex(FRAME_ID)
	const side = z.enum(['oben', 'unten', 'links', 'rechts'])
	const end = z.strictObject({ frameId, seite: side })
	const track = z.strictObject({
		frames: z.array(frameId).max(MAX_SLIDES),
		weg: text(200).optional(),
		farbe: text(50).optional(),
		schrift: text(50).optional(),
	})
	return z.strictObject({
		version: z.literal(1),
		modul: z.literal(course),
		quelle: z
			.strictObject({
				repo: text(300),
				commit: text(100),
				boardAbgeglichenAm: text(50).optional(),
				importiertAm: text(50),
			})
			.optional(),
		page: z.strictObject({ id: z.string().regex(/^page:[a-z0-9-]{1,40}$/), name: text(300) }),
		course: z
			.strictObject({
				order: z.number().finite(),
				guide: z.enum(['none', 'staff', 'public']),
				rootFolder: z.literal(true).optional(),
				default: z.literal(true).optional(),
			})
			.optional(),
		frames: z.array(frame).max(MAX_SLIDES),
		verbinder: z
			.array(
				z.strictObject({
					von: end,
					nach: end,
					label: text(300).optional(),
					stil: z.record(z.string().max(100), z.string().max(500)).optional(),
				}),
			)
			.max(2000)
			.optional(),
		wege: z
			.array(
				z.strictObject({
					vor: frameId.optional(),
					nach: frameId.optional(),
					oben: track,
					unten: track,
				}),
			)
			.max(200)
			.optional(),
		gruppen: z
			.array(
				z.strictObject({
					id: z.string().regex(GROUP_ID),
					name: text(200),
				}),
			)
			.max(200)
			.optional(),
		gruppenNamen: z.record(z.string().regex(GROUP_ID), text(200)).optional(),
		schriften: z
			.array(
				z.strictObject({
					familie: z.string().regex(FONT_FAMILY),
					url: z.string().regex(FONT_URL),
					gewicht: z.string().regex(FONT_WEIGHT),
					stil: z
						.string()
						.regex(/^(?:normal|italic)$/)
						.optional(),
					bereich: z.string().max(2000).regex(UNICODE_RANGE).optional(),
				}),
			)
			.max(50)
			.optional(),
		leitfaden: z.strictObject({ oeffentlich: z.literal(true), url }).optional(),
	})
}

export type PackManifest = z.infer<ReturnType<typeof createManifestSchema>>
export type PackFrame = PackManifest['frames'][number]

export function courseIdProblem(course: string): string | null {
	return COURSE_ID.test(course)
		? null
		: `course id ${JSON.stringify(course)} must match ${COURSE_ID}`
}

/** Findings for a manifest that does not match the schema, one per issue, with the path of the field. */
export function parseManifest(
	json: unknown,
	course: string,
	file = 'manifest.json',
): { manifest: PackManifest | null; findings: Finding[] } {
	const bad = courseIdProblem(course)
	if (bad) return { manifest: null, findings: [finding('manifest-course-id', file, bad)] }
	const result = createManifestSchema(course).safeParse(json)
	if (result.success) return { manifest: result.data, findings: [] }
	const findings = result.error.issues.map((issue) => {
		const where = issue.path.join('.') || '(root)'
		const custom = (issue as { params?: { rule?: string } }).params?.rule
		const rule = custom ?? 'manifest-schema'
		return finding(rule, file, `${where}: ${issue.message}`)
	})
	return { manifest: null, findings }
}

export interface ManifestCrossInput {
	manifest: PackManifest
	course: string
	/** Paths of all files in the pack, relative to it. */
	files: ReadonlySet<string>
	/** Markers per fragment, keyed by the slide file path (`slides/<slug>.html`); only fragments that were read. */
	markers: ReadonlyMap<
		string,
		{ kopiertext: number[]; interaktiv: number[]; quiz: number[]; video: number[] }
	>
	file?: string
}

/** Compares two lists of numbers as multisets. */
function sameNumbers(a: number[], b: number[]): boolean {
	const x = [...a].sort((p, q) => p - q)
	const y = [...b].sort((p, q) => p - q)
	return x.length === y.length && x.every((value, i) => value === y[i])
}

/** Cross-checks: unique ids, aspect ratios, groups, references to files, references between frames, markers. */
export function checkManifestCross(input: ManifestCrossInput): Finding[] {
	const { manifest, course, files, markers } = input
	const file = input.file ?? 'manifest.json'
	const prefix = `/board-content/${course}/`
	const findings: Finding[] = []
	const report = (rule: string, detail: string) => findings.push(finding(rule, file, detail))

	const ids = new Set<string>()
	const slugs = new Set<string>()
	const folders = new Set<string>()
	const groups = manifest.gruppen ? new Set(manifest.gruppen.map((g) => g.id)) : null
	if (manifest.gruppen) {
		const seen = new Set<string>()
		for (const group of manifest.gruppen) {
			if (seen.has(group.id))
				report('manifest-duplicate-group', `group ${group.id} is listed twice`)
			seen.add(group.id)
		}
	}

	const frameGroups = new Set<string>()
	const missing = (frame: PackFrame, what: string, url: string) => {
		const result = packPathOfUrl(url, prefix)
		if ('path' in result && !files.has(result.path)) {
			report('reference-missing', `frame ${frame.id}: ${what} ${result.path} is not in the pack`)
		}
	}

	for (const frame of manifest.frames) {
		if (ids.has(frame.id)) report('manifest-duplicate-id', `frame id ${frame.id} is used twice`)
		ids.add(frame.id)
		if (slugs.has(frame.slug)) report('manifest-duplicate-slug', `slug ${frame.slug} is used twice`)
		slugs.add(frame.slug)
		const folderKey = frame.folie.toLowerCase()
		if (folders.has(folderKey))
			report('manifest-duplicate-folder', `folder ${frame.folie} is used twice`)
		folders.add(folderKey)

		const slideRatio = frame.slide.width / frame.slide.height
		const frameRatio = frame.w / frame.h
		if (Math.abs(frameRatio - slideRatio) / slideRatio > 0.01) {
			report(
				'manifest-aspect-mismatch',
				`frame ${frame.id}: frame ${frame.w}×${frame.h} and slide ${frame.slide.width}×${frame.slide.height} differ by more than 1 %`,
			)
		}
		if (groups && !groups.has(frame.gruppe)) {
			report('manifest-unknown-group', `frame ${frame.id}: group ${frame.gruppe} is not in gruppen`)
		}
		frameGroups.add(frame.gruppe)

		missing(frame, 'slide', frame.slide.html)
		missing(frame, 'thumbnail', frame.slide.thumb)
		if (frame.slide.thumbSmall) missing(frame, 'small thumbnail', frame.slide.thumbSmall)
		for (const doc of frame.kopiertexte) missing(frame, 'document', doc.url)
		for (const quiz of frame.quiz ?? []) missing(frame, 'quiz file', quiz.url)
		for (const area of frame.interaktiv ?? []) missing(frame, 'interactive page', area.url)
		for (const element of frame.elemente) if (element.src) missing(frame, 'image', element.src)
		for (const video of frame.videos ?? []) {
			missing(frame, 'video poster', video.poster)
			missing(frame, 'video subtitles', video.untertitel)
		}
		// like the other videos, a missing MP4 is no finding: it is not in Git, the area then says so
		for (const video of frame.slideVideos ?? []) {
			if (video.subtitles) missing(frame, 'video subtitles', video.subtitles)
		}

		const slidePath = packPathOfUrl(frame.slide.html, prefix)
		const found = 'path' in slidePath ? markers.get(slidePath.path) : undefined
		if (found) {
			const anchored = frame.kopiertexte.flatMap((doc) =>
				doc.anker === undefined ? [] : [doc.anker],
			)
			if (!sameNumbers(found.kopiertext, anchored)) {
				report(
					'marker-mismatch',
					`frame ${frame.id}: data-kopiertext markers ${JSON.stringify(found.kopiertext)} in the slide, ${JSON.stringify(anchored)} in the manifest`,
				)
			}
			const areas = (frame.interaktiv ?? []).map((a) => a.nr)
			if (!sameNumbers(found.interaktiv, areas)) {
				report(
					'marker-mismatch',
					`frame ${frame.id}: data-interaktiv markers ${JSON.stringify(found.interaktiv)} in the slide, ${JSON.stringify(areas)} in the manifest`,
				)
			}
			const quizzes = (frame.quiz ?? []).map((q) => q.nr)
			if (!sameNumbers(found.quiz, quizzes)) {
				report(
					'marker-mismatch',
					`frame ${frame.id}: data-quiz markers ${JSON.stringify(found.quiz)} in the slide, ${JSON.stringify(quizzes)} in the manifest`,
				)
			}
			const videos = (frame.slideVideos ?? []).map((v) => v.nr)
			if (!sameNumbers(found.video, videos)) {
				report(
					'marker-mismatch',
					`frame ${frame.id}: data-video markers ${JSON.stringify(found.video)} in the slide, ${JSON.stringify(videos)} in the manifest`,
				)
			}
		}
		const numbers = (list: { nr: number }[] | undefined, what: string) => {
			const seen = new Set<number>()
			for (const item of list ?? []) {
				if (seen.has(item.nr))
					report(
						'manifest-duplicate-number',
						`frame ${frame.id}: ${what} number ${item.nr} is used twice`,
					)
				seen.add(item.nr)
			}
		}
		numbers(frame.interaktiv, 'interactive area')
		numbers(frame.quiz, 'quiz')
		numbers(frame.slideVideos, 'video')
	}

	const known = (id: string, where: string) => {
		if (!ids.has(id))
			report('manifest-unknown-frame', `${where} refers to ${id}, which is not a frame`)
	}
	for (const [i, connector] of (manifest.verbinder ?? []).entries()) {
		known(connector.von.frameId, `verbinder ${i}`)
		known(connector.nach.frameId, `verbinder ${i}`)
	}
	for (const [i, path] of (manifest.wege ?? []).entries()) {
		if (path.vor) known(path.vor, `wege ${i}`)
		if (path.nach) known(path.nach, `wege ${i}`)
		for (const id of [...path.oben.frames, ...path.unten.frames]) known(id, `wege ${i}`)
		if (path.oben.frames.length !== path.unten.frames.length) {
			report('manifest-lanes-differ', `wege ${i}: the two lanes have different lengths`)
		}
	}
	for (const group of Object.keys(manifest.gruppenNamen ?? {})) {
		if (!frameGroups.has(group))
			report('manifest-unknown-group', `gruppenNamen names group ${group}, which no frame uses`)
	}
	if (manifest.leitfaden) {
		const result = packPathOfUrl(manifest.leitfaden.url, prefix)
		if ('path' in result && result.path !== 'leitfaden-oeffentlich.json')
			report(
				'manifest-public-guide-path',
				`the public trainer guide must be ${prefix}leitfaden-oeffentlich.json, not ${result.path}`,
			)
		else if ('path' in result && !files.has(result.path))
			report('reference-missing', `public trainer guide ${result.path} is not in the pack`)
	}
	return findings
}
