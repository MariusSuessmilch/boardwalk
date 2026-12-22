/**
 * server/web.ts: the built web app and the slides, served by the sync server itself.
 *
 * With Docker, nginx does this (nginx.conf). `npm start` (scripts/start.ts) runs the whole board as one process on one
 * port and sets `BOARD_WEB_DIR` (the built app) for it. The rules are the same as in nginx.conf: `/board-content/`
 * only with a valid session and with the restricting headers, everything else of `public/` and of the build is open,
 * every other address is the app. Without `BOARD_WEB_DIR` nothing of this is mounted.
 */

import { existsSync } from 'node:fs'
import path from 'node:path'
import express, { Router, type NextFunction, type Request, type Response } from 'express'
import { authMiddleware } from './auth-middleware.js'
import { healthHandler } from './board/health.js'
import { INHALT_SECURITY_HEADERS, inhaltContentType } from './board/inhalt-types.js'

export interface WebOptions {
	/** The built app (`index.html`, `assets/`) */
	webDir: string
	/** The repository's `public/` (slides, fonts, theme); not copied into the build, so a new course needs no rebuild */
	publicDir: string
}

const isLoopback = (address: string | undefined) =>
	address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'

/**
 * Address of the browser for the limits per IP (rate-limit.ts reads `X-Real-IP`). Nobody in front of this process sets
 * the header, so a value sent along is replaced: by the address of the connection, or, for a tunnel that runs on this
 * computer (`npm start -- --share`), by the address the tunnel names.
 */
export function ownClientIp(req: Request, _res: Response, next: NextFunction): void {
	const remote = req.socket.remoteAddress
	const viaTunnel = req.headers['cf-connecting-ip']
	req.headers['x-real-ip'] =
		isLoopback(remote) && typeof viaTunnel === 'string' ? viaTunnel : (remote ?? '')
	next()
}

export function createWebRouter({ webDir, publicDir }: WebOptions): Router {
	const router = Router()
	if (!existsSync(path.join(webDir, 'index.html'))) {
		throw new Error(`No built app in ${webDir} (index.html is missing)`)
	}

	router.get('/healthz', healthHandler)

	router.use(
		'/board-content',
		authMiddleware,
		express.static(path.join(publicDir, 'board-content'), {
			index: false,
			redirect: false,
			setHeaders: (res, file) => {
				for (const [name, value] of Object.entries(INHALT_SECURITY_HEADERS)) {
					res.setHeader(name, value)
				}
				res.setHeader('Content-Type', inhaltContentType(path.extname(file)))
				res.setHeader('Cache-Control', 'no-cache')
			},
		}),
		(_req: Request, res: Response) => void res.status(404).end(),
	)

	// The picture guide (public/guide/) refers to its files relative to its folder
	router.get(['/guide', '/guide/'], (_req: Request, res: Response) =>
		res.redirect('/guide/index.html'),
	)

	const open = { index: false, redirect: false } as const
	router.use(
		'/assets',
		express.static(path.join(webDir, 'assets'), { ...open, immutable: true, maxAge: '1y' }),
	)
	router.use(express.static(publicDir, open))
	router.use(express.static(webDir, open))

	// Every other page address is the app (board, /g/<token>, print view, trainer guide window)
	router.get(/.*/, (req: Request, res: Response, next: NextFunction) => {
		if (/^\/(auth|api|board|board-ws|assets)(\/|$)/.test(req.path)) return next()
		res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
		// The address of a group link carries its token: the browser must not name it in follow-up requests
		if (req.path.startsWith('/g/')) res.setHeader('Referrer-Policy', 'no-referrer')
		res.sendFile('index.html', { root: webDir, cacheControl: false })
	})
	return router
}
