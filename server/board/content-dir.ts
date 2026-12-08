/**
 * Test content root: `BOARD_CONTENT_DIR` points the server at a content tree other than the repository's, laid out like
 * the repository (`<dir>/public/board-content/` for the slide packs, `<dir>/server/board-content/` for the course index
 * and the trainer guides). The browser suites use it to run on the sample courses (tests/content/built/); the Vite dev
 * server reads the same variable (vite.config.ts).
 *
 * Production never reads it: the sync container sets `NODE_ENV=production` and lists its environment in
 * docker-compose.yml without `BOARD_CONTENT_DIR`, and this function ignores the variable when `NODE_ENV` is
 * `production`. The built web app has no switch at all (the variable is read only by the dev server).
 */
import { resolve } from 'node:path'

/** Absolute path of the test content root, or `null` (variable unset, empty, or `NODE_ENV=production`). */
export function contentDir(env: NodeJS.ProcessEnv = process.env): string | null {
	if (env.NODE_ENV === 'production') return null
	return env.BOARD_CONTENT_DIR ? resolve(env.BOARD_CONTENT_DIR) : null
}
