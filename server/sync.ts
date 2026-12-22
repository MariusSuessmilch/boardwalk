/**
 * server/sync.ts — Sync-Server von Boardwalk (Port SYNC_PORT, Default 3002).
 *
 *   /auth/*                 Einladungslinks, Sessions, Nutzerverwaltung (auth-routes.ts)
 *   /api/v1/*               API keys for machines and the first routes that accept them (api-key-routes.ts)
 *   /board-ws               Board-Sync (Hocuspocus, server/board/server.ts)
 *   /board/assets/*         Bilder und PDFs des Boards (server/board/assets.ts)
 *   /board/leitfaden/*, /board/rooms/*   Trainer-Leitfaden, Reset (board/routes.ts)
 *   /board/kurs-boards/*    Kurs-Boards anlegen, auflisten, Gruppenlink erneuern (board/kurs-board-routes.ts)
 *   /board/inhalt/*         eingefrorene Folienstände der Kurs-Boards, mit gültiger Sitzung (board/inhalte.ts)
 *
 * Board-Daten liegen unter server/data/board/. Der frühere tldraw-Sync (WS /ws,
 * server/data/rooms) ist entfernt; Stand mit tldraw: Git-Tag `tldraw-altbestand`.
 */

import express from 'express'
import path from 'path'
import { loadUsers } from './auth.js'
import { jsonBodyExceptDraftFiles } from './json-body.js'
import { authMiddleware } from './auth-middleware.js'
import { authRouter } from './auth-routes.js'
import { createBoardAssetsRouter } from './board/assets.js'
import { dataDir } from './board/course-store.js'
import { initCourses } from './board/courses.js'
import { removeLeftoverTemporaryFiles } from './board/startup-cleanup.js'
import { healthHandler } from './board/health.js'
import { languageMiddleware } from './language.js'
import { logger } from './logger.js'
import { isForeignOrigin, rejectForeignOriginWrites } from './origin.js'
import { requestIdMiddleware } from './request-id.js'
import { createWebRouter, ownClientIp } from './web.js'
import { rejectKeyInUrl } from './api-key-auth.js'
import { createApiRouter } from './api-key-routes.js'
import { createInhalteRouter } from './board/inhalte.js'
import { createKursBoardRoutes } from './board/kurs-board-routes.js'
import { createBoardRoutes } from './board/routes.js'
import {
	createBoardServer,
	createBoardUpgradeHandler,
	flushBoardStores,
	isBoardUpgradePath,
} from './board/server.js'

// A secret that is set but too short was ignored in silence and replaced by a generated one. Say it instead.
if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.length < 32) {
	logger.fatal('AUTH_SECRET is too short, it needs at least 32 characters (openssl rand -hex 32)')
	process.exitCode = 1
	setTimeout(() => process.exit(1), 200) // pino-pretty writes in a thread of its own
	await new Promise(() => {})
}

// users.json einmal beim Start lesen: Einladungen ohne Ablaufdatum (Altbestand) bekommen die Frist ab jetzt (auth.ts)
loadUsers()

// Leftovers of a stopped process in the upload API's folders (temporary files only), before any request is served
const removedTemporaries = removeLeftoverTemporaryFiles(dataDir())
if (removedTemporaries.length > 0) {
	logger.info(
		{ count: removedTemporaries.length },
		'Removed temporary files left by a stopped process',
	)
}

// --- Board (Hocuspocus) ---
const BOARD_DATA_DIR = path.join(process.cwd(), 'server', 'data', 'board')
// Kursindex einmal beim Start laden; fehlt er oder ist er ungültig, loggt das einen Fehler (courses.ts)
initCourses(logger)
const board = createBoardServer({ dataDir: BOARD_DATA_DIR, logger })

// --- Express App ---
const app = express()
// One process for everything (`npm start`): this server also serves the built app and the slides (web.ts)
const WEB_DIR = process.env.BOARD_WEB_DIR
if (WEB_DIR) app.use(ownClientIp)
// JSON bodies are parsed, except the raw files of a course draft (they may be JSON and are streamed to disk)
app.use(jsonBodyExceptDraftFiles)

// Request-ID propagation must run before any handler so req.log is always available.
app.use(requestIdMiddleware)

// Language of the texts this request gets (cookie board-language, language.ts)
app.use(languageMiddleware)

