// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContentSlideVideo } from '../content/types'
import { SlideVideo } from './SlideVideo'

const box = { x: 100, y: 50, w: 1600, h: 900 }
const file: ContentSlideVideo = {
	nr: 1,
	title: 'Welcome',
	url: '/board-content/x/videos/a-1.mp4',
	box,
}
const link: ContentSlideVideo = {
	nr: 1,
	title: 'Welcome',
	embed: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
	box,
}
const zoom = { camera: { z: 0.4 }, subscribe: () => () => {} }
const start = () => screen.getByRole('button', { name: /Welcome/ })

beforeEach(() => {
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue()
	vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue()
})
afterEach(() => {
	cleanup()
	vi.restoreAllMocks()
})

describe('SlideVideo', () => {
	it('loads nothing before the click and plays the file after it', () => {
		const { container } = render(<SlideVideo video={file} active zoom={zoom} />)
		expect(container.querySelector('video, iframe')).toBeNull()
		fireEvent.click(start())
		const video = container.querySelector('video')!
		expect(video.getAttribute('src')).toBe(file.url)
		// laid out at its size on the screen (1600 × 0.4), so the controls keep their size
		expect(video.style.width).toBe('640px')
	})
	it('plays a YouTube link without cookies, and only an address of a known player', () => {
		const { container, rerender } = render(<SlideVideo video={link} active zoom={zoom} />)
		fireEvent.click(start())
		expect(container.querySelector('iframe')!.src).toBe(`${link.embed}?autoplay=1&rel=0`)
		rerender(<SlideVideo video={{ ...link, embed: 'https://evil.example/' }} active zoom={zoom} />)
		expect(container.querySelector('iframe')).toBeNull()
	})
	it('stops when the slide is left', () => {
		const { container, rerender } = render(<SlideVideo video={file} active zoom={zoom} />)
		fireEvent.click(start())
		rerender(<SlideVideo video={file} active={false} zoom={zoom} />)
		expect(container.querySelector('video, button')).toBeNull()
	})
	it('says so when the file is missing, and can be tried again', () => {
		const { container } = render(<SlideVideo video={file} active zoom={zoom} />)
		fireEvent.click(start())
		fireEvent.error(container.querySelector('video')!)
		expect(screen.getByRole('status').textContent).toMatch(/nicht verfügbar/)
		expect(start()).toBeTruthy()
	})
})
