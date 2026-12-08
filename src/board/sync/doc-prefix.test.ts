import { describe, expect, it } from 'vitest'
import { setzeKursIndex } from '../content/modul'
import { boardDocPrefix } from './connection'

// Courses that are not part of the committed tree: the rule comes from the index, not from a name
describe('boardDocPrefix', () => {
	it('the root folder course lives in the room folder, every other course in a subfolder', () => {
		setzeKursIndex({ rootFolder: 'alpha', defaultModul: 'alpha' })
		expect(boardDocPrefix('001', 'alpha')).toBe('001')
		expect(boardDocPrefix('001', 'beta')).toBe('001/beta')
		expect(boardDocPrefix('001')).toBe('001')
	})

	it('without a root folder course every course has a subfolder (fresh installation)', () => {
		setzeKursIndex({ rootFolder: null, defaultModul: 'alpha' })
		expect(boardDocPrefix('001', 'alpha')).toBe('001/alpha')
		expect(boardDocPrefix('001', 'beta')).toBe('001/beta')
	})
})
