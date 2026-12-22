/**
 * Videos on a slide. In `folie.html` an element with `data-video` marks the area in which the video plays:
 *
 *   <div data-video="intro.mp4" data-video-title="Welcome"></div>
 *   <div data-video="https://youtu.be/dQw4w9WgXcQ" data-video-title="Welcome"></div>
 *
 * The value is an MP4 file in the slide's folder (50 MB at most) or a link to YouTube or Google Drive. Optional:
 * `data-video-subtitles="intro.vtt"`. The import numbers the areas (`data-video="<n>"`), copies the files to `videos/`,
 * draws a picture with a play sign into an empty area (for a file a still from the middle of the film, `videoStills`) and names the video in the manifest (`ContentFrame.slideVideos`),
 * with the position measured in the rendered slide. The board (SlideVideo.tsx) puts the player there.
 */
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	openSync,
	readSync,
	closeSync,
	statSync,
} from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { Browser } from 'playwright'
import { isVideoPlayerUrl } from '../../server/content/video-embed'
import type { ContentSlideVideo } from '../../src/board/content/types'
import { toEmbed } from '../../src/board/react/media/embeds'
import type { DrawnArea } from './drawn-areas'
import { einZeile, skaliere } from './marken'

export const VIDEO_ATTRIBUTE = 'data-video'
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024
/** Smallest area in CSS pixels of the slide: below this the controls of the player do not fit. */
const MIN_WIDTH = 320
const MIN_HEIGHT = 180

export interface SlideVideoSource {
	nr: number
	title: string
	/** Absolute path of the MP4, or … */
	file?: string
	/** … the address of the player. */
	embed?: string
	/** Name of the service behind `embed`, shown on the picture. */
	service?: string
	subtitles?: string
}

function fileNextToSlide(value: string, slide: string, what: string): string {
	const folder = dirname(slide)
	const file = resolve(folder, value)
	const rel = relative(folder, file)
	if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
		throw new Error(`${what}: the file must lie in the folder of the slide`)
	}
	if (!existsSync(file) || !statSync(file).isFile()) {
		throw new Error(`${what}: ${file} does not exist`)
	}
	return file
}

/** An MP4 starts with a box `ftyp`; a renamed MOV has one too, but with the brand `qt  `, which not every browser plays. */
function checkMp4(file: string, what: string) {
	const convert =
		'Convert it: ffmpeg -i <file> -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart video.mp4'
	if (extname(file).toLowerCase() !== '.mp4') {
		throw new Error(`${what}: only MP4 plays in every browser. ${convert}`)
	}
	const head = Buffer.alloc(12)
	const fd = openSync(file, 'r')
	try {
		readSync(fd, head, 0, 12, 0)
	} finally {
		closeSync(fd)
	}
	if (head.toString('latin1', 4, 8) !== 'ftyp' || head.toString('latin1', 8, 12) === 'qt  ') {
		throw new Error(`${what}: this is not an MP4 file. ${convert}`)
	}
	const { size } = statSync(file)
	if (size > VIDEO_MAX_BYTES) {
		throw new Error(
			`${what}: ${Math.ceil(size / 1024 / 1024)} MB, 50 MB at most. Make it smaller (ffmpeg … -crf 28 -vf scale=1280:-2) or upload it to YouTube and use the link`,
		)
	}
}

