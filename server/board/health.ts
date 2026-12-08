/**
 * server/board/health.ts: the answer of `GET /` on the sync server (health check of the deploy and of Docker).
 *
 * The text is unchanged; the header `X-Courses` carries the number of courses in the registry. 0 means the course index
 * (`server/board-content/courses.json`) is missing or invalid: then no board can be opened until it is restored
 * (courses.ts), and the deploy fails its health check on it.
 */

import type { Request, Response } from 'express'
import { courses } from './courses.js'

export function healthHandler(_req: Request, res: Response): void {
	res.set('X-Courses', String(courses().courses.length))
	res.type('text/plain').send('boardwalk sync server')
}
