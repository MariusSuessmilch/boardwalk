/**
 * server/board/assets.ts — Hochgeladene Dateien des eigenen Boards (Bilder, PDF, Video, Text und Code, Office).
 *
 *   POST /board/assets?endung=<ext>[&raum=<id>]   Datei roh als Rumpf (`application/octet-stream`) → 201 { url, bytes }
 *   GET  /board/assets/:courseId/:file[?download=<Name>]   wer den Raum lesen darf (raumRecht in auth.ts, wie der Board-Sync)
 *
 * Welche Arten erlaubt sind und wie groß sie sein dürfen, steht in datei-arten.ts (je Gruppe: Bilder und PDF 20 MB,
 * Video 50 MB, Text und Code 5 MB, Office 20 MB). Die Art kommt aus `?endung=`, nicht aus dem Content-Type (Browser
 * liefern dafür oft nichts oder Falsches); der Dateiname geht nicht an den Server. Altweg ohne `endung`: Content-Type
 * `image/png|jpeg|gif|webp` oder `application/pdf` wie früher (nicht neu geladene Tabs). Der Inhalt muss zur Endung
 * passen (asset-inhalt.ts: erste Bytes bei Binärformaten, UTF-8 ohne NUL bei Text). Alle dürfen hochladen, die in den
 * Raum schreiben dürfen, auch PDFs. Fehler tragen `grund` (und `grenzeBytes` bei 413), damit der Client die Meldung wählt.
 *
 * Ablage: <dataDir>/<courseId>/assets/<sha256>.<ext>, inhaltsadressiert (gleiche Datei = gleiche URL). Der Rumpf
 * wird nicht im Speicher gepuffert, sondern in eine tmp-Datei im Asset-Ordner gestreamt und dabei gehasht; danach
 * rename auf den Inhaltsnamen. Raum ist ohne Angabe die courseId des Kontos (users.json bzw. Kurs-Board des Gasts);
 * mit `?raum=` (Vorlage, Kurs-Board) ein Raum, in den das Konto schreiben darf (raumRecht, dieselbe Prüfung wie beim
 * Board-Sync), sonst 403.
 *
 * Ausgeliefert wird mit festem Content-Type aus der Tabelle (Text und Code als text/plain, Office als octet-stream,
 * nie als HTML oder SVG), `nosniff`, `Content-Security-Policy: sandbox; default-src 'none'` und, für Text und Office
 * sowie mit `?download=`, als Anhang unter dem bereinigten Namen. `Range` beantwortet send (206, Spulen im Video).
 *
 * Grenzen: 30 Uploads je Nutzer und das Zehnfache je Raum in 10 Minuten (429; Gäste haben je Sitzung eine neue
 * Kennung), 500 MB Dateien je Raum (413; laufende Uploads sind mit ihrer Größe reserviert, so überschreiten parallele
 * Uploads das Kontingent nicht). Eine schon vorhandene Datei
 * erneut hochzuladen frischt ihren Zeitstempel auf: Unverwiesene Dateien räumt cleanup.ts erst nach 24 h ab.
 */

import { currentLanguage, t } from '../language.js'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import path from 'node:path'
import { Router, type NextFunction, type Request, type Response } from 'express'
import type { Logger } from 'pino'
import type { Konto } from '../auth.js'
import { authMiddleware } from '../auth-middleware.js'
import { ASSET_FILE_PATTERN as FILE_PATTERN, BOARD_ASSETS_PATH } from './asset-files.js'
import {
	kopfPasst,
	KOPF_BYTES,
	sniffAssetType,
	textPruefer,
	type TextPruefer,
} from './asset-inhalt.js'
import { raumRecht } from './auth.js'
import {
	artFuerEndung,
	artFuerSpeicherEndung,
	downloadName,
	ENDUNG_FUER_MIME,
	erlaubteArtenText,
	GRUPPEN,
	type DateiArt,
} from './datei-arten.js'
import { isValidCourseId } from './rooms.js'