/** Numbers the video areas of a slide and resolves their files and links. */
export function readSlideVideos(doc: Document, slide: string): SlideVideoSource[] {
	return Array.from(doc.querySelectorAll(`[${VIDEO_ATTRIBUTE}]`)).map((element, i) => {
		const value = (element.getAttribute(VIDEO_ATTRIBUTE) ?? '').trim()
		const what = `${VIDEO_ATTRIBUTE}="${value}" in ${slide}`
		if (!value) throw new Error(`${VIDEO_ATTRIBUTE} without a file or link in ${slide}`)
		for (const other of ['data-video', 'data-quiz', 'data-interaktiv', 'data-miro', 'a[href]']) {
			const selector = other.startsWith('a') ? other : `[${other}]`
			if (
				element.querySelector(selector) ||
				element.parentElement?.closest(`[${VIDEO_ATTRIBUTE}]`)
			) {
				throw new Error(`${what}: ${other} inside a video area, the player would cover it`)
			}
		}
		const nr = i + 1
		const title = einZeile(element.getAttribute('data-video-title')) ?? 'Video'
		element.setAttribute(VIDEO_ATTRIBUTE, String(nr))
		element.removeAttribute('data-video-title')
		const subtitles = element.getAttribute('data-video-subtitles')?.trim()
		element.removeAttribute('data-video-subtitles')

		if (/^https?:/i.test(value)) {
			const embed = toEmbed(value)
			const url = embed?.url.replace('www.youtube.com', 'www.youtube-nocookie.com')
			if (!embed || !url || !isVideoPlayerUrl(url)) {
				throw new Error(
					`${what}: only links to a YouTube video or a Google Drive file can be shown`,
				)
			}
			if (subtitles) throw new Error(`${what}: subtitles belong to a video file, not to a link`)
			return { nr, title, embed: url, service: embed.label }
		}
		const file = fileNextToSlide(value, slide, what)
		checkMp4(file, what)
		if (!subtitles) return { nr, title, file }
		if (extname(subtitles).toLowerCase() !== '.vtt') {
			throw new Error(`${what}: subtitles must be a .vtt file`)
		}
		return { nr, title, file, subtitles: fileNextToSlide(subtitles, slide, what) }
	})
}

const escape = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Widths of a still in pixels, the first one that fits: it lies in the slide's HTML, which has a limit (512 KB). */
const STILL_WIDTHS = [1280, 960, 640]
const STILL_MAX_CHARACTERS = 200_000

/** The MP4 files that the slides name in `data-video`, without checking them. */
export function videoFiles(slides: readonly { file: string; html: string }[]): string[] {
	const files = slides.flatMap(({ file, html }) =>
		[...html.matchAll(/data-video="([^":]+\.mp4)"/gi)].map(([, name]) =>
			resolve(dirname(file), name),
		),
	)
	return [...new Set(files)].filter((file) => existsSync(file))
}

/**
 * One picture per film as a data URL, from its first quarter (the very first picture is often black). A browser that
 * cannot play the film gives none, then the area stays dark.
 */
export async function videoStills(
	browser: Browser,
	files: readonly string[],
): Promise<Map<string, string>> {
	const stills = new Map<string, string>()
	const page = await browser.newPage()
	let film = ''
	await page.route('http://still.invalid/**', async (route) =>
		route.request().url().endsWith('.mp4')
			? route.fulfill({ contentType: 'video/mp4', body: await readFile(film) })
			: route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
	)
	// tsx names functions with a helper that the page does not have
	await page.addInitScript('globalThis.__name = (f) => f')
	await page.goto('http://still.invalid/')
	for (const file of files) {
		film = file
		const still = await page.evaluate(
			async ({ widths, max }) => {
				const video = document.createElement('video')
				const event = (name: string) =>
					new Promise<void>((done, fail) => {
						video.addEventListener(name, () => done(), { once: true })
						video.addEventListener('error', () => fail(new Error('not playable')), { once: true })
						setTimeout(() => fail(new Error('too slow')), 10_000)
					})
				try {
					video.muted = true
					const loaded = event('loadeddata')
					video.src = URL.createObjectURL(await (await fetch('/film.mp4')).blob())
					await loaded
					const there = event('seeked')
					video.currentTime = video.duration / 2
					await there
					const canvas = document.createElement('canvas')
					for (const width of widths) {
						canvas.width = Math.min(width, video.videoWidth)
						canvas.height = Math.round((canvas.width / video.videoWidth) * video.videoHeight)
						canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
						const picture = canvas.toDataURL('image/webp', 0.75)
						if (picture.length <= max) return picture
					}
					return null
				} catch {
					return null
				}
			},
			{ widths: STILL_WIDTHS, max: STILL_MAX_CHARACTERS },
		)
		if (still) stills.set(file, still)
	}
	await page.close()
	return stills
}

