// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentFrame, ContentVideo } from '../content/types'
import { VIDEO_GAP, VIDEO_HEAD, VIDEO_PAD, VIDEO_PLAYER_WIDTH } from './constants'
import { FrameView } from './FrameView'
import { dauerText, layoutFrames, roomAbove, videoCards } from './layout'

const VIDEO: ContentVideo = {
	baustein: '02-marktpositionierung',
	titel: 'Marktpositionierung: Kette und Profil mit Unterbau',
	laenge: 200.5,
	video: '/board-content/trail/videos/02-marktpositionierung.mp4',
	poster: '/board-content/trail/videos/02-marktpositionierung.webp',
	untertitel: '/board-content/trail/videos/02-marktpositionierung.vtt',
	breite: 1920,
	hoehe: 1080,
	folien: [
		'tag01/10-marktpositionierung',
		'tag01/11-profil-mit-unterbau',
		'tag01/11a-wirkung-am-markt',
	],
}

function frame(
	folie: string,
	x: number,
	titel: string,
	extra: Partial<ContentFrame> = {},
): ContentFrame {
	const slug = folie.replace('/', '-')
	return {
		id: `frame:${slug}`,
		miroFrameId: slug,
		folie,
		slug,
		gruppe: 'tag01',
		titel,
		x,
		y: 0,
		w: 3200,
		h: 2400,
		slide: { html: `/s/${slug}.html`, thumb: `/t/${slug}.webp`, width: 1200, height: 900 },
		links: [],
		kopiertexte: [],
		elemente: [],
		...extra,
	}
}

const MANIFEST = {
	frames: [
		frame('tag01/10-marktpositionierung', 31500, 'Marktpositionierung', { videos: [VIDEO] }),
		frame('tag01/11-profil-mit-unterbau', 35000, 'Profil mit Unterbau'),
		frame('tag01/11a-wirkung-am-markt', 38500, 'Profil mit Unterbau: Wirkung am Markt'),
	],
}

afterEach(() => {
	cleanup()
	vi.restoreAllMocks()
})

describe('Video-Karten im Layout', () => {
	it('über der ersten Folie in ihrer Breite, Platz für den Frame-Titel, Bild im Seitenverhältnis', () => {
		const [erste, zweite] = layoutFrames(MANIFEST)
		const [karte] = erste.videos
		const innen = 3200 - 2 * VIDEO_PAD
		const bild = (innen * 1080) / 1920
		expect(karte.box).toEqual({
			x: 0,
			y: -VIDEO_GAP - (VIDEO_HEAD + bild + VIDEO_PAD),
			w: 3200,
			h: VIDEO_HEAD + bild + VIDEO_PAD,
		})
		expect(karte.screen).toEqual({ x: VIDEO_PAD, y: VIDEO_HEAD, w: innen, h: bild })
		expect(karte.titel).toBe('Erklärvideo: Marktpositionierung · 3:20')
		expect(karte.unterzeile).toBe(
			'Zu den Folien „Marktpositionierung“, „Profil mit Unterbau“ und „Profil mit Unterbau: Wirkung am Markt“',
		)
		// Culling: die Seite des Frames reicht bis zur Oberkante der Karte
		expect(erste.extent.y).toBe(karte.box.y)
		expect(zweite.videos).toEqual([])
	})

	it('der Titel der Folie behält seinen Platz zwischen Karte und Folie', () => {
		const layouts = layoutFrames(MANIFEST)
		const raum = roomAbove(layouts)
		expect(raum.get('frame:tag01-10-marktpositionierung')).toBe(VIDEO_GAP)
		expect(raum.get('frame:tag01-11-profil-mit-unterbau')).toBe(Infinity)
	})

	it('ohne Folientitel keine Unterzeile, Dauer als m:ss', () => {
		expect(videoCards({ w: 3200, videos: [VIDEO] })[0].unterzeile).toBe('')
		expect([dauerText(200.5), dauerText(59.9), dauerText(3600)]).toEqual(['3:20', '0:59', '60:00'])
	})
})

describe('VideoCard in FrameView', () => {
	const layout = () => layoutFrames(MANIFEST)[0]

	it('ohne Klick: Standbild mit Abspielknopf, kein Video-Element; in der Druckansicht keine Karte', () => {
		const { container, rerender } = render(
			<FrameView layout={layout()} lod="thumb" onOpenDoc={() => {}} interaktiv />,
		)
		const karte = container.querySelector('[data-board-video="02-marktpositionierung"]')!
		expect(karte.querySelector('.board-video-titel')?.textContent).toBe(
			'Erklärvideo: Marktpositionierung · 3:20',
		)
		expect(karte.querySelector('.board-video-start img')?.getAttribute('src')).toBe(VIDEO.poster)
		expect(karte.querySelector('.board-video-start img')?.getAttribute('loading')).toBe('lazy')
		expect(container.querySelector('video')).toBeNull()
		rerender(<FrameView layout={layout()} lod="html" onOpenDoc={() => {}} />)
		expect(container.querySelector('.board-video')).toBeNull()
	})

	it('Klick: Player mit preload none, Bedienelementen und Untertitel-Spur, skaliert auf die Bildfläche', () => {
		const play = vi
			.spyOn(HTMLMediaElement.prototype, 'play')
			.mockImplementation(() => Promise.resolve())
		vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
		const { container } = render(
			<FrameView layout={layout()} lod="thumb" onOpenDoc={() => {}} interaktiv />,
		)
		fireEvent.click(container.querySelector('.board-video-start')!)
		const video = container.querySelector('video')!
		expect(video.getAttribute('preload')).toBe('none')
		expect(video.controls).toBe(true)
		expect(video.getAttribute('src')).toBe(VIDEO.video)
		expect(play).toHaveBeenCalled()
		const track = video.querySelector('track')!
		expect([
			track.getAttribute('kind'),
			track.getAttribute('srclang'),
			track.getAttribute('src'),
			track.hasAttribute('default'),
		]).toEqual(['subtitles', 'de', VIDEO.untertitel, false])
		expect(video.style.width).toBe(`${VIDEO_PLAYER_WIDTH}px`)
		expect(video.style.transform).toBe(`scale(${layout().videos[0].screen.w / VIDEO_PLAYER_WIDTH})`)
	})

	it('Wegzoomen (Übersicht) oder Culling hält das Video an und gibt es frei', () => {
		vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
		const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
		const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
		const { container, rerender } = render(
			<FrameView layout={layout()} lod="html" onOpenDoc={() => {}} interaktiv />,
		)
		fireEvent.click(container.querySelector('.board-video-start')!)
		const video = container.querySelector('video')!
		act(() =>
			rerender(<FrameView layout={layout()} lod="thumb-s" onOpenDoc={() => {}} interaktiv />),
		)
		expect(container.querySelector('video')).toBeNull()
		expect(pause).toHaveBeenCalled()
		expect(load).toHaveBeenCalled()
		expect(video.hasAttribute('src')).toBe(false)
		// In der Übersicht nur die Fläche, kein Standbild
		expect(container.querySelector('.board-video-start')).toBeNull()
		act(() =>
			rerender(<FrameView layout={layout()} lod="thumb" onOpenDoc={() => {}} interaktiv hidden />),
		)
		expect(container.querySelector('.board-video-start')).toBeNull()
	})
})
