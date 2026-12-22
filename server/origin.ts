/**
 * server/origin.ts — Herkunftsprüfung gegen Anfragen fremder Seiten mit dem Cookie der Nutzerin (CSRF).
 *
 * Anlass: Auf derselben IP läuft unter Port 8000 ein zweiter Dienst. Cookies trennen nicht nach Port, und für den
 * Browser ist die Seite dort „same-site“; SameSite=Lax lässt deshalb z. B. ein Formular durch, das von dort
 * `POST /board/rooms/reset-all` mit dem Cookie der Trainerin auslöst.
 *
 * Eigene Herkunft: Schema (https bei TLS am Socket oder `X-Forwarded-Proto: https` vom Proxy, sonst http) plus
 * Host-Header, also die Adresse, die der Browser aufgerufen hat (Caddy, nginx und der Vite-Proxy reichen Host durch);
 * dazu die öffentliche Adresse `https://<BOARD_DOMAIN>` (docker-compose.yml reicht sie an den Sync-Container) und
 * `BASE_URL`, falls gesetzt. Verglichen wird die URL-Origin (Schema, Host, Port). Ohne Origin-Header (curl,
 * Server-zu-Server, Node-Clients) gilt eine Anfrage nicht als fremd. Lokal (`?dev=1`, Browser-Tests über den
 * Vite-Proxy) ist die eigene Herkunft die Vite-Adresse, weil der Proxy den Host nicht umschreibt (vite.config.ts).
 */

import { t } from './language.js'
import type { IncomingMessage } from 'node:http'
import type { TLSSocket } from 'node:tls'
import type { NextFunction, Request, Response } from 'express'
import { loggablePath } from './request-id.js'

function originOf(url: string): string | null {
	try {
		const { origin } = new URL(url)
		return origin === 'null' ? null : origin
	} catch {
		return null
	}
}

function ownOrigins(req: IncomingMessage): string[] {
	const secure =
		(req.socket as TLSSocket | undefined)?.encrypted === true ||
		req.headers['x-forwarded-proto'] === 'https'
	const host = req.headers.host
	return [
		host ? originOf(`${secure ? 'https' : 'http'}://${host}`) : null,
		process.env.BOARD_DOMAIN ? originOf(`https://${process.env.BOARD_DOMAIN}`) : null,
		process.env.BASE_URL ? originOf(process.env.BASE_URL) : null,
	].filter((o): o is string => o !== null)
}

/** Origin-Header gesetzt und keine eigene Herkunft (auch `null`, z. B. aus einem Sandbox-iframe). */
export function isForeignOrigin(req: IncomingMessage): boolean {
	const origin = req.headers.origin
	if (origin === undefined) return false
	const given = originOf(origin)
	return given === null || !ownOrigins(req).includes(given)
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function reject(req: Request, res: Response): void {
	req.log?.warn(
		// Pfad wie im Request-Log: ohne Token eines Gruppenlinks und ohne E-Mail-Adresse
		{
			origin: req.headers.origin,
			method: req.method,
			path: loggablePath(req.originalUrl || req.url),
		},
		'Anfrage von fremder Herkunft abgelehnt',
	)
	res.status(403).json({
		error: t('Request from a foreign origin refused', 'Anfrage von fremder Herkunft abgelehnt'),
	})
}

/** Zustandsändernde Anfragen (alles außer GET, HEAD, OPTIONS) von fremder Herkunft: 403. Gilt für alle Routen. */
export function rejectForeignOriginWrites(req: Request, res: Response, next: NextFunction): void {
	if (!SAFE_METHODS.has(req.method) && isForeignOrigin(req)) return reject(req, res)
	next()
}

/** Jede Anfrage von fremder Herkunft: 403 (GET /auth/ws-token gibt fremden Seiten kein Token). */
export function rejectForeignOrigin(req: Request, res: Response, next: NextFunction): void {
	if (isForeignOrigin(req)) return reject(req, res)
	next()
}
