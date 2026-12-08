// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseVersions } from './CourseVersions'

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const V1 = 'over@aaaaaaaaaaaa'
const V2 = 'over@bbbbbbbbbbbb'
let current: string | null
let uploads: boolean
let fetchMock: ReturnType<typeof vi.fn>

/** Frames of each manifest the confirmation reads (the current one and the one asked for). */
const FRAMES: Record<string, { id: string; titel: string }[]> = {
	'/board/inhalt/over@aaaaaaaaaaaa/manifest.json': [
		{ id: 'frame:a', titel: 'Welcome' },
		{ id: 'frame:b', titel: 'Only in the first' },
	],
	'/board/inhalt/over@bbbbbbbbbbbb/manifest.json': [{ id: 'frame:a', titel: 'Welcome' }],
	'/board-content/over/manifest.json': [{ id: 'frame:a', titel: 'Welcome' }],
}
let deleted: string[]

const courses = () => [
	{ id: 'shipped', name: 'Shipped course', source: 'builtin', current: null, versions: [] },
	{
		id: 'over',
		name: 'Override course',
		source: 'both',
		current,
		manifestUrl: current
			? `/board/inhalt/${current}/manifest.json`
			: '/board-content/over/manifest.json',
		versions: [
			{ stand: V1, at: '2026-11-20T10:00:00.000Z', by: 'a@b.c', deletable: V1 !== current },
			{ stand: V2, at: '2026-11-21T10:00:00.000Z', by: 'a@b.c', deletable: V2 !== current },
		].filter((v) => !deleted.includes(v.stand)),
	},
]

beforeEach(() => {
	current = V1
	uploads = true
	deleted = []
	fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
		if (url === '/api/v1/courses') return json(200, { uploads, courses: courses() })
		if (url === '/api/v1/courses/over/current' && init?.method === 'PUT') {
			current = (JSON.parse(String(init.body)) as { stand: string | null }).stand
			return json(200, {})
		}
		const del = /^\/api\/v1\/courses\/over\/versions\/(.+)$/.exec(url)
		if (del && init?.method === 'DELETE') {
			deleted.push(decodeURIComponent(del[1]))
			return json(200, {})
		}
		if (FRAMES[url]) return json(200, { frames: FRAMES[url] })
		return json(404, { error: 'x' })
	})
	vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const row = () => screen.findByText('Override course').then((e) => e.closest('li')!)

describe('section „Kurse“', () => {
	it('lists the source of each course and the current version', async () => {
		render(<CourseVersions />)
		const shipped = await screen.findByText('Shipped course')
		expect(shipped.closest('li')!.textContent).toContain('mitgeliefert')
		const over = await row()
		expect(over.textContent).toContain('mitgeliefert und hochgeladen')
		expect(over.querySelector('[data-course-current]')!.textContent).toContain(
			'Aktuell: Fassung vom',
		)
		expect(over.querySelectorAll('[data-version]').length).toBe(2)
	})

	it('asks before it activates another version, naming what changes, and then sends it', async () => {
		render(<CourseVersions />)
		const over = await row()
		const other = over.querySelector(`[data-version="${V2}"]`) as HTMLElement
		fireEvent.click(within(other).getByRole('button', { name: 'Aktivieren' }))
		const confirm = over.querySelector('[data-course-confirm]')!.textContent!
		expect(confirm).toContain('Vorlage und neue Kurs-Boards')
		expect(confirm).toContain('Bestehende Kurs-Boards behalten ihre Folien')
		expect(fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT')).toHaveLength(0)
		fireEvent.click(within(over).getByRole('button', { name: 'Ja, umstellen' }))
		await waitFor(() => expect(current).toBe(V2))
	})

	it('offers the way back to the shipped version only for a course in both places with a current version', async () => {
		render(<CourseVersions />)
		const over = await row()
		fireEvent.click(within(over).getByRole('button', { name: 'Zurück zur mitgelieferten Fassung' }))
		expect(over.querySelector('[data-course-confirm]')!.textContent).toContain(
			'mitgelieferte Fassung',
		)
		fireEvent.click(within(over).getByRole('button', { name: 'Ja, umstellen' }))
		await waitFor(() => expect(current).toBeNull())
		await waitFor(() =>
			expect(
				screen.queryByRole('button', { name: 'Zurück zur mitgelieferten Fassung' }),
			).toBeNull(),
		)
		const shipped = (await screen.findByText('Shipped course')).closest('li')!
		expect(within(shipped).queryByRole('button')).toBeNull()
	})

	it('names the slides the other version lacks and says that work on them becomes orphaned', async () => {
		render(<CourseVersions />)
		const over = await row()
		const other = over.querySelector(`[data-version="${V2}"]`) as HTMLElement
		fireEvent.click(within(other).getByRole('button', { name: 'Aktivieren' }))
		await waitFor(() =>
			expect(over.querySelector('[data-course-confirm]')!.textContent).toContain(
				'„Only in the first“',
			),
		)
		expect(over.querySelector('[data-course-confirm]')!.textContent).toContain('verwaist')
	})

	it('deletes a version only after a confirmation, and only where the server says it is allowed', async () => {
		render(<CourseVersions />)
		const over = await row()
		// V1 is current: no „Löschen“; V2 may go
		const first = over.querySelector(`[data-version="${V1}"]`) as HTMLElement
		expect(within(first).queryByRole('button', { name: 'Löschen' })).toBeNull()
		const other = over.querySelector(`[data-version="${V2}"]`) as HTMLElement
		fireEvent.click(within(other).getByRole('button', { name: 'Löschen' }))
		expect(other.querySelector('[data-version-confirm]')!.textContent).toContain('nicht rückgängig')
		expect(deleted).toEqual([])
		fireEvent.click(within(other).getByRole('button', { name: 'Ja, löschen' }))
		await waitFor(() => expect(deleted).toEqual([V2]))
		await waitFor(() => expect(over.querySelector(`[data-version="${V2}"]`)).toBeNull())
	})

	it('with uploads off: switching and the way back stay, deleting is not offered', async () => {
		uploads = false
		render(<CourseVersions />)
		const over = await row()
		expect(document.querySelector('[data-uploads-off]')!.textContent).toContain('BOARD_UPLOADS')
		expect(screen.queryByRole('button', { name: 'Löschen' })).toBeNull()
		expect(screen.getAllByRole('button', { name: 'Aktivieren' })).toHaveLength(1)
		expect(
			within(over).getByRole('button', { name: 'Zurück zur mitgelieferten Fassung' }),
		).toBeTruthy()
	})
})
