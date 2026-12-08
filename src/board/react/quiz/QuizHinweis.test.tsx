// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuizHinweis } from './QuizHinweis'

afterEach(cleanup)

describe('QuizHinweis', () => {
	it('zeigt „Quiz läuft: Frage 2 von 6“, Klick auf „Zur Folie“ ruft onGo mit dem Index', () => {
		const onGo = vi.fn()
		const { container } = render(
			<QuizHinweis hinweis={{ frameIndex: 7, frage: 1, anzahl: 6 }} onGo={onGo} />,
		)
		const el = container.querySelector('[data-quiz-hinweis]')!
		expect(el.textContent).toContain('Quiz läuft: Frage 2 von 6')
		expect(el.getAttribute('role')).toBe('status')
		fireEvent.click(container.querySelector('button[data-quiz-zur-folie]')!)
		expect(onGo).toHaveBeenCalledWith(7)
	})

	it('ohne Treffer nichts', () => {
		const { container } = render(<QuizHinweis hinweis={null} onGo={() => {}} />)
		expect(container.firstChild).toBeNull()
	})
})
