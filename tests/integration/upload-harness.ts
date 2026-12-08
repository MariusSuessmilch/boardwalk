/**
 * Shared setup of the upload tests: the app composed like server/sync.ts (request id, key-in-URL guard, origin check,
 * /auth, /api/v1, the frozen slide sets), a temporary data directory, users, and keys.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express, { type Express } from 'express'
import request from 'supertest'
import { fileURLToPath } from 'node:url'

export const SECRET = 'u'.repeat(64)
export const SLOW_WORKER = fileURLToPath(
	new URL('../../server/board/__tests__/slow-check-worker.mjs', import.meta.url),
)

export interface Harness {
	dir: string
	app: Express
	/** Address of the app on a port that stays open for the whole test file (one connection target for supertest). */
	url: string
	cookie(email: string): string
	/** A key with these scopes, minted through the route as trainer Tina. */
	key(scopes?: string[]): Promise<string>
	/** Starts the server's modules afresh: what a restart does (the stores load again from the files). */
	restart(): Promise<void>
	close(): Promise<void>
}

export async function startHarness(): Promise<Harness> {
	const dir = mkdtempSync(join(tmpdir(), 'upload-'))
	process.env.AUTH_DATA_DIR = dir
	process.env.AUTH_SECRET = SECRET
	delete process.env.BOARD_UPLOADS
	writeFileSync(join(dir, 'users.json'), JSON.stringify({ users: {}, serverSecret: '' }))
	const auth = await import('../../server/auth.js')
	const keyAuth = await import('../../server/api-key-auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')
	const { createApiRouter } = await import('../../server/api-key-routes.js')
	const { createInhalteRouter } = await import('../../server/board/inhalte.js')
	const { jsonBodyExceptDraftFiles } = await import('../../server/json-body.js')
	const { requestIdMiddleware } = await import('../../server/request-id.js')
	const { rejectForeignOriginWrites } = await import('../../server/origin.js')
	const { authMiddleware } = await import('../../server/auth-middleware.js')
	const stores = await import('../../server/board/course-store.js')
	const drafts = await import('../../server/board/course-drafts.js')
	const routes = await import('../../server/board/course-upload-routes.js')
	auth.loadUsers()
	auth.createUser('tina@example.com', 'Tina', 'trainer', '001')
	auth.createUser('fred@example.com', 'Fred', 'freelancer', '001')
	auth.createUser('paul@example.com', 'Paul', 'teilnehmer', '001')

	const app = express()
	app.use(jsonBodyExceptDraftFiles)
	app.use(requestIdMiddleware)
	app.use(keyAuth.rejectKeyInUrl)
	app.use(rejectForeignOriginWrites)
	app.use('/auth', authRouter)
	app.use('/api/v1', createApiRouter())
	app.use('/board/inhalt', authMiddleware)
	app.use(createInhalteRouter())

	const server = app.listen(0, '127.0.0.1')
	await new Promise<void>((resolve) => server.once('listening', resolve))
	const url = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
	const cookie = (email: string) => {
		const user = auth.getUser(email)!
		return `session=${encodeURIComponent(auth.createSessionToken(email, user.role, user.name))}`
	}
	return {
		dir,
		app,
		url,
		cookie,
		async key(scopes = ['read', 'content:write']) {
			const res = await request(url)
				.post('/api/v1/keys')
				.set('Cookie', cookie('tina@example.com'))
				.send({ name: 'agent', scopes })
			return res.body.key as string
		},
		async restart() {
			stores.resetCourseStore()
			drafts.resetDrafts()
			routes.resetUploadLimits()
		},
		async close() {
			server.close()
			rmSync(dir, { recursive: true, force: true })
		},
	}
}

export const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })

/** Sends a raw file to a draft. */
export function putFile(
	h: Harness,
	key: string,
	course: string,
	path: string,
	body: string | Buffer,
) {
	return request(h.url)
		.put(`/api/v1/courses/${course}/draft/files/${path}`)
		.set(bearer(key))
		.set('Content-Type', 'application/octet-stream')
		.send(body)
}

import { join as joinPath } from 'node:path'
import { courseIdOf, readBuiltCourse, retarget, type LocalFile } from '../../scripts/push-lib.js'

const BUILT = fileURLToPath(new URL('../content/built/', import.meta.url))

/** The built test course `sample` as files, given the id `id`. */
export function sampleFiles(id: string): LocalFile[] {
	const files = readBuiltCourse(
		joinPath(BUILT, 'public', 'board-content', 'sample'),
		joinPath(BUILT, 'server', 'board-content', 'sample', 'leitfaden.json'),
	)
	return retarget(files, courseIdOf(files)!, id)
}

/** Uploads files to a draft one by one; returns the statuses that were not 200. */
export async function uploadFiles(h: Harness, key: string, course: string, files: LocalFile[]) {
	const bad: { path: string; status: number; body: unknown; text: string; headers: unknown }[] = []
	for (const f of files) {
		const res = await putFile(h, key, course, f.path, f.bytes)
		if (res.status !== 200)
			bad.push({
				path: f.path,
				status: res.status,
				body: res.body,
				text: res.text.slice(0, 300),
				headers: res.headers,
			})
	}
	return bad
}
