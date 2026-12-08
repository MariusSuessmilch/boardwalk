// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './copy-text'

const secure = (value: boolean) =>
	Object.defineProperty(window, 'isSecureContext', { value, configurable: true })

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
	Reflect.deleteProperty(document, 'execCommand')
	secure(false)
})

describe('copyText', () => {
	it('Secure Context: schreibt über navigator.clipboard', async () => {
		secure(true)
		const writeText = vi.fn(async () => {})
		vi.stubGlobal('navigator', { clipboard: { writeText } })
		const exec = vi.fn(() => true)
		Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })
		await copyText('Hallo\n  Welt')
		expect(writeText).toHaveBeenCalledWith('Hallo\n  Welt')
		expect(exec).not.toHaveBeenCalled()
	})

	it('http (kein Secure Context): Fallback über ein Textfeld und execCommand, synchron im Aufruf', async () => {
		secure(false)
		vi.stubGlobal('navigator', {})
		let markiert = ''
		const exec = vi.fn(() => {
			const area = document.querySelector('textarea')!
			markiert = area.value.slice(area.selectionStart, area.selectionEnd)
			return true
		})
		Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })
		const kopie = copyText('{\n  "a": 1\n}')
		// vor jedem await: execCommand lief schon (Nutzeraktivierung des Klicks)
		expect(exec).toHaveBeenCalledWith('copy')
		await kopie
		expect(markiert).toBe('{\n  "a": 1\n}')
		expect(document.querySelector('textarea')).toBeNull()
	})

	it('Fallback ohne Erfolg: Fehler, Textfeld ist wieder weg', async () => {
		vi.stubGlobal('navigator', {})
		Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true })
		await expect(copyText('x')).rejects.toThrow(/nicht möglich/)
		expect(document.querySelector('textarea')).toBeNull()
	})

	it('Secure Context ohne Erlaubnis: der Fehler von writeText kommt durch', async () => {
		secure(true)
		vi.stubGlobal('navigator', {
			clipboard: { writeText: async () => Promise.reject(new Error('NotAllowedError')) },
		})
		await expect(copyText('x')).rejects.toThrow('NotAllowedError')
	})
})
