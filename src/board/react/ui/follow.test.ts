// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { followCamera } from './follow'

describe('followCamera', () => {
	it('misst die Höhe einmal statt je Kamerabild und schreibt nur bei Änderung', () => {
		const el = document.createElement('div')
		let reads = 0
		Object.defineProperty(el, 'offsetHeight', {
			get: () => {
				reads++
				return 40
			},
		})
		const listeners = new Set<() => void>()
		const camera = {
			subscribe: (l: () => void) => {
				listeners.add(l)
				return () => listeners.delete(l)
			},
		}
		let x = 0
		const transform = vi.fn((h: number) => `translate(${x}px, ${100 - h}px)`)
		const writes: string[] = []
		const style = el.style
		Object.defineProperty(style, 'transform', {
			set: (v: string) => writes.push(v),
			get: () => writes[writes.length - 1] ?? '',
		})
		const stop = followCamera(el, camera, transform)
		for (let i = 0; i < 10; i++) for (const l of listeners) l()
		expect(reads).toBe(1)
		expect(writes).toEqual(['translate(0px, 60px)'])
		x = 5
		for (const l of listeners) l()
		expect(writes).toEqual(['translate(0px, 60px)', 'translate(5px, 60px)'])
		stop()
		expect(listeners.size).toBe(0)
	})
})
