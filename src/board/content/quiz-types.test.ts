/** Type-level test: the quiz types of server/content/quiz-check.ts equal the ones in types.ts. */
import { describe, expectTypeOf, it } from 'vitest'
import type {
	QuizDatei as ServerQuizDatei,
	QuizFrage as ServerQuizFrage,
} from '../../../server/content/quiz-check'
import type { QuizDatei, QuizFrage } from './types'

describe('quiz types', () => {
	it('agree', () => {
		expectTypeOf<ServerQuizDatei>().toEqualTypeOf<QuizDatei>()
		expectTypeOf<ServerQuizFrage>().toEqualTypeOf<QuizFrage>()
	})
})
