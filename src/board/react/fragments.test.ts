import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContentDenied, contentDenied, FragmentLoader } from './fragments'

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('ContentDenied (Inhalt mit 401 abgewiesen)', () => {
	it('merkt sich nur 401 und meldet es einmal', () => {
		const denied = new ContentDenied()
		const listener = vi.fn()
		denied.subscribe(listener)
		denied.report(404)
		denied.report(500)
		expect(denied.get()).toBe(false)
		denied.report(401)
		denied.report(401)
		expect(denied.get()).toBe(true)
		expect(listener).toHaveBeenCalledTimes(1)
	})

	it('Abmelden des Listeners', () => {
		const denied = new ContentDenied()
		const listener = vi.fn()
		denied.subscribe(listener)()
		denied.report(401)
		expect(listener).not.toHaveBeenCalled()
	})
})

describe('FragmentLoader mit dem echten Abruf', () => {
	it('Folie mit 401 (Sitzung abgelaufen): lehnt ab und meldet es dem Board', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('', { status: 401 })),
		)
		expect(contentDenied.get()).toBe(false)
		await expect(new FragmentLoader(2).get('/board-content/a.html')).rejects.toThrow('HTTP 401')
		expect(contentDenied.get()).toBe(true)
	})
})

describe('FragmentLoader', () => {
	it('lädt jede Adresse einmal, auch bei gleichzeitigen Anfragen', async () => {
		const load = vi.fn(async (url: string) => `<div>${url}</div>`)
		const loader = new FragmentLoader(4, load)
		const [a, b] = await Promise.all([loader.get('/a.html'), loader.get('/a.html')])
		expect(a).toBe('<div>/a.html</div>')
		expect(b).toBe(a)
		expect(await loader.get('/a.html')).toBe(a)
		expect(load).toHaveBeenCalledTimes(1)
		expect(loader.peek('/a.html')).toBe(a)
	})

	it('hält höchstens max Texte und lädt Verdrängtes neu', async () => {
		const load = vi.fn(async (url: string) => url)
		const loader = new FragmentLoader(2, load)
		await loader.get('/1')
		await loader.get('/2')
		await loader.get('/3')
		expect(loader.size).toBe(2)
		expect(loader.peek('/1')).toBeUndefined()
		await loader.get('/1')
		expect(load).toHaveBeenCalledTimes(4)
	})

	it('cacht Fehler nicht', async () => {
		const load = vi.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce('ok')
		const loader = new FragmentLoader(2, load)
		await expect(loader.get('/x')).rejects.toThrow('404')
		expect(await loader.get('/x')).toBe('ok')
	})
})