// A request with an API key in its URL gets 400 before anything else sees (or logs) it (api-key-auth.ts)
app.use(rejectKeyInUrl)

// Keine CORS-Header: Browser erreichen den Server nur über die eigene Herkunft (nginx in Produktion, Vite-Proxy im
// Entwicklungsmodus). Fremde Seiten können Antworten deshalb nicht lesen, auch nicht mit Bearer-Token.

// POST/PATCH/DELETE von fremder Herkunft (z. B. Nachbardienst auf anderem Port derselben IP) → 403 (origin.ts)
app.use(rejectForeignOriginWrites)

// Mount auth routes
app.use('/auth', authRouter)

// Machine API: API keys (GET/POST/DELETE /api/v1/keys), /api/v1/whoami, /api/v1/courses
app.use('/api/v1', createApiRouter())

// Bilder/PDFs des Boards (POST /board/assets, GET /board/assets/:courseId/:file)
app.use(createBoardAssetsRouter({ dataDir: BOARD_DATA_DIR, logger }))
// GET /board/inhalt/:stand/* — eingefrorene Folienstände der Kurs-Boards, nur mit gültiger Sitzung (Nutzer oder Gast;
// wie /board-content/ hinter nginx auth_request)
app.use('/board/inhalt', authMiddleware)
app.use(createInhalteRouter({ logger }))
// GET /board/leitfaden/:modul, POST /board/rooms/:courseId/reset, POST /board/rooms/reset-all
app.use(createBoardRoutes({ board, logger }))
// GET/POST /board/kurs-boards, POST /board/kurs-boards/:id/link
app.use(createKursBoardRoutes({ board, dataDir: BOARD_DATA_DIR, logger }))

// The app and the slides, only for `npm start`; `GET /` is the app then and the health check is `/healthz`
if (WEB_DIR) {
	app.use(createWebRouter({ webDir: WEB_DIR, publicDir: path.join(process.cwd(), 'public') }))
}

// Health check
// (the header X-Courses is 0 without a usable course index, see board/health.ts)
app.get('/', healthHandler)

// --- Start Server ---
const PORT = Number(process.env.SYNC_PORT ?? 3002)
// Reachable from other computers only where that is wanted: in the container (nginx in front) and with `npm start`.
// During development the Vite dev server on this computer is the only one that needs it.
const HOST = process.env.NODE_ENV === 'production' || WEB_DIR ? '0.0.0.0' : '127.0.0.1'
const server = app.listen(PORT, HOST, () => {
	logger.info(`boardwalk sync server running on http://${HOST}:${PORT}`)
})
// Server-Fehler (z. B. EADDRINUSE) → Absturz statt stillem Weiterlaufen
server.on('error', (err) => {
	logger.error({ err }, 'HTTP server error')
	process.exit(1)
})

// --- WebSocket Server ---
// Nur /board-ws (Hocuspocus); andere Upgrade-Pfade gibt es nicht mehr.
const handleBoardUpgrade = createBoardUpgradeHandler(board, logger)

server.on('upgrade', (req, socket, head) => {
	if (isBoardUpgradePath(req.url)) {
		// Herkunft wie bei den zustandsändernden HTTP-Routen; ohne Origin (Node-Clients) geht es durch
		if (isForeignOrigin(req)) {
			logger.warn({ origin: req.headers.origin }, 'Board-WebSocket von fremder Herkunft abgelehnt')
			socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
			socket.destroy()
			return
		}
		handleBoardUpgrade(req, socket, head)
		return
	}
	socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
	socket.destroy()
})

// --- Graceful Shutdown ---
let stopping = false
function gracefulShutdown(signal: string) {
	logger.info(`${signal} received — saving board documents...`)
	if (stopping) return
	stopping = true
	// Erst nichts mehr annehmen (sonst ginge verloren, was nach dem Speichern noch bestätigt wird), kurz warten, bis
	// Angenommenes verarbeitet ist, dann sofort speichern statt nach Debounce (bis zu 30 s)
	handleBoardUpgrade.pause()
	setTimeout(() => {
		void Promise.allSettled([flushBoardStores(board), board.quiz.flush()]).finally(() =>
			process.exit(0),
		)
	}, 100)
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))
// Das Fenster von `npm start` wird geschlossen
process.on('SIGHUP', () => gracefulShutdown('SIGHUP'))
