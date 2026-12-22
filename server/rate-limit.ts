/**
 * server/rate-limit.ts: per-IP fixed-window counting, shared by the group link routes (`/auth/gruppe/*`) and the
 * failed attempts with an API key (server/api-key-auth.ts). Moved out of auth-routes.ts without a change of behaviour.
 */

import { t } from './language.js'
import type { Request, RequestHandler } from 'express'

/** Rate limit per IP: fixed window in memory. */
export interface GruppenLimit {
	/** Requests per IP and window (default 120: a whole group can sit behind one address) */
	max?: number
	/** Window length in ms (default 60 000) */
	fensterMs?: number
	/** Upper bound of remembered IPs (default 10 000) */
	maxEintraege?: number
}

const GRUPPEN_LIMIT_STANDARD = { max: 120, fensterMs: 60_000, maxEintraege: 10_000 }

/** Loopback and private networks: where a proxy of the deployment sits (nginx in the Docker network). */
const PROXY_PEER = /^(::1$|(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/

/**
 * IP of the request as the deployment delivers it: nginx sets `X-Real-IP` to the address of the client (nginx.conf)
 * and overwrites a value sent along, `npm start` does the same (web.ts). The header counts only from a peer that can
 * be such a proxy; from anyone else, and without the header (local, tests), the address of the connection counts. The
 * server sets no `trust proxy`, `req.ip` would always be the proxy behind nginx.
 */
export function clientIp(req: Request): string {
	const peer = req.socket.remoteAddress ?? ''
	const real = req.headers['x-real-ip']
	const wert = PROXY_PEER.test(peer) ? (Array.isArray(real) ? real[0] : real) : undefined
	return wert?.trim() || peer || 'unbekannt'
}

interface WindowCounter {
	/** Count one event for `ip`; seconds to wait when the count is now above `max`, else `null`. */
	hit(ip: string): number | null
	/** Seconds to wait when `ip` has already reached `max` events in the window (counts nothing), else `null`. */
	blocked(ip: string): number | null
	reset(): void
}

/** Fixed window per IP; drops expired entries and keeps at most `maxEintraege` (oldest goes first). */
export function createWindowCounter(optionen: GruppenLimit = {}): WindowCounter {
	const { max, fensterMs, maxEintraege } = { ...GRUPPEN_LIMIT_STANDARD, ...optionen }
	const fenster = new Map<string, { start: number; anzahl: number }>()
	let letzteRaeumung = 0

	const rest = (start: number, jetzt: number) =>
		Math.max(1, Math.ceil((start + fensterMs - jetzt) / 1000))

	return {
		hit(ip) {
			const jetzt = Date.now()
			if (jetzt - letzteRaeumung >= fensterMs || fenster.size >= maxEintraege) {
				letzteRaeumung = jetzt
				for (const [key, f] of fenster) if (jetzt - f.start >= fensterMs) fenster.delete(key)
			}
			let f = fenster.get(ip)
			if (!f || jetzt - f.start >= fensterMs) {
				f = { start: jetzt, anzahl: 0 }
				fenster.delete(ip)
				// still full (only fresh entries): displace the oldest entry
				if (fenster.size >= maxEintraege) {
					const aeltester = fenster.keys().next().value
					if (aeltester !== undefined) fenster.delete(aeltester)
				}
				fenster.set(ip, f)
			}
			f.anzahl++
			return f.anzahl > max ? rest(f.start, jetzt) : null
		},
		blocked(ip) {
			const jetzt = Date.now()
			const f = fenster.get(ip)
			if (!f || jetzt - f.start >= fensterMs) return null
			return f.anzahl >= max ? rest(f.start, jetzt) : null
		},
		reset() {
			fenster.clear()
			letzteRaeumung = 0
		},
	}
}

/** Express middleware: every request counts, over the limit answers 429 with `Retry-After`. */
export function gruppenLimiter(optionen: GruppenLimit = {}): RequestHandler {
	const zaehler = createWindowCounter(optionen)
	return (req, res, next) => {
		const warten = zaehler.hit(clientIp(req))
		if (warten !== null) {
			res.setHeader('Retry-After', String(warten))
			res.status(429).json({
				error: t('Too many requests, please wait a moment', 'Zu viele Anfragen, bitte kurz warten'),
			})
			return
		}
		next()
	}
}
