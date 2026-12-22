/** Areas the import draws itself: videos on a slide (slide-video.ts) and empty quiz areas (quiz.ts). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyDrawnAreas } from '../../scripts/board-content/drawn-areas'
import { pruefeStandbilder, zeichneQuizBereiche } from '../../scripts/board-content/quiz'
import { Renderer } from '../../scripts/board-content/render'
import {
	drawVideoAreas,
	readSlideVideos,
	slideVideoEntries,
	writeSlideVideos,
} from '../../scripts/board-content/slide-video'

let dir: string
let slide: string
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(20)])
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.alloc(20)])
const page = (body: string, lang = 'en') =>
	new JSDOM(`<!doctype html><html lang="${lang}"><body>${body}</body></html>`).window.document
const quiz = {
	titel: 'Warm-up',
	fragen: [{ frage: 'A?', antworten: ['1', '2', '3', '4'], richtig: 0, begruendung: 'So.' }],
} as Parameters<typeof zeichneQuizBereiche>[1][number]

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'slide-video-'))
	slide = join(dir, 'folie.html')
	writeFileSync(join(dir, 'intro.mp4'), MP4)
	writeFileSync(join(dir, 'phone.mov'), MOV)
	writeFileSync(join(dir, 'renamed.mp4'), MOV)
	writeFileSync(join(dir, 'intro.vtt'), 'WEBVTT\n')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('video on a slide', () => {
	it('takes a file next to the slide, with title and subtitles', () => {
		const doc = page(
			'<div data-video="intro.mp4" data-video-title="Welcome" data-video-subtitles="intro.vtt"></div>',
		)
		const videos = readSlideVideos(doc, slide)
		expect(videos).toEqual([
			{ nr: 1, title: 'Welcome', file: join(dir, 'intro.mp4'), subtitles: join(dir, 'intro.vtt') },
		])
		expect(doc.body.innerHTML).toBe('<div data-video="1"></div>')
		writeSlideVideos(videos, 'day1-01-intro', join(dir, 'out'))
		expect(readFileSync(join(dir, 'out/videos/day1-01-intro-1.mp4'))).toEqual(MP4)
		expect(
			slideVideoEntries(videos, [[10, 20, 800, 450]], {
				slug: 'day1-01-intro',
				baseUrl: '/board-content/x/',
				scale: 2,
				slide,
			}),
		).toEqual([
			{
				nr: 1,
				title: 'Welcome',
				url: '/board-content/x/videos/day1-01-intro-1.mp4',
				subtitles: '/board-content/x/videos/day1-01-intro-1.vtt',
				box: { x: 20, y: 40, w: 1600, h: 900 },
			},
		])
	})
	it.each([
		[
			'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s',
			'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=65',
		],
		['https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
		[
			'https://drive.google.com/file/d/1AbCdEfGhIjKl/view?usp=sharing',
			'https://drive.google.com/file/d/1AbCdEfGhIjKl/preview',
		],
	])('turns %s into a player', (link, embed) => {
		expect(readSlideVideos(page(`<div data-video="${link}"></div>`), slide)[0]).toMatchObject({
			embed,
		})
	})
	it.each([
		['https://example.com/film', /YouTube video or a Google Drive file/],
		['phone.mov', /only MP4 plays in every browser/],
		['renamed.mp4', /not an MP4 file/],
		['missing.mp4', /does not exist/],
		['../other.mp4', /must lie in the folder of the slide/],
	])('says what is wrong with %s', (value, message) => {
		expect(() => readSlideVideos(page(`<div data-video="${value}"></div>`), slide)).toThrow(message)
	})
	it('refuses an area that is too small', () => {
		const videos = readSlideVideos(page('<div data-video="intro.mp4"></div>'), slide)
		const where = { slug: 's', baseUrl: '/', scale: 1, slide }
		expect(() => slideVideoEntries(videos, [[0, 0, 100, 56]], where)).toThrow(/at least 320 × 180/)
	})
	it('draws a picture only into an empty area', () => {
		const doc = page(
			'<div data-video="intro.mp4" data-video-title="A & B"></div><div data-video="intro.mp4"><p>own</p></div>',
		)
		const areas = drawVideoAreas(doc, readSlideVideos(doc, slide))
		expect(areas).toHaveLength(1)
		applyDrawnAreas(doc, areas)
		expect(doc.querySelector('p')!.textContent).toBe('A & B')
	})
})

describe('empty quiz area', () => {
	it.each([
		['en', 'The trainer starts the quiz.'],
		['de', 'Die Kursleitung startet das Quiz.'],
	])('gets its picture in the language of the slide (%s)', (lang, text) => {
		const doc = page('<div data-quiz="1" style="margin-left: 40px"></div>', lang)
		const areas = zeichneQuizBereiche(doc, [quiz], 1600)
		applyDrawnAreas(doc, areas)
		expect(doc.body.textContent).toContain(text)
		expect(doc.querySelector('[data-quiz]')!.getAttribute('style')).toMatch(
			/^margin-left: 40px; .*width: 1080px; height: 746px/,
		)
	})
	it('leaves an area with content of its own to the check', () => {
		const doc = page('<div data-quiz="1"><p>own picture</p></div>')
		expect(zeichneQuizBereiche(doc, [quiz], 1600)).toEqual([])
		expect(() => pruefeStandbilder(doc, [quiz], 1600, slide)).toThrow(
			/zeichnet der Import es selbst/,
		)
		expect(() =>
			pruefeStandbilder(page('<div data-quiz="1"></div>'), [quiz], 1600, slide),
		).not.toThrow()
	})
})

describe('in the browser', () => {
	let renderer: Renderer
	beforeAll(async () => {
		renderer = await Renderer.start(join(dir, 'public'))
	})
	afterAll(() => renderer.close())
	let areas: ReturnType<typeof drawVideoAreas>
	beforeEach(() => {
		const html =
			'<!doctype html><html lang="en"><body style="margin:0"><div data-video="intro.mp4" style="width:960px"></div><div data-quiz="quiz.json"></div></body></html>'
		writeFileSync(slide, html)
		const doc = new JSDOM(html).window.document
		areas = [
			...zeichneQuizBereiche(doc, [quiz], 1600),
			...drawVideoAreas(doc, readSlideVideos(doc, slide)),
		]
	})
	it('draws the same picture into the original and measures it: 16:9 without a height, the quiz at its fixed size', async () => {
		const o = await renderer.original(slide, { breite: 1600, hoehe: 1400 }, areas)
		expect(o.videoAreas).toEqual([[0, 0, 960, 540]])
		expect(o.quizBereiche[0]!.box).toEqual([0, 540, 1080, 746])
	})
})
