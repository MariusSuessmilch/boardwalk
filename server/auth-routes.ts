/**
 * server/auth-routes.ts — Express Router für alle Auth-Endpunkte
 *
 * Wird in sync.ts gemountet als: app.use('/auth', authRouter)
 * Endpunkte: /auth/invite, /auth/gruppe/:token, /auth/status, /auth/ws-token, /auth/check, /auth/me, /auth/users,
 * /auth/users/:email/invite
 */

import { currentLanguage, t } from './language.js'
import { Router, type Request, type Response } from 'express'
import { randomBytes } from 'crypto'
import {
	validateSessionToken,
	validateInviteToken,
	createSessionToken,
	createWsToken,
	createUser,
	removeUser,
	reissueInvite,
	setRole,
	setKurs,
	listUsers,
	kontoAusToken,
	nutzerFehler,
	userModul,
	UserRole,
	type Konto,
	type User,
} from './auth.js'
import { courses } from './board/courses.js'
import type { BoardModul } from './board/module.js'
import { LINK_TOKEN, kursBoards, textFeld, type KursBoard } from './board/kurs-boards.js'
import { authMiddleware, requireRole, parseCookie } from './auth-middleware.js'
import { rejectForeignOrigin } from './origin.js'
import { gruppenLimiter, type GruppenLimit } from './rate-limit.js'

export type { GruppenLimit }

/** Sitzungs-Token aus Cookie oder Bearer-Header (wie /status und authMiddleware). */
function sitzungsToken(req: Request): string | undefined {
	let token = parseCookie(req.headers['cookie'], 'session')
	if (!token) {
		const authHeader = req.headers['authorization']
		if (authHeader && authHeader.startsWith('Bearer ')) token = authHeader.slice(7)
	}
	return token
}

const SESSION_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60
/** Gleitende Sitzung: Hat eine gültige Sitzung weniger als so viel Restlaufzeit, stellt /auth/status ein neues Token aus. */
const SESSION_ERNEUERN_UNTER_MS = 15 * 24 * 60 * 60 * 1000

/**
 * Session-Cookie (Einladungslink, Gruppenlink): HttpOnly, damit kein Skript es liest (auch keins von einem anderen
 * Dienst auf derselben IP, Cookies trennen nicht nach Port). Fürs Board-WebSocket holt sich der Client ein eigenes,
 * kurzlebiges Token (GET /ws-token). SameSite=Lax; Secure nur über HTTPS (direkt oder `X-Forwarded-Proto` von
 * Caddy/nginx).
 */
function setzeSitzungsCookie(
	req: Request,
	res: Response,
	sessionToken: string,
	maxAgeSeconds = SESSION_COOKIE_MAX_AGE_S,
): void {
	const secure = req.secure || req.headers['x-forwarded-proto'] === 'https'
	const cookieOptions = [
		`session=${encodeURIComponent(sessionToken)}`,
		'SameSite=Lax',
		'Path=/',
		`Max-Age=${maxAgeSeconds}`,
		'HttpOnly',
		...(secure ? ['Secure'] : []),
	].join('; ')
	res.setHeader('Set-Cookie', cookieOptions)
}

/**
 * Nur die eigene Seite darf dem Gruppenlink beitreten (Login-CSRF: sonst loggt eine fremde Seite Besucher still in
 * eine Gast-Sitzung ein). `Sec-Fetch-Site` muss `same-origin` sein; fehlt es (ältere Browser, und jede Seite über http ohne TLS außer localhost), muss `Origin`, wenn
 * vorhanden, zum Host passen. Fehlen beide (curl, Skripte), bleibt es erlaubt wie beim Schutz von `/invite`: das
 * Merkmal schützt Browser, kein Skript.
 */
function eigeneSeite(req: Request): boolean {
	const site = req.headers['sec-fetch-site']
	if (site !== undefined) return site === 'same-origin'
	const origin = req.headers['origin']
	if (origin === undefined) return true
	try {
		// Samt Port: ein anderer Dienst auf demselben Rechner ist eine fremde Seite (nginx reicht `Host` mit Port durch)
		return new URL(String(origin)).host === String(req.headers['host'])
	} catch {
		return false
	}
}

