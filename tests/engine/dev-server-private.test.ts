/** The dev server hands out project files. It must stay on this computer and never hand out accounts and board data. */
import { join, resolve } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'

const ROOT = resolve(import.meta.dirname, '../..')
let vite: ViteDevServer

beforeAll(async () => {
	vite = await createServer({
		root: ROOT,
		logLevel: 'silent',
		server: { middlewareMode: true, ws: false },
		optimizeDeps: { noDiscovery: true },
	})
})
afterAll(() => vite.close())

describe('dev server', () => {
	it('listens on this computer only', () => {
		expect(vite.config.server.host).toBe('localhost')
	})
	// .gitkeep stands for users.json and kurs-boards.json, which a test must not create in the repository
	it.each(['', '?raw', '?import', '?url'])(
		'refuses files below server/data (%s)',
		async (query) => {
			for (const path of ['/server/data/.gitkeep', `/@fs${join(ROOT, 'server/data/.gitkeep')}`]) {
				expect((await request(vite.middlewares).get(path + query)).status, path + query).toBe(403)
			}
		},
	)
	it('still serves other source files', async () => {
		expect((await request(vite.middlewares).get('/package.json')).status).toBe(200)
	})
})
