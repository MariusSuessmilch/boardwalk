// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

// The other tests run in German (vitest.config); here the interface is loaded in English.
beforeEach(() => {
	vi.resetModules()
	vi.stubEnv('VITE_BOARD_LANGUAGE', 'en')
})

afterEach(() => {
	cleanup()
	vi.unstubAllEnvs()
	vi.unstubAllGlobals()
})

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

function stubFetch(answer: (url: string) => unknown) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => json(answer(url))),
	)
}

/** Everything a person sees or a screen reader reads. */
function readableText(): string {
	const attributes = [...document.body.querySelectorAll('*')].flatMap((el) =>
		['aria-label', 'title', 'alt', 'placeholder'].map((name) => el.getAttribute(name) ?? ''),
	)
	return [document.title, document.body.textContent ?? '', ...attributes].join('\n')
}

const GERMAN = /[äöüÄÖÜß„]/

describe('English interface', () => {
	it('quiz card', async () => {
		stubFetch(() => ({
			titel: 'Basics',
			fragen: [
				{
					frage: 'Which one?',
					antworten: ['One', 'Two', 'Three', 'Four'],
					richtig: 0,
					begruendung: 'Because.',
				},
			],
		}))
		const { KursState } = await import('../sync')
		const { QuizKontext, STANDARD_QUIZ_KONTEXT } = await import('./quiz/kontext')
		const { default: QuizKarte } = await import('./quiz/QuizKarte')
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const view = render(
			<QuizKontext.Provider
				value={{ ...STANDARD_QUIZ_KONTEXT, kurs, staff: true, schreibbar: true, status: 'synced' }}
			>
				<QuizKarte
					frame={{ id: 'frame:quiz' }}
					quiz={{
						nr: 1,
						titel: 'Basics',
						url: '/quiz.json',
						hash: '0a1b2c3d4e5f',
						anzahl: 1,
						box: { x: 0, y: 0, w: 1000, h: 700 },
					}}
				/>
			</QuizKontext.Provider>,
		)
		await waitFor(() => expect(view.getByText('Start quiz')).toBeTruthy())
		expect(view.getByText('Quiz with 1 question')).toBeTruthy()
		expect(view.getByText(/Each question has four answers/)).toBeTruthy()
		expect(readableText()).not.toMatch(GERMAN)
	})

	it('join page', async () => {
		window.history.pushState({}, '', `/g/${'a'.repeat(32)}`)
		stubFetch(() => ({ board: { name: 'Group 3' } }))
		const { default: GruppenBeitritt } = await import('./gruppe/GruppenBeitritt')
		const view = render(<GruppenBeitritt />)
		await waitFor(() => expect(view.getByText('Join')).toBeTruthy())
		expect(view.getByText('Your name')).toBeTruthy()
		expect(view.getByText('The group on the board can see your name.')).toBeTruthy()
		expect(readableText()).not.toMatch(GERMAN)
	})

	it('settings dialog with access keys and courses', async () => {
		stubFetch((url) =>
			url === '/api/v1/keys'
				? {
						keys: [
							{
								id: '1',
								name: 'Upload agent',
								scopes: ['read'],
								createdAt: '2026-12-01T10:00:00Z',
								lastUsedAt: null,
								expiresAt: '2027-03-01T10:00:00Z',
								status: 'active',
								mine: false,
								ownerName: null,
							},
						],
					}
				: {
						uploads: false,
						courses: [
							{
								id: 'primary',
								name: 'Basics',
								source: 'both',
								current: null,
								versions: [{ stand: 'primary@abc', at: '2026-12-01T10:00:00Z', by: 'x' }],
							},
						],
					},
		)
		const { SettingsDialog } = await import('./chrome/SettingsDialog')
		let view!: ReturnType<typeof render>
		await act(async () => {
			view = render(
				<SettingsDialog
					textEdit={null}
					frameId={null}
					beta={{ folientext: false }}
					onBeta={() => {}}
					onClose={() => {}}
					accessKeys
				/>,
			)
		})
		await waitFor(() => expect(view.getByText('Upload agent')).toBeTruthy())
		expect(view.getByText('Settings')).toBeTruthy()
		expect(view.getByText('Access keys for agents')).toBeTruthy()
		expect(view.getByText('by a deleted account', { exact: false })).toBeTruthy()
		expect(view.getByText('Current: the built-in version')).toBeTruthy()
		expect(readableText()).not.toMatch(GERMAN)
	})
})