/** HTML-Text ohne Markup (Name im Seiteninhalt). */
function htmlText(text: string): string {
	const ersatz: Record<string, string> = {
		'&': '&amp;',
		'<': '&lt;',
		'>': '&gt;',
		'"': '&quot;',
		"'": '&#39;',
	}
	return text.replace(/[&<>"']/g, (c) => ersatz[c])
}

/**
 * Seite, wenn jemand einen Einladungslink öffnet, während ein anderes Konto angemeldet ist: wer angemeldet ist, und zwei
 * Wege (beim Board bleiben, zum anderen Konto wechseln). Ohne Token im Inhalt: Das Formular hat kein `action` und
 * schickt deshalb an die aufgerufene Adresse.
 */
function kontoWechselSeite(angemeldet: Konto, ziel: string): string {
	const wer = angemeldet.gast
		? t(`the guest “${htmlText(angemeldet.name)}”`, `der Gast „${htmlText(angemeldet.name)}“`)
		: `<strong>${htmlText(angemeldet.name)}</strong>`
	return `<!doctype html>
<html lang="${currentLanguage()}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${t('Different account', 'Anderes Konto')}</title>
<style>
body { margin: 0; font-family: system-ui, sans-serif; background: #efeeeb; color: #1d1c1a; }
main { max-width: 32rem; margin: 15vh auto 0; padding: 0 1rem; }
h1 { font-size: 1.4rem; }
.wege { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.5rem; }
a, button { font: inherit; padding: 0.6rem 1rem; border-radius: 10px; border: 1px solid #86827a; font-weight: 600; cursor: pointer; }
a { background: #1d56c9; border-color: transparent; color: #fff; text-decoration: none; }
a:hover { background: #1949ab; }
button { background: #fff; color: #1d1c1a; }
button:hover { background: #efeeeb; }
:focus-visible { outline: 3px solid #1d56c9; outline-offset: 2px; }
form { margin: 0; }
</style>
</head>
<body>
<main>
<h1>${t('You are already signed in', 'Du bist schon angemeldet')}</h1>
<p>${t(
		`Signed in as ${wer}. This invite link belongs to a different account.`,
		`Angemeldet ist ${wer}. Dieser Einladungslink gehört zu einem anderen Konto.`,
	)}</p>
<div class="wege">
<a href="${ziel}">${t('Open the board and stay signed in', 'Zum Board, angemeldet bleiben')}</a>
<form method="post"><button type="submit">${t('Switch to the other account', 'Zum anderen Konto wechseln')}</button></form>
</div>
</main>
</body>
</html>
`
}

/** Immer dieselbe Antwort für unbekannte und falsch geformte Gruppenlinks. */
function gruppeUnbekannt(res: Response): void {
	res.status(404).json({ error: t('Unknown group link', 'Gruppenlink unbekannt') })
}

/** Board zum Token oder `null` (unbekannt oder falsch geformt). */
function boardZuToken(token: unknown): KursBoard | null {
	return typeof token === 'string' && LINK_TOKEN.test(token) ? kursBoards().perToken(token) : null
}

/** `{ id, name, stand }` des Kurs-Boards für den Client (ohne Link-Token). */
function kursBoardAnzeige(id: string): { id: string; name: string; stand: string } | null {
	const b = kursBoards().get(id)
	return b ? { id: b.id, name: b.name, stand: b.stand } : null
}

export function createAuthRouter(optionen: { gruppenLimit?: GruppenLimit } = {}): Router {
	const authRouter = Router()

	// ---------------------------------------------------------------------------
	// GET /invite — Einladungslink annehmen, Session erstellen, weiterleiten
	// ---------------------------------------------------------------------------

	/**
	 * Nur eine Top-Level-Navigation (Klick auf den Link, Eingabe in die Adresszeile) darf die Session setzen. Sonst
	 * könnte eine fremde Seite per `<img src="…/auth/invite?token=…">`, fetch oder iframe jeden Besucher still in ihr
	 * eigenes Konto einloggen (Login-CSRF). Fehlen die Fetch-Metadata-Header (ältere Browser, curl), bleibt der Link
	 * wie bisher nutzbar.
	 */
	function isTopLevelNavigation(headers: Record<string, string | string[] | undefined>): boolean {
		const dest = headers['sec-fetch-dest']
		const mode = headers['sec-fetch-mode']
		return (
			(dest === undefined || dest === 'document') && (mode === undefined || mode === 'navigate')
		)
	}

	/** Erlaubte Ziele nach dem Einladungslink: das Board (`/`) oder sein Alias `/neu`, nichts sonst (kein Open Redirect). */
	const INVITE_ZIELE = new Set(['/', '/neu'])
	/** Ein Kurs-Board: der Link, den `npm start` dem Trainer nennt, führt gleich auf das Board der Gruppe */
	const KURS_BOARD_ZIEL = /^\/\?board=k-[a-z0-9-]{1,120}$/

	/** `?next=` am Link, sonst `INVITE_REDIRECT`, sonst `/`. */
	function inviteZiel(next: unknown): string {
		if (typeof next === 'string' && (INVITE_ZIELE.has(next) || KURS_BOARD_ZIEL.test(next)))
			return next
		const standard = process.env.INVITE_REDIRECT
		return standard && INVITE_ZIELE.has(standard) ? standard : '/'
	}

	/** Nutzer zum Einladungslink der Anfrage, sonst ist schon geantwortet (400 ungültig, 410 abgelaufen). */
	function einladungsNutzer(req: Request, res: Response): User | null {
		const token = typeof req.query['token'] === 'string' ? req.query['token'] : undefined
		const invite = token ? validateInviteToken(token) : ({ error: 'invalid' } as const)
		if (!('error' in invite)) return invite.user
		if (invite.error === 'expired') {
			res.status(410).json({
				error: t(
					'This invite link has expired. Please ask your trainer for a new one.',
					'Dieser Einladungslink ist abgelaufen. Bitte bei der Kursleitung einen neuen Link anfordern.',
				),
			})
		} else {
			res
				.status(400)
				.json({ error: t('This invite link is not valid', 'Ungültiger Einladungslink') })
		}
		return null
	}

	authRouter.get('/invite', (req, res) => {
		// Das Token steht in der Adresse: der Browser soll sie keiner Folgeanfrage als Referer mitgeben
		res.setHeader('Referrer-Policy', 'no-referrer')
		if (!isTopLevelNavigation(req.headers)) {
			res.status(403).json({
				error: t(
					'Please open the invite link directly in your browser',
					'Einladungslink bitte direkt im Browser öffnen',
				),
			})
			return
		}

		const user = einladungsNutzer(req, res)
		if (!user) return

		// Eine gültige Sitzung eines anderen Kontos (auch eines Gasts) wird nicht still ersetzt: die Seite fragt nach.
		// Die eigene Sitzung (gleiches Konto) erneuert der Link wie bisher.
		const angemeldet = sitzungsKonto(req)
		if (angemeldet && (angemeldet.gast || angemeldet.email !== user.email)) {
			res
				.status(200)
				.set({
					'Content-Type': 'text/html; charset=utf-8',
					'Cache-Control': 'no-store',
					'Content-Security-Policy':
						"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
				})
				.send(kontoWechselSeite(angemeldet, inviteZiel(req.query['next'])))
			return
		}

		setzeSitzungsCookie(req, res, createSessionToken(user.email, user.role, user.name))
		res.redirect(inviteZiel(req.query['next']))
	})

	// Wechsel zum Konto des Einladungslinks von der Seite oben aus (Formular an dieselbe Adresse, das Token steht nur in
	// der Adresse, nie im Seiteninhalt). Nur von der eigenen Seite und als Navigation (Login-CSRF wie beim Gruppenlink).
	authRouter.post('/invite', (req, res) => {
		res.setHeader('Referrer-Policy', 'no-referrer')
		if (!eigeneSeite(req) || !isTopLevelNavigation(req.headers)) {
			res.status(403).json({
				error: t('You can only switch from this site', 'Wechsel nur von der eigenen Seite'),
			})
			return
		}
		const user = einladungsNutzer(req, res)
		if (!user) return
		setzeSitzungsCookie(req, res, createSessionToken(user.email, user.role, user.name))
		res.redirect(303, inviteZiel(req.query['next']))
	})

	// ---------------------------------------------------------------------------
	// /gruppe/:token — Gruppenlink eines Kurs-Boards (öffentlich, Rate-Limit je IP)
	// ---------------------------------------------------------------------------

	authRouter.use('/gruppe', gruppenLimiter(optionen.gruppenLimit))

	/** Konto hinter der Sitzung der Anfrage (Rolle live, sessionVersion geprüft), sonst `null`. */
	function sitzungsKonto(req: Request): Konto | null {
		return kontoAusToken(sitzungsToken(req))
	}

	function istStaff(konto: Konto | null): boolean {
		return !!konto && !konto.gast && (konto.role === 'trainer' || konto.role === 'freelancer')
	}

	authRouter.get('/gruppe/:token', (req, res) => {
		const board = boardZuToken(req.params.token)
		if (!board) return gruppeUnbekannt(res)

		const konto = sitzungsKonto(req)
		const staff = istStaff(konto)
		// Gast (kontoAusToken prüft schon die aktuelle Link-Version) oder eingeladener Teilnehmer genau dieses Boards
		const angemeldet = staff || konto?.courseId === board.id

		// Die ID nur für Staff: damit führt „Board öffnen“ auf der Beitrittsseite direkt zu diesem Board
		res.json({
			board: { name: board.name, modul: board.modul, ...(staff ? { id: board.id } : {}) },
			angemeldet,
			staff,
		})
	})

	authRouter.post('/gruppe/:token', (req, res) => {
		if (!eigeneSeite(req)) {
			res.status(403).json({
				error: t('You can only join from this site', 'Beitritt nur von der eigenen Seite'),
			})
			return
		}
		const board = boardZuToken(req.params.token)
		if (!board) return gruppeUnbekannt(res)

		// Staff behält seine Sitzung: kein Cookie-Wechsel
		if (istStaff(sitzungsKonto(req))) {
			res.status(409).json({
				error: t(
					'You are already signed in as a trainer',
					'Du bist bereits als Trainer angemeldet',
				),
			})
			return
		}

		const name = textFeld((req.body as { name?: unknown } | undefined)?.name)
		if (name === null) {
			res.status(400).json({
				error: t(
					'Name: 1 to 40 characters, no control characters',
					'Name: 1 bis 40 Zeichen, ohne Steuerzeichen',
				),
			})
			return
		}

		const email = `gast/${board.id}/${board.link.version}/${randomBytes(8).toString('hex')}`
		setzeSitzungsCookie(req, res, createSessionToken(email, 'teilnehmer', name))
		res.json({ ok: true })
	})

	/** Was der Client vom Kursindex braucht, auch ohne Staff-Rolle: Raumordner-Kurs (Dokumentnamen) und Standardkurs. */
	function kursIndexAnzeige() {
		const registry = courses()
		return { rootFolder: registry.rootFolderCourse(), defaultModul: registry.defaultCourse() }
	}

	function unbekanntesModul(modul: unknown): string {
		const erlaubt = courses()
			.courses.map((c) => c.id)
			.join(', ')
		return t(
			`Unknown course: ${String(modul)} (allowed: ${erlaubt})`,
			`Ungültiges Modul: ${String(modul)} (erlaubt: ${erlaubt})`,
		)
	}

	// ---------------------------------------------------------------------------
	// GET /status — Auth-Status prüfen (öffentlich)
	// ---------------------------------------------------------------------------

	authRouter.get('/status', (req, res) => {
		const token = sitzungsToken(req)

		// Name, Rolle, Raum und Modul aktuell (users.json bzw. Kurs-Board des Gasts), nicht aus dem Token. Gelöschte
		// Nutzer, beendete Sitzungen (sessionVersion) und Gäste mit erneuertem Link gelten als abgemeldet.
		const konto = kontoAusToken(token)

		if (!konto) {
			res.json({ authenticated: false })
			return
		}

		// Cookie-Sitzung (Nutzer wie Gäste), einmal je Aufruf: Der Client ruft /status bei jedem Start auf.
		// - Gleitende Sitzung: weniger als 15 Tage Restlaufzeit oder ein Token im alten Format → neues Token mit voller
		//   Laufzeit und der aktuellen sessionVersion (createSessionToken), beim Gast mit demselben Board und derselben
		//   Link-Version. Nur hier, nur für ein Konto, das kontoAusToken eben als gültig erkannt hat; eine geänderte Rolle
		//   (Token mit anderer Rolle) wird nicht verlängert, die Sitzung läuft dann aus.
		// - Sonst Übergang von vor HttpOnly: gleiches Token mit seiner Restlaufzeit, jetzt HttpOnly.
		const cookieToken = parseCookie(req.headers['cookie'], 'session')
		const cookieSitzung = cookieToken ? validateSessionToken(cookieToken) : null
		if (cookieToken && cookieSitzung) {
			const faellig =
				cookieSitzung.altesFormat ||
				cookieSitzung.expiresAt - Date.now() < SESSION_ERNEUERN_UNTER_MS
			if (faellig && cookieSitzung.role === konto.role) {
				setzeSitzungsCookie(req, res, createSessionToken(konto.email, konto.role, konto.name))
			} else {
				const maxAge = Math.max(0, Math.floor((cookieSitzung.expiresAt - Date.now()) / 1000))
				setzeSitzungsCookie(req, res, cookieToken, maxAge)
			}
		}

		// Gast eines Kurs-Boards: ohne E-Mail (die Gast-Form verlässt den Server nicht)
		if (konto.gast) {
			res.json({
				authenticated: true,
				...kursIndexAnzeige(),
				user: {
					name: konto.name,
					role: konto.role,
					courseId: konto.courseId,
					modul: konto.modul,
					gast: true,
					kursBoard: kursBoardAnzeige(konto.courseId),
				},
			})
			return
		}

		// Staff (Rolle live aus users.json wie beim Board-Sync) wählt im Menü jedes Board des eigenen Raums
		const staff = konto.role === 'trainer' || konto.role === 'freelancer'
		// Eingeladener Teilnehmer eines Kurs-Boards: braucht den Folienstand wie ein Gast
		const kursBoard = kursBoardAnzeige(konto.courseId)

		res.json({
			authenticated: true,
			...kursIndexAnzeige(),
			user: {
				email: konto.email,
				name: konto.name,
				role: konto.role,
				courseId: konto.courseId,
				modul: konto.modul,
				// the manifest of the user's own course (an uploaded current version is not under /board-content/)
				manifestUrl: courses().manifestUrl(konto.modul),
				...(staff ? { boards: courses().boardList() } : {}),
				...(kursBoard ? { kursBoard } : {}),
			},
		})
	})

	// ---------------------------------------------------------------------------
	// GET /ws-token — Kurzlebiges Token für die Board-Anmeldung (WebSocket)
	// ---------------------------------------------------------------------------

	/**
	 * Der Board-Client holt es vor jedem Verbindungsaufbau (src/auth.ts, fetchWsToken), Nutzer wie Gäste. Gilt
	 * WS_TOKEN_TTL_MS (zwei Minuten), nur an /board-ws, gebunden an das Konto und die sessionVersion; als Session-Token
	 * an HTTP-Routen gilt es nie. Fremde Herkunft bekommt 403 (origin.ts).
	 */
	authRouter.get('/ws-token', rejectForeignOrigin, authMiddleware, (req, res) => {
		res.setHeader('Cache-Control', 'no-store')
		res.json({ token: createWsToken(req.user!) })
	})

	// ---------------------------------------------------------------------------
	// GET /check — Sitzung gültig? Für nginx (auth_request vor /board-content/), ohne Nutzerdaten in der Antwort
	// ---------------------------------------------------------------------------

	// authMiddleware weist gelöschte Nutzer, beendete Sitzungen und Gäste mit erneuertem Link schon mit 401 ab
	authRouter.get('/check', authMiddleware, (_req, res) => {
		res.set('Cache-Control', 'no-store').status(204).end()
	})

	// ---------------------------------------------------------------------------
	// GET /me — Aktuellen Nutzer abrufen (authentifiziert)
	// ---------------------------------------------------------------------------

	authRouter.get('/me', authMiddleware, (req, res) => {
		const konto = req.user!
		if (konto.gast) {
			res.json({ name: konto.name, role: konto.role, modul: konto.modul, gast: true })
			return
		}
		res.json({
			email: konto.email,
			name: konto.name,
			role: konto.role,
			modul: konto.modul,
		})
	})

	// ---------------------------------------------------------------------------
	// GET /users — Alle Nutzer auflisten (nur Trainer)
	// ---------------------------------------------------------------------------

	authRouter.get('/users', authMiddleware, requireRole('trainer', 'freelancer'), (_req, res) => {
		const users = listUsers().map(({ inviteToken: _inviteToken, ...rest }) => ({
			...rest,
			courseId: rest.courseId ?? '000',
			modul: userModul(rest),
		}))
		res.json({ users })
	})

	// ---------------------------------------------------------------------------
	// POST /users — Neuen Nutzer anlegen (nur Trainer)
	// ---------------------------------------------------------------------------

	authRouter.post('/users', authMiddleware, requireRole('trainer'), (req, res) => {
		const { email, name, role, courseId, modul } = req.body as {
			email?: string
			name?: string
			role?: UserRole
			courseId?: string
			modul?: string
		}

		if (!email || !name || !role) {
			res.status(400).json({
				error: t('email, name and role are required', 'email, name und role sind erforderlich'),
			})
			return
		}

		const validRoles: UserRole[] = ['trainer', 'freelancer', 'teilnehmer']
		if (!validRoles.includes(role)) {
			res.status(400).json({ error: t(`Unknown role: ${role}`, `Ungültige Rolle: ${role}`) })
			return
		}

		if (modul !== undefined && !courses().has(modul)) {
			res.status(400).json({ error: unbekanntesModul(modul) })
			return
		}

		// Gast-Form und die Räume der Kurs-Boards gehören keinem gewöhnlichen Nutzer
		const reserviert = nutzerFehler(email, courseId || '000')
		if (reserviert) {
			res.status(400).json({ error: reserviert })
			return
		}

		try {
			const { user, inviteToken } = createUser(email, name, role, courseId || '000', modul)
			const { inviteToken: _drop, ...userWithoutToken } = user
			res.status(201).json({
				user: { ...userWithoutToken, modul: userModul(user) },
				inviteUrl: `/auth/invite?token=${inviteToken}`,
			})
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err)
			// E-Mail bereits vorhanden
			res.status(400).json({ error: message })
		}
	})

	// ---------------------------------------------------------------------------
	// PATCH /users/:email — Nutzer-Daten ändern (Trainer: alles, Freelancer: nur Kurs-ID und Modul)
	// ---------------------------------------------------------------------------

	authRouter.patch(
		'/users/:email',
		authMiddleware,
		requireRole('trainer', 'freelancer'),
		(req, res) => {
			const email = decodeURIComponent(String(req.params.email))
			const { role, courseId, modul } = req.body as {
				role?: UserRole
				courseId?: string
				modul?: string
			}

			if (!role && !courseId && !modul) {
				res.status(400).json({
					error: t(
						'role, courseId or modul is required',
						'role, courseId oder modul ist erforderlich',
					),
				})
				return
			}

			// Freelancers can only change courseId and modul, not role
			if (role && req.user!.role !== 'trainer') {
				res
					.status(403)
					.json({ error: t('Only trainers can change roles', 'Nur Trainer können Rollen ändern') })
				return
			}

			const validRoles: UserRole[] = ['trainer', 'freelancer', 'teilnehmer']
			if (role && !validRoles.includes(role)) {
				res.status(400).json({ error: t(`Unknown role: ${role}`, `Ungültige Rolle: ${role}`) })
				return
			}
			if (modul && !courses().has(modul)) {
				res.status(400).json({ error: unbekanntesModul(modul) })
				return
			}
			const reserviert = courseId ? nutzerFehler(undefined, courseId) : null
			if (reserviert) {
				res.status(400).json({ error: reserviert })
				return
			}

			if (courseId || modul) {
				const success = setKurs(email, { courseId, modul: modul as BoardModul | undefined })
				if (!success) {
					res
						.status(404)
						.json({ error: t(`No account "${email}" found`, `Nutzer "${email}" nicht gefunden`) })
					return
				}
			}

			if (role) {
				const success = setRole(email, role)
				if (!success) {
					res
						.status(404)
						.json({ error: t(`No account "${email}" found`, `Nutzer "${email}" nicht gefunden`) })
					return
				}
			}

			res.json({ success: true })
		},
	)

	// ---------------------------------------------------------------------------
	// DELETE /users/:email — Nutzer entfernen (nur Trainer)
	// ---------------------------------------------------------------------------

	authRouter.delete('/users/:email', authMiddleware, requireRole('trainer'), (req, res) => {
		const email = decodeURIComponent(String(req.params.email))

		const success = removeUser(email)

		if (!success) {
			res
				.status(404)
				.json({ error: t(`No account "${email}" found`, `Nutzer "${email}" nicht gefunden`) })
			return
		}

		res.json({ success: true })
	})

	// ---------------------------------------------------------------------------
	// POST /users/:email/invite — Einladungslink neu ausstellen (nur Trainer)
	// ---------------------------------------------------------------------------

	authRouter.post('/users/:email/invite', authMiddleware, requireRole('trainer'), (req, res) => {
		const email = decodeURIComponent(String(req.params.email))

		// Neues Token mit voller Frist; altes Token und alle Sitzungen des Nutzers enden sofort
		const updated = reissueInvite(email)

		if (!updated) {
			res
				.status(404)
				.json({ error: t(`No account "${email}" found`, `Nutzer "${email}" nicht gefunden`) })
			return
		}

		const { inviteToken, ...user } = updated
		res.json({
			user: { ...user, modul: userModul(updated) },
			inviteUrl: `/auth/invite?token=${inviteToken}`,
		})
	})

	return authRouter
}

/** Router des Servers (sync.ts) mit den Standardgrenzen. */
export const authRouter = createAuthRouter()
