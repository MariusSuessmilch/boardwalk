/**
 * Health answer of the sync server (GET /): the text stays, the header X-Courses carries the number of courses in the
 * registry so that the deploy can fail when the course index is missing or invalid (then no board can be opened).
 */
import express from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { brokenRegistry, registryFromIndex, setCourses } from '../courses.js'
import { healthHandler } from '../health.js'

afterEach(() => setCourses(null))

const app = () => {
	const a = express()
	a.get('/', healthHandler)
	return a
}

describe('GET / health', () => {
	it('keeps the text and reports the number of courses', async () => {
		setCourses(
			registryFromIndex({
				version: 1,
				courses: [
					{ id: 'alpha', name: 'A', order: 1, guide: 'none' },
					{ id: 'beta', name: 'B', order: 2, guide: 'none' },
				],
			}),
		)
		const res = await request(app()).get('/')
		expect(res.status).toBe(200)
		expect(res.text).toBe('boardwalk sync server')
		expect(res.headers['x-courses']).toBe('2')
	})

	it('reports 0 for a missing or invalid index', async () => {
		setCourses(brokenRegistry('course index: file is missing'))
		const res = await request(app()).get('/')
		expect(res.status).toBe(200)
		expect(res.headers['x-courses']).toBe('0')
	})
})
