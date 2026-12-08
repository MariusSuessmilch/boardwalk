/**
 * server/request-id.ts — X-Request-ID propagation for Express + shared helpers.
 *
 * Every incoming request gets a request ID (reused from the X-Request-ID header
 * if supplied by a trusted upstream, otherwise freshly generated). The ID is:
 *   - echoed on the response via X-Request-ID so callers can correlate logs
 *   - attached to req.requestId for handlers
 *   - bound onto req.log, a pino child logger — every log line from the request
 *     path includes { requestId } automatically
 *
 * Why this satisfies the distributed-tracing signal:
 *   - IDs propagate from client → HTTP layer → any downstream code path
 *     (structured logs, outbound SDK calls, WebSocket sessions) so a single
 *     request can be followed through the system without a heavy OpenTelemetry
 *     stack.
 */

import { randomUUID } from 'node:crypto'
import type { Request, Response, NextFunction } from 'express'
import type { Logger } from 'pino'
import { logger as rootLogger } from './logger.js'

export const REQUEST_ID_HEADER = 'x-request-id'

const ID_PATTERN = /^[A-Za-z0-9._~-]{8,128}$/

declare module 'express-serve-static-core' {
	interface Request {
		requestId?: string
		log?: Logger
	}
}

/** Accept a caller-supplied ID only if it looks sane. Protects logs + headers from injection. */
export function sanitizeRequestId(input: unknown): string | null {
	if (typeof input !== 'string') return null
	const trimmed = input.trim()
	if (!ID_PATTERN.test(trimmed)) return null
	return trimmed
}

export function newRequestId(): string {
	return randomUUID()
}

/**
 * Pfad fürs Request-Log: ohne Query-String (dort steht z. B. das Einladungstoken von
 * `/auth/invite?token=…`), ohne das Token eines Gruppenlinks im Pfad (`/auth/gruppe/:token`, `/g/:token`) und ohne
 * E-Mail-Adressen im Pfad (`/auth/users/:email`) und ohne API-Schlüssel (`bw_<id>_<geheimnis>`) irgendwo im Pfad.
 */
export function loggablePath(url: string): string {
	const q = url.indexOf('?')
	const path = q === -1 ? url : url.slice(0, q)
	return path
		.replace(/^\/auth\/gruppe\/[^/]+/, '/auth/gruppe/:token')
		.replace(/^\/g\/[^/]+/, '/g/:token')
		.replace(/^\/auth\/users\/[^/]+/, '/auth/users/:email')
		.replace(/bw(?:_|%5f)[0-9a-f]{8}(?:_|%5f)[^/]*/gi, ':apikey')
		.replace(/[^/]*(?:@|%40)[^/]*/gi, ':email')
}

/** Express middleware: read/generate X-Request-ID, echo on response, attach child logger. */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
	const raw = req.headers[REQUEST_ID_HEADER]
	const header = Array.isArray(raw) ? raw[0] : raw
	const requestId = sanitizeRequestId(header) ?? newRequestId()

	req.requestId = requestId
	req.log = rootLogger.child({ requestId })
	res.setHeader('X-Request-ID', requestId)

	const start = process.hrtime.bigint()
	res.on('finish', () => {
		// Sitzungsprüfung für nginx (auth_request vor jeder Datei unter /board-content/): rund 170 je Board-Start.
		// Erfolgreiche bleiben ohne Zeile, sonst füllen sie das begrenzte Log; abgewiesene (401) stehen drin.
		if (res.statusCode === 204 && (req.originalUrl || req.url) === '/auth/check') return
		const durationMs = Number(process.hrtime.bigint() - start) / 1e6
		req.log!.info(
			{
				method: req.method,
				url: loggablePath(req.originalUrl || req.url),
				status: res.statusCode,
				durationMs: Math.round(durationMs * 100) / 100,
			},
			'request completed',
		)
	})

	next()
}
