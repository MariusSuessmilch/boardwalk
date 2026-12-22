// @vitest-environment jsdom
/** English interface: a few texts of the file card, the shape toolbar and the people panel. */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ShapeOf } from '../core'

let modules: Awaited<ReturnType<typeof load>>

async function load() {
	return {
		...(await import('./editor/context')),
		...(await import('./editor/test-utils')),
		...(await import('./shapes/FileShape')),
		...(await import('./ToolBar')),
		...(await import('./ui/SelectionToolbar')),
		...(await import('../../ui/AdminPanel')),
		...(await import('../../auth')),
	}
}

beforeAll(async () => {
	vi.resetModules()
	vi.stubEnv('VITE_BOARD_LANGUAGE', 'en')
	modules = await load()
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})
afterAll(() => {
	vi.unstubAllEnvs()
})

const label = (container: HTMLElement, selector: string) =>
	container.querySelector(selector)?.getAttribute('aria-label')

describe('English interface', () => {
	it('file card', () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 206 })))
		const { BoardEditorProvider, FileShape, setup } = modules
		const shape = {
			id: 'shape:file',
			type: 'file',
			pageId: 'page:automation',
			parentId: null,
			x: 0,
			y: 0,
			index: 'a1',
			props: {
				w: 960,
				h: 800,
				src: `/board/assets/k1/${'b'.repeat(64)}.xlsx`,
				name: 'Budget.xlsx',
				bytes: 1234 * 1024,
			},
			meta: {},
		} as unknown as ShapeOf<'file'>
		const { container } = render(
			<BoardEditorProvider editor={setup().editor}>
				<FileShape shape={shape} editing={false} />
			</BoardEditorProvider>,
		)
		expect(container.querySelector('.board-file-art')?.textContent).toBe('Excel file · 1.2 MB')
		expect(container.textContent).toContain('add it as a PDF')
		expect(label(container, 'a[data-testid="datei-herunterladen"]')).toBe('Download “Budget.xlsx”')
	})

	it('shape toolbar', () => {
		const { BoardEditorProvider, ToolBar, SelectionToolbar, setup } = modules
		const { editor } = setup('trainer')
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<ToolBar />
				<SelectionToolbar />
			</BoardEditorProvider>,
		)
		expect(label(container, '.board-tools')).toBe('Tools')
		expect(container.querySelector('[data-tool="select"]')?.getAttribute('title')).toBe(
			'Select (V)',
		)
		fireEvent.click(container.querySelector('[data-tool-group="shapes"]')!)
		expect(label(container, '[data-tool-options="shapes"] [data-tool="rectangle"]')).toBe(
			'Rectangle',
		)
		expect(label(container, '[data-tool-options="shapes"] [data-color="black"]')).toBe('Black')
	})

	it('people panel', async () => {
		const { AdminPanel, initAuth } = modules
		const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url === '/auth/users'
					? json({
							users: [
								{
									email: 'anna@example.com',
									name: 'Anna',
									role: 'teilnehmer',
									courseId: '001',
									createdAt: '2026-11-01T00:00:00.000Z',
								},
							],
						})
					: json({
							authenticated: true,
							rootFolder: 'primary',
							defaultModul: 'primary',
							user: { email: 'tina@example.com', name: 'Tina', role: 'trainer', courseId: '000' },
						}),
			),
		)
		await initAuth()
		const { container } = render(<AdminPanel open onOpenChange={() => {}} />)
		await waitFor(() => expect(container.textContent).toContain('1 person'))
		expect(container.textContent).toContain('People and access')
		expect(container.textContent).toContain('Group 001')
		expect(container.textContent).toContain('+ Invite')
		expect(label(container, 'button[title="Create a new link"]')).toBe('Create a new link')
	})
})
