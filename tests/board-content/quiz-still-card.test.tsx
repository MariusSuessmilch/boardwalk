// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { baueStandbild } from '../../scripts/board-content/quiz-standbild'
import type { QuizDatei } from '../../src/board/content/types'

/**
 * The still image of a quiz area (scripts/board-content/quiz-standbild.ts) stands where the card appears a moment
 * later. Text and colours must be the same, or the slide flickers when the card loads.
 */
const quiz = {
	titel: 'Basics',
	fragen: [1, 2].map((n) => ({
		frage: `Question ${n}`,
		antworten: ['One', 'Two', 'Three', 'Four'],
		richtig: 0,
		begruendung: 'Because.',
	})),
} as QuizDatei

beforeEach(() => vi.resetModules())
afterEach(() => {
	cleanup()
	vi.unstubAllEnvs()
	vi.unstubAllGlobals()
})

const texts = (root: Element) =>
	[...root.querySelectorAll('p, h2, li')].map((el) => el.textContent!.trim().toLowerCase())

it.each(['en', 'de'] as const)('still image and card say the same (%s)', async (language) => {
	vi.stubEnv('VITE_BOARD_LANGUAGE', language)
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(JSON.stringify(quiz))),
	)
	const { KursState } = await import('../../src/board/sync')
	const { QuizKontext, STANDARD_QUIZ_KONTEXT } = await import('../../src/board/react/quiz/kontext')
	const { default: QuizKarte } = await import('../../src/board/react/quiz/QuizKarte')
	const kurs = new KursState(new Y.Doc(), { readOnly: true })
	const card = render(
		createElement(
			QuizKontext.Provider,
			{ value: { ...STANDARD_QUIZ_KONTEXT, kurs, staff: false, status: 'synced' } },
			createElement(QuizKarte, {
				frame: { id: 'frame:quiz' },
				quiz: {
					nr: 1,
					titel: quiz.titel,
					url: '/quiz.json',
					hash: '0a1b2c3d4e5f',
					anzahl: quiz.fragen.length,
					box: { x: 0, y: 0, w: 1080, h: 746 },
				},
			}),
		),
	).container
	await waitFor(() => expect(card.querySelector('.quiz-titel')).toBeTruthy())

	const still = document.createElement('div')
	still.innerHTML = baueStandbild(quiz, 1600, language)
	expect(texts(still)).toEqual(texts(card))
})

it('every colour of the still image is a colour of the card', () => {
	const css = readFileSync(join(__dirname, '../../src/board/react/quiz/quiz.css'), 'utf8')
	const colours = new Set(baueStandbild(quiz, 1600).match(/#[0-9a-f]{3,6}\b/g))
	expect(colours.size).toBeGreaterThan(3)
	for (const colour of colours) expect(css, colour).toContain(colour)
})
