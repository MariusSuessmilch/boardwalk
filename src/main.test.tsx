// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mainSource from './main.tsx?raw'

/** Routing in main.tsx: alle Ziele als Platzhalter, damit nur die Weiche geprüft wird. */
vi.mock('./board/react/BoardPage', () => ({ default: () => <div data-route="board" /> }))
vi.mock('./board/react/print/PrintPage', () => ({ default: () => <div data-route="druck" /> }))
vi.mock('./board/react/leitfaden/LeitfadenFenster', () => ({
	default: () => <div data-route="leitfaden" />,
}))
vi.mock('./board/react/gruppe/GruppenBeitritt', () => ({
	default: () => <div data-route="gruppe" />,
}))

beforeEach(() => {
	vi.resetModules()
	document.body.innerHTML = '<div id="root"></div>'
})
afterEach(cleanup)

async function routeOf(path: string): Promise<string | null> {
	window.history.pushState({}, '', path)
	await act(async () => {
		await import('./main')
		await new Promise((r) => setTimeout(r, 20))
	})
	return document.querySelector('[data-route]')?.getAttribute('data-route') ?? null
}

describe('main.tsx Routen', () => {
	it.each([
		['/', 'board'],
		['/neu', 'board'],
		['/neu/', 'board'],
		['/irgendwas', 'board'],
		['/neu/druck/001/tag01', 'druck'],
		['/leitfaden', 'leitfaden'],
		['/leitfaden/x', 'board'],
		['/g/abc', 'gruppe'],
		['/gruppe', 'board'],
	])('%s → %s', async (path, route) => {
		expect(await routeOf(path)).toBe(route)
	})

	it('/neu wird auf / umgeschrieben, Query und Fragment bleiben', async () => {
		await routeOf('/neu/?dev=1#x')
		expect(window.location.pathname).toBe('/')
		expect(window.location.search).toBe('?dev=1')
		expect(window.location.hash).toBe('#x')
	})

	it('/neu/druck/… behält seine Adresse (Backup-Renderer ruft sie auf)', async () => {
		await routeOf('/neu/druck/001/tag01')
		expect(window.location.pathname).toBe('/neu/druck/001/tag01')
	})
})

describe('kein tldraw', () => {
	it('main.tsx lädt nur das Board, die Druckansicht, das Leitfaden-Fenster und den Gruppenbeitritt', () => {
		const imports = [...mainSource.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)].map(
			(m) => m[1],
		)
		expect(imports.filter((p) => !/^(react|react-dom\/client|\.\/index\.css)$/.test(p))).toEqual([
			'./i18n',
			'./board/react/print/PrintPage',
			'./board/react/leitfaden/LeitfadenFenster',
			'./board/react/gruppe/GruppenBeitritt',
			'./board/react/BoardPage',
		])
	})

	it('kein Modul unter src/ importiert tldraw', () => {
		const offenders: string[] = []
		const walk = (dir: string) => {
			for (const name of readdirSync(dir)) {
				const file = join(dir, name)
				if (statSync(file).isDirectory()) walk(file)
				else if (
					/\.(ts|tsx)$/.test(name) &&
					!name.endsWith('.test.tsx') &&
					/from\s+['"](tldraw|@tldraw\/)/.test(readFileSync(file, 'utf8'))
				)
					offenders.push(file)
			}
		}
		walk(import.meta.dirname)
		expect(offenders).toEqual([])
	})
})
