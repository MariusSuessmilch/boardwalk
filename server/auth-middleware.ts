/**
 * server/auth-middleware.ts — Express Middleware für Authentifizierung und Rollen-Autorisierung
 */

import { t } from './language.js'
import type { Request, Response, NextFunction } from 'express'
import { kontoAusToken, UserRole, type Konto } from './auth.js'

// ---------------------------------------------------------------------------
// Express Request-Typerweiterung (express-serve-static-core, damit es global wirkt)
// ---------------------------------------------------------------------------

declare module 'express-serve-static-core' {
	interface Request {
		/** Konto der Sitzung, wie es in users.json bzw. kurs-boards.json steht (nicht wie im Token) */
		user?: Konto
	}
}

// ---------------------------------------------------------------------------
// Hilfsfunktion: Cookie aus Header parsen
// ---------------------------------------------------------------------------

/**
 * Wert eines Cookies aus dem Cookie-Header. Ein Wert, der sich nicht dekodieren lässt (z. B. `%E0%A4%A`, das eine
 * Seite unter einem Nachbarnamen setzen kann), gilt als nicht vorhanden: keine Sitzung statt 500.
 */
export function parseCookie(header: string | undefined, name: string): string | undefined {
	if (!header) return undefined
	const match = header
		.split(';')
		.map((s) => s.trim())
		.find((s) => s.startsWith(`${name}=`))
	if (!match) return undefined
	try {
		return decodeURIComponent(match.slice(name.length + 1))
	} catch {
		return undefined
	}
}

// ---------------------------------------------------------------------------
// authMiddleware — Token aus Cookie oder Authorization-Header extrahieren
// ---------------------------------------------------------------------------

/**
 * Prüft das Token und schlägt das Konto nach (kontoAusToken: Nutzer in users.json oder Gast eines Kurs-Boards).
 * Unbekannter Nutzer, beendete Sitzung, erneuerter Gruppenlink oder ungültiges Token → 401. req.user (Rolle, Name,
 * Raum, Modul) kommt aus dem gespeicherten Datensatz: Löschen und Herabstufen wirken sofort, nicht erst nach Ablauf
 * des Tokens.
 */
export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
	// 1. Cookie "session" prüfen
	let token = parseCookie(req.headers['cookie'], 'session')

	// 2. Authorization-Header prüfen (Bearer <token>)
	if (!token) {
		const authHeader = req.headers['authorization']
		if (authHeader && authHeader.startsWith('Bearer ')) {
			token = authHeader.slice(7)
		}
	}

	if (!token) {
		res.status(401).json({ error: t('Not signed in', 'Nicht authentifiziert') })
		return
	}

	// Gast mit erneuertem Link (oder unbekanntem Board), gelöschter Nutzer, beendete Sitzung: wie nicht angemeldet
	const konto = kontoAusToken(token)

	if (!konto) {
		res.status(401).json({ error: t('Not signed in', 'Nicht authentifiziert') })
		return
	}

	req.user = konto
	next()
}

// ---------------------------------------------------------------------------
// requireRole — Rollen-basierte Autorisierung (nach authMiddleware verwenden; prüft damit die gespeicherte Rolle)
// ---------------------------------------------------------------------------

export function requireRole(...roles: UserRole[]) {
	return (req: Request, res: Response, next: NextFunction): void => {
		if (!req.user || !roles.includes(req.user.role)) {
			res.status(403).json({ error: t('You do not have permission', 'Keine Berechtigung') })
			return
		}
		next()
	}
}