export { BOARD_ASSETS_PATH, sniffAssetType }
/** Uploads je Nutzer im Zeitfenster */
export const DEFAULT_UPLOAD_LIMIT = { max: 30, windowMs: 10 * 60 * 1000 }
/** Uploads je Raum im Zeitfenster: das Zehnfache der Grenze je Nutzer */
export const ROOM_LIMIT_FACTOR = 10
/** Summe der Assets eines Raums */
export const DEFAULT_ROOM_QUOTA_BYTES = 500 * 1000 * 1000

export interface BoardAssetsOptions {
	/** Wurzel der Raumdateien, in Produktion server/data/board */
	dataDir: string
	logger: Logger
	/** Uploads je Nutzer im Zeitfenster (Default DEFAULT_UPLOAD_LIMIT) */
	uploadLimit?: { max: number; windowMs: number }
	/** Asset-Kontingent je Raum in Bytes (Default DEFAULT_ROOM_QUOTA_BYTES) */
	roomQuotaBytes?: number
}

/** Typ aus dem Content-Type-Header (ohne Parameter, klein). */
function declaredType(req: Request): string {
	return (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
}

interface Member {
	user: Konto
	/** Raum des Nutzers (Altsystem-Default '000' für Nutzer ohne courseId, wie server/board/auth.ts) */
	courseId: string
}

/** Aktuelles Konto (Rolle/Raum aus users.json bzw. dem Kurs-Board des Gasts, nicht aus dem Token). */
function member(req: Request): Member | null {
	const user = req.user ?? null
	if (!user) return null
	return { user, courseId: user.courseId }
}

async function exists(file: string): Promise<boolean> {
	try {
		await stat(file)
		return true
	} catch {
		return false
	}
}

/** Summe der abgelegten Assets (ohne tmp-Dateien) im Ordner. */
async function usedBytes(dir: string): Promise<number> {
	let names: string[]
	try {
		names = await readdir(dir)
	} catch {
		return 0
	}
	let total = 0
	for (const name of names) {
		if (!FILE_PATTERN.test(name)) continue
		total += (await stat(path.join(dir, name)).catch(() => null))?.size ?? 0
	}
	return total
}

class TooLarge extends Error {}

/** Text ist kein gültiges UTF-8 oder enthält NUL. */
class InhaltFalsch extends Error {}

interface Received {
	bytes: number
	sha256: string
	head: Buffer
}

/**
 * Schreibt den Rumpf nach `tmp` (neu angelegt) und hasht dabei. Über `maxBytes`: TooLarge; lehnt der `pruefer`
 * (Text) einen Teil ab: InhaltFalsch; der Rest des Rumpfs wird jeweils verworfen, damit die Antwort noch beim Client
 * ankommt. Bei jedem Fehler ist `tmp` danach weg.
 */
function receiveBody(
	req: Request,
	tmp: string,
	maxBytes: number,
	pruefer?: TextPruefer,
): Promise<Received> {
	return new Promise((resolve, reject) => {
		// Schon vor dem Aufruf abgebrochen (während mkdir/usedBytes): close kommt nicht mehr, nichts anlegen
		if (req.readableAborted || (req.destroyed && !req.readableEnded)) {
			req.resume()
			reject(new Error('Upload abgebrochen'))
			return
		}
		const hash = createHash('sha256')
		const file = createWriteStream(tmp, { flags: 'wx' })
		let bytes = 0
		let head = Buffer.alloc(0)
		let settled = false

		const cleanup = () => {
			req.off('data', onData)
			req.off('end', onEnd)
			req.off('error', fail)
			req.off('close', onClose)
		}
		function fail(err: unknown) {
			if (settled) return
			settled = true
			cleanup()
			req.resume()
			// erst nach dem Schließen löschen: Eine noch nicht geöffnete tmp-Datei würde sonst nach dem rm angelegt
			const entfernen = () => void rm(tmp, { force: true }).finally(() => reject(err))
			if (file.closed) {
				entfernen()
			} else {
				file.once('close', entfernen)
				file.destroy()
			}
		}
		function onData(chunk: Buffer) {
			bytes += chunk.length
			if (bytes > maxBytes) {
				fail(new TooLarge())
				return
			}
			if (pruefer && !pruefer.update(chunk)) {
				fail(new InhaltFalsch())
				return
			}
			hash.update(chunk)
			if (head.length < KOPF_BYTES) {
				head = Buffer.concat([head, chunk.subarray(0, KOPF_BYTES - head.length)])
			}
			if (!file.write(chunk)) {
				req.pause()
				file.once('drain', () => req.resume())
			}
		}
		function onEnd() {
			if (settled) return
			if (pruefer && !pruefer.ende()) {
				fail(new InhaltFalsch())
				return
			}
			cleanup()
			file.end(() => {
				if (settled) return
				settled = true
				resolve({ bytes, sha256: hash.digest('hex'), head })
			})
		}
		function onClose() {
			if (!req.readableEnded) fail(new Error('Upload abgebrochen'))
		}

		file.on('error', fail)
		req.on('data', onData)
		req.on('end', onEnd)
		req.on('error', fail)
		req.on('close', onClose)
	})
}

/** Gleitendes Fenster: Zeitpunkte der Uploads je Nutzer. */
export function createRateLimiter({ max, windowMs }: { max: number; windowMs: number }) {
	const hits = new Map<string, number[]>()
	return {
		/** Entfernt Schlüssel ohne Treffer im Zeitfenster. */
		raeumen(now = Date.now()): void {
			for (const [key, times] of hits) {
				if (times.every((t) => now - t >= windowMs)) hits.delete(key)
			}
		},
		/** Anzahl der geführten Schlüssel. */
		size(): number {
			return hits.size
		},
		/** Zählt den Versuch; liefert die Sekunden bis zum nächsten freien Platz, wenn das Limit erreicht ist. */
		take(key: string, now = Date.now()): number | null {
			this.raeumen(now)
			const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
			if (recent.length >= max) {
				hits.set(key, recent)
				return Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
			}
			recent.push(now)
			hits.set(key, recent)
			return null
		},
	}
}

const mb = (bytes: number) => Math.round(bytes / 1000 / 1000)
const mib = (bytes: number) => Math.round(bytes / 1024 / 1024)

/**
 * authMiddleware mit `grund` im 401-Körper (die Middleware ist für alle Routen gleich und kennt ihn nicht).
 */
function anmeldung(req: Request, res: Response, next: NextFunction): void {
	const json = res.json.bind(res)
	res.json = (body: unknown) => {
		if (res.statusCode === 401) body = { ...(body as object), grund: 'nicht-angemeldet' }
		return json(body)
	}
	authMiddleware(req, res, () => {
		res.json = json
		next()
	})
}

/** `nosniff` und CSP für jede Antwort der GET-Route, auch Fehler (nie als Dokument mit eigenen Rechten laufen lassen). */
function sicherheitskopf(_req: Request, res: Response, next: NextFunction): void {
	res.setHeader('X-Content-Type-Options', 'nosniff')
	res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
	next()
}

/** Fehlerantwort: Text für Menschen plus `grund` für den Client. */
function fehler(res: Response, status: number, grund: string, error: string, extra: object = {}) {
	res.status(status).json({ error, grund, ...extra })
}

/** Meldung zu einer Art, die nicht erlaubt ist. */
const nichtErlaubt = () =>
	t(
		`This file type is not allowed. You can use ${erlaubteArtenText('en')}.`,
		`Diese Dateiart ist nicht erlaubt. Erlaubt sind ${erlaubteArtenText('de')}.`,
	)

/**
 * `Content-Disposition: attachment` mit Namen (RFC 6266, RFC 5987): ASCII-Ersatz in `filename`, der echte Name
 * Prozent-kodiert in `filename*`. Nicht `res.attachment`: das setzt den Content-Type nach der Endung neu.
 */
export function anhangKopf(name: string): string {
	const ascii = Array.from(name, (c) =>
		c >= ' ' && c <= '~' && c !== '"' && c !== '\\' ? c : '_',
	).join('')
	try {
		const kodiert = encodeURIComponent(name).replace(
			/['()*]/g,
			(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
		)
		return `attachment; filename="${ascii}"; filename*=UTF-8''${kodiert}`
	} catch {
		// einzelnes Ersatzzeichen im Namen: nur der ASCII-Name
		return `attachment; filename="${ascii}"`
	}
}

export function createBoardAssetsRouter(options: BoardAssetsOptions): Router {
	const router = Router()
	const dataDir = path.resolve(options.dataDir)
	const log = (req: Request) => req.log ?? options.logger
	const uploadLimit = options.uploadLimit ?? DEFAULT_UPLOAD_LIMIT
	const roomQuota = options.roomQuotaBytes ?? DEFAULT_ROOM_QUOTA_BYTES
	const limiter = createRateLimiter(uploadLimit)
	const raumLimiter = createRateLimiter({
		max: uploadLimit.max * ROOM_LIMIT_FACTOR,
		windowMs: uploadLimit.windowMs,
	})
	/** Reservierte Bytes je Raum: laufende Uploads, die noch nicht abgelegt sind */
	const reserviert = new Map<string, number>()
	/** Je Raum hintereinander: Kontingent prüfen und reservieren */
	const sperren = new Map<string, Promise<unknown>>()
	function exklusiv<T>(raum: string, arbeit: () => Promise<T>): Promise<T> {
		const lauf = (sperren.get(raum) ?? Promise.resolve()).then(arbeit, arbeit)
		const ende = lauf.catch(() => {})
		sperren.set(raum, ende)
		void ende.then(() => {
			if (sperren.get(raum) === ende) sperren.delete(raum)
		})
		return lauf
	}
	const quotaError = () => ({
		error: t(
			`This room has no storage space left (at most ${mb(roomQuota)} MB of files)`,
			`Speicherplatz des Raums erschöpft (höchstens ${mb(roomQuota)} MB Dateien)`,
		),
		grund: 'raum-voll',
		grenzeBytes: roomQuota,
	})
	const zuGross = (art: DateiArt) => {
		const { grenzeBytes, inMeldung, inMeldungEn } = GRUPPEN[art.gruppe]
		return {
			error: t(
				`File too big: the limit for ${inMeldungEn} is ${mib(grenzeBytes)} MB.`,
				`Datei zu groß: Bei ${inMeldung} sind höchstens ${mib(grenzeBytes)} MB erlaubt.`,
			),
			grund: 'zu-gross',
			grenzeBytes,
		}
	}

	/** Art des Uploads aus `?endung=` (neu) oder dem Content-Type (Altweg); bei Fehler ist schon geantwortet. */
	function uploadArt(req: Request, res: Response): DateiArt | null {
		const endung = req.query.endung
		if (endung === undefined) {
			const ext = ENDUNG_FUER_MIME[declaredType(req)]
			const art = ext ? artFuerEndung(ext) : undefined
			if (!art) fehler(res, 415, 'art-nicht-erlaubt', nichtErlaubt())
			return art ?? null
		}
		if (typeof endung !== 'string' || endung === '') {
			fehler(
				res,
				400,
				'endung-ungueltig',
				t('The file ending is missing or not valid.', 'Die Dateiendung fehlt oder ist ungültig.'),
			)
			return null
		}
		const art = artFuerEndung(endung)
		if (!art) {
			fehler(res, 415, 'art-nicht-erlaubt', nichtErlaubt())
			return null
		}
		if (declaredType(req) !== 'application/octet-stream') {
			fehler(
				res,
				415,
				'typ-ungueltig',
				t(
					'The file must be sent as application/octet-stream.',
					'Die Datei muss als application/octet-stream gesendet werden.',
				),
			)
			return null
		}
		return art
	}

	router.post(BOARD_ASSETS_PATH, anmeldung, async (req: Request, res: Response) => {
		// Erst prüfen, dann den Rumpf lesen: kein 50-MB-Upload für Unberechtigte oder falsche Typen.
		const who = member(req)
		if (!who) {
			fehler(res, 401, 'nicht-angemeldet', t('Not signed in', 'Nicht authentifiziert'))
			return
		}
		// Zielraum: ?raum= (genau einmal, gültig) oder der eigene Raum
		const raum = req.query.raum
		if (raum !== undefined && (typeof raum !== 'string' || !isValidCourseId(raum))) {
			fehler(res, 400, 'raum-ungueltig', t('Invalid room', 'Ungültiger Raum'))
			return
		}
		const courseId = raum ?? who.courseId
		if (!isValidCourseId(courseId) || raumRecht(who.user, courseId) !== 'schreiben') {
			fehler(res, 403, 'keine-berechtigung', t('You do not have permission', 'Keine Berechtigung'))
			return
		}
		const art = uploadArt(req, res)
		if (!art) return
		const { grenzeBytes } = GRUPPEN[art.gruppe]
		const declared = Number(req.headers['content-length'] ?? 0)
		if (declared > grenzeBytes) {
			res.status(413).json(zuGross(art))
			return
		}
		const retryAfter = limiter.take(who.user.email) ?? raumLimiter.take(courseId)
		if (retryAfter !== null) {
			log(req).warn({ courseId }, 'Board-Upload: Limit je Nutzer oder Raum erreicht')
			res.setHeader('Retry-After', String(retryAfter))
			fehler(
				res,
				429,
				'zu-viele',
				t(
					`Too many uploads: at most ${uploadLimit.max} in ${Math.round(uploadLimit.windowMs / 60_000)} minutes. Please try again later.`,
					`Zu viele Uploads: höchstens ${uploadLimit.max} in ${Math.round(uploadLimit.windowMs / 60_000)} Minuten. Bitte später erneut versuchen.`,
				),
			)
			return
		}

		const dir = path.join(dataDir, courseId, 'assets')
		let tmp: string | null = null
		/** tmp-Datei wegräumen, dann antworten (kein Rest, wenn der Client direkt nachsieht) */
		const finish = async (status: number, body: object) => {
			if (tmp) await rm(tmp, { force: true })
			tmp = null
			res.status(status).json(body)
		}
		let reservierung = 0
		const falscherInhalt = {
			error: t(
				'The content of the file does not match its ending.',
				'Der Inhalt der Datei passt nicht zu ihrer Endung.',
			),
			grund: 'inhalt-passt-nicht',
		}
		try {
			await mkdir(dir, { recursive: true })
			// Kontingent prüfen und reservieren, je Raum nacheinander. Für die Prüfung wird `reserviert` vor dem Lesen
			// der Ordnergröße gelesen: Was zwischen beiden fertig wird, steht dann im Ordner (höchstens doppelt gezählt,
			// nie fehlend). Eingetragen wird auf den Stand von jetzt, nicht auf den gelesenen: Gibt ein anderer Upload
			// während des Wartens seine Reservierung frei, lebte sie sonst wieder auf und bliebe für immer stehen.
			const groesse = declared > 0 ? declared : grenzeBytes
			const platz = await exklusiv(courseId, async () => {
				const laufend = reserviert.get(courseId) ?? 0
				if ((await usedBytes(dir)) + laufend + groesse > roomQuota) return false
				reserviert.set(courseId, (reserviert.get(courseId) ?? 0) + groesse)
				reservierung = groesse
				return true
			})
			if (!platz) {
				await finish(413, quotaError())
				return
			}
			tmp = path.join(dir, `.upload-${randomBytes(8).toString('hex')}.tmp`)
			let body: Received
			try {
				body = await receiveBody(
					req,
					tmp,
					grenzeBytes,
					art.gruppe === 'text' ? textPruefer() : undefined,
				)
			} catch (err) {
				tmp = null // receiveBody hat aufgeräumt
				if (err instanceof TooLarge) {
					await finish(413, zuGross(art))
					return
				}
				if (err instanceof InhaltFalsch) {
					await finish(415, falscherInhalt)
					return
				}
				throw err
			}
			if (body.bytes === 0) {
				await finish(400, { error: t('Empty file', 'Leere Datei'), grund: 'leer' })
				return
			}
			if (art.gruppe !== 'text' && !kopfPasst(art, body.head)) {
				await finish(415, falscherInhalt)
				return
			}
			const file = `${body.sha256}.${art.speicherEndung}`
			const target = path.join(dir, file)
			if (await exists(target)) {
				// gleiche Datei schon da: kostet kein Kontingent; Zeitstempel neu, damit sie nicht als alt aufgeräumt wird
				const now = new Date()
				await utimes(target, now, now)
			} else {
				await rename(tmp, target)
				tmp = null
			}
			log(req).info(
				{ courseId, file, bytes: body.bytes, endung: art.speicherEndung },
				'Board-Asset gespeichert',
			)
			await finish(201, { url: `${BOARD_ASSETS_PATH}/${courseId}/${file}`, bytes: body.bytes })
		} catch (err) {
			log(req).error({ err, courseId }, 'Board-Asset konnte nicht gespeichert werden')
			if (tmp) await rm(tmp, { force: true }).catch(() => {})
			if (!res.headersSent) fehler(res, 500, 'fehler', 'Speichern fehlgeschlagen')
		} finally {
			if (reservierung > 0) {
				const rest = (reserviert.get(courseId) ?? 0) - reservierung
				if (rest > 0) reserviert.set(courseId, rest)
				else reserviert.delete(courseId)
			}
		}
	})

	router.get(
		`${BOARD_ASSETS_PATH}/:courseId/:file`,
		// zuerst: auch 400, 401, 403 und 404 tragen die Sicherheitskopfzeilen
		sicherheitskopf,
		anmeldung,
		(req: Request, res: Response) => {
			const courseId = String(req.params.courseId)
			const file = String(req.params.file)
			if (!isValidCourseId(courseId) || !FILE_PATTERN.test(file)) {
				fehler(res, 400, 'pfad-ungueltig', t('Invalid path', 'Ungültiger Pfad'))
				return
			}
			const download = req.query.download
			if (download !== undefined && typeof download !== 'string') {
				fehler(
					res,
					400,
					'download-ungueltig',
					t('Invalid download name', 'Ungültiger Download-Name'),
				)
				return
			}
			const who = member(req)
			if (!who) {
				fehler(res, 401, 'nicht-angemeldet', t('Not signed in', 'Nicht authentifiziert'))
				return
			}
			if (!raumRecht(who.user, courseId)) {
				fehler(
					res,
					403,
					'keine-berechtigung',
					t('You do not have permission', 'Keine Berechtigung'),
				)
				return
			}
			const full = path.join(dataDir, courseId, 'assets', file)
			const art = artFuerSpeicherEndung(path.extname(file).slice(1))
			if (!full.startsWith(dataDir + path.sep) || !art) {
				fehler(res, 400, 'pfad-ungueltig', t('Invalid path', 'Ungültiger Pfad'))
				return
			}
			const headers: Record<string, string> = {
				'Content-Type': art.contentType,
				// inhaltsadressiert: ändert sich nie, aber nur für angemeldete Raum-Mitglieder
				'Cache-Control': 'private, max-age=31536000, immutable',
			}
			if (download !== undefined) {
				headers['Content-Disposition'] = anhangKopf(
					downloadName(download, art.speicherEndung, currentLanguage()),
				)
			} else if (art.anhang) {
				headers['Content-Disposition'] = 'attachment'
			}
			// Mit `root`: send prüft Punkt-Dateien nur im Teil unterhalb davon (der Datenordner selbst darf unter
			// einem Punkt-Ordner liegen, z. B. in einem Git-Worktree).
			res.sendFile(file, { root: path.dirname(full), headers }, (err) => {
				if (!err || res.headersSent) return
				// send meldet z. B. 416 (Range) oder 412 (If-Match) nach dem Setzen der Kopfzeilen: Status übernehmen,
				// Kopfzeilen der Datei weg, nichts zwischenspeichern
				const status = (err as { status?: number }).status
				const fehlerStatus =
					typeof status === 'number' && status >= 400 && status < 600 ? status : 404
				for (const name of [
					'Content-Type',
					'Cache-Control',
					'Content-Disposition',
					'Content-Range',
				]) {
					res.removeHeader(name)
				}
				res.setHeader('Cache-Control', 'no-store')
				if (fehlerStatus === 404)
					fehler(res, 404, 'nicht-gefunden', t('Not found', 'Nicht gefunden'))
				else
					fehler(
						res,
						fehlerStatus,
						'anfrage-nicht-erfuellbar',
						t('Range not satisfiable', 'Anfrage nicht erfüllbar'),
					)
			})
		},
	)

	return router
}
