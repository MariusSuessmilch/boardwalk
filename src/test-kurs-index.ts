/**
 * Vitest setup: the course index is data (server/board-content/courses.json), and the engine tree ships only the demo
 * course. Unit tests would rather not depend on which courses a tree has, so they run against this fixed index of
 * neutral test courses, on the client side (`setzeKursIndex`) and, in the node environment, on the server side
 * (`setCourses`): `primary` is the root-folder course and the default, `intro` and `lab` have no trainer guide,
 * `second` and `trail` a staff-only one, the demo a public one. A test that needs another index sets it itself.
 */
import { beforeEach } from 'vitest'
import { setzeKursIndex } from './board/content/modul'
import { TEST_COURSE_INDEX } from '../tests/course-index-fixture'

beforeEach(async () => {
	setzeKursIndex({ rootFolder: 'primary', defaultModul: 'primary' })
	// the server module reads files relative to import.meta.url, which a browser-like environment does not have
	if (typeof window === 'undefined') {
		const { registryFromIndex, setCourses } = await import('../server/board/courses')
		setCourses(registryFromIndex(TEST_COURSE_INDEX))
	}
})