const PLAY_SIGN =
	'<svg viewBox="0 0 120 120" width="120" height="120" style="flex: none; position: relative"><circle cx="60" cy="60" r="58" fill="#fff"></circle><path d="M48 36v48l40-24z" fill="#1d1c1a"></path></svg>'

/**
 * The picture for areas that are empty in the source: the still of the film or a dark area, with a play sign and the
 * title. It is what the preview, the print view and everybody who has not pressed play sees. An area without a height
 * of its own gets 16:9.
 */
export function drawVideoAreas(
	doc: Document,
	videos: SlideVideoSource[],
	stills: ReadonlyMap<string, string> = new Map(),
): DrawnArea[] {
	return Array.from(doc.querySelectorAll(`[${VIDEO_ATTRIBUTE}]`)).flatMap((element, index) => {
		const video = videos[index]
		if (!video || element.children.length || element.textContent?.trim()) return []
		const label = [video.title, video.service].filter(Boolean).join(' · ')
		const still = video.file && stills.get(video.file)
		const picture = still
			? `<img alt="" src="${still}" style="position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: contain">`
			: ''
		// On a still the title stands in the corner, on a ground of its own
		const place = still
			? '; position: absolute; left: 24px; bottom: 24px; padding: 8px 20px; border-radius: 10px; background: #1d1c1a'
			: ''
		return [
			{
				selector: `[${VIDEO_ATTRIBUTE}]`,
				index,
				style:
					'position: relative; box-sizing: border-box; overflow: hidden; border-radius: 16px; background: #1d1c1a',
				html:
					'<div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; box-sizing: border-box; width: 100%; height: 100%; aspect-ratio: 16 / 9; margin: 0 auto; padding: 32px; color: #fff; text-align: center">' +
					picture +
					PLAY_SIGN +
					`<p style="margin: 0; font-size: 28px; font-weight: 600; line-height: 1.3; color: #fff${place}">${escape(label)}</p>` +
					'</div>',
			},
		]
	})
}

/** Path of the MP4 or the subtitles in the output folder. */
const outputFile = (slug: string, nr: number, extension: 'mp4' | 'vtt') =>
	`videos/${slug}-${nr}.${extension}`

/** Copies the files of one slide to `videos/`. */
export function writeSlideVideos(videos: SlideVideoSource[], slug: string, output: string) {
	for (const { nr, file, subtitles } of videos) {
		if (file || subtitles) mkdirSync(join(output, 'videos'), { recursive: true })
		if (file) copyFileSync(file, join(output, outputFile(slug, nr, 'mp4')))
		if (subtitles) copyFileSync(subtitles, join(output, outputFile(slug, nr, 'vtt')))
	}
}

/** Manifest entries; `boxes` as measured in the original, `scale` = frame width / slide width. */
export function slideVideoEntries(
	videos: SlideVideoSource[],
	boxes: number[][],
	{ slug, baseUrl, scale, slide }: { slug: string; baseUrl: string; scale: number; slide: string },
): ContentSlideVideo[] {
	if (boxes.length !== videos.length) {
		throw new Error(
			`${slide}: ${boxes.length} video area(s) in the browser, ${videos.length} in the file`,
		)
	}
	return videos.map(({ nr, title, file, embed, subtitles }, i) => {
		const [x, y, w, h] = boxes[i] as [number, number, number, number]
		if (w < MIN_WIDTH || h < MIN_HEIGHT) {
			throw new Error(
				`${slide}, video ${nr}: the area is ${Math.round(w)} × ${Math.round(h)} px, at least ${MIN_WIDTH} × ${MIN_HEIGHT} px are needed. Give the element a width`,
			)
		}
		return {
			nr,
			title,
			...(file ? { url: baseUrl + outputFile(slug, nr, 'mp4') } : {}),
			...(embed ? { embed } : {}),
			...(subtitles ? { subtitles: baseUrl + outputFile(slug, nr, 'vtt') } : {}),
			box: skaliere([x, y, w, h], scale),
		}
	})
}
