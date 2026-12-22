/**
 * server/openapi/registry.ts — OpenAPI-Registry mit allen HTTP-Routen.
 *
 * Registriert alle öffentlichen HTTP-Endpunkte des Boardwalk-Servers.
 * Importiert Zod-Schemas aus schemas.ts.
 */

import { z } from 'zod'
import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi'
import {
	ApiCourse,
	ApiCoursesResponse,
	CourseDraftResponse,
	CourseErrorResponse,
	CreateCourseRequest,
	PatchCourseRequest,
	PublishCourseRequest,
	PublishCourseResponse,
	SetCurrentRequest,
	ApiKeysListResponse,
	AuthStatusResponse,
	BoardAssetEndung,
	BoardAssetError,
	BoardAssetUploadResponse,
	BoardModul,
	BoardResetAllResponse,
	BoardResetResponse,
	CreateApiKeyRequest,
	CreateApiKeyResponse,
	CreateKursBoardRequest,
	DeleteKursBoardRequest,
	DeleteKursBoardResponse,
	CreateKursBoardResponse,
	CreateUserRequest,
	CreateUserResponse,
	ErrorResponse,
	GruppeInfoResponse,
	GruppeJoinRequest,
	KursBoardFeldError,
	KursBoardLinkResponse,
	KursBoardSlidesResponse,
	KursBoardsListResponse,
	LeitfadenResponse,
	MeResponse,
	OkResponse,
	PatchUserRequest,
	SuccessResponse,
	UsersListResponse,
	WhoamiResponse,
	WsTokenResponse,
} from './schemas.js'

export const registry = new OpenAPIRegistry()

// ---------------------------------------------------------------------------
// Security-Schemes
// ---------------------------------------------------------------------------

registry.registerComponent('securitySchemes', 'bearerAuth', {
	type: 'http',
	scheme: 'bearer',
	bearerFormat: 'HMAC-SHA256 session token',
	description: 'Session-Token aus dem Cookie oder Authorization-Header. Format: `Bearer <token>`',
})

registry.registerComponent('securitySchemes', 'cookieAuth', {
	type: 'apiKey',
	in: 'cookie',
	name: 'session',
	description:
		'URL-enkodiertes Session-Token im `session`-Cookie (30 Tage gültig, HttpOnly: per Skript nicht lesbar)',
})

registry.registerComponent('securitySchemes', 'apiKeyAuth', {
	type: 'http',
	scheme: 'bearer',
	bearerFormat: 'bw_<8 Hex>_<Geheimnis>',
	description:
		'API-Schlüssel für Maschinen im Header `Authorization: Bearer bw_…`. Nur dort, nie in der Adresse (400) und nie in einem Cookie; nur an Routen, die ihn ausdrücklich nennen.',
})

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

// Tags werden in der Generator-Konfiguration definiert.

// ---------------------------------------------------------------------------
// Hilfsfunktion: Auth-Security
// ---------------------------------------------------------------------------

/** Typisiert (SecurityRequirementObject[]), sonst passt der Literaltyp nicht zu `registerPath`. */
const bearerOrCookie: Record<string, string[]>[] = [{ bearerAuth: [] }, { cookieAuth: [] }]

// ---------------------------------------------------------------------------
// GET / — Health Check
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/',
	summary: 'Health-Check',
	description: 'Gibt einen einfachen Text-String zurück um zu prüfen ob der Server läuft.',
	tags: ['health'],
	responses: {
		200: {
			description: 'Server läuft',
			content: {
				'text/plain': {
					schema: z.string().openapi({ example: 'boardwalk sync server' }),
				},
			},
		},
	},
})

// ---------------------------------------------------------------------------
// POST /board/assets — Datei fürs eigene Board hochladen
// ---------------------------------------------------------------------------

const assetBody = z.string().openapi({ type: 'string', format: 'binary' })
const boardSecurity = bearerOrCookie
const assetFehler = (description: string) => ({
	description,
	content: { 'application/json': { schema: BoardAssetError } },
})

registry.registerPath({
	method: 'post',
	path: '/board/assets',
	summary: 'Datei fürs Board hochladen',
	description:
		'Speichert die Datei im Raum des Nutzers (courseId aus users.json bzw. Kurs-Board des Gasts) unter `server/data/board/<courseId>/assets/<sha256>.<ext>`. Mit `?raum=` (Vorlage `vorlage` oder ein Kurs-Board `k-…`) geht der Upload in diesen Raum, wenn das Konto dort schreiben darf (dieselbe Prüfung wie beim Board-Sync, `raumRecht`), sonst 403. Die Art steht in `?endung=` (Dateiname und MIME-Typ des Browsers sind unzuverlässig, der Dateiname geht nicht an den Server), der Rumpf ist die Datei roh als `application/octet-stream`. Der Inhalt muss zur Endung passen (erste Bytes bei Bild, PDF, Video, Office; gültiges UTF-8 ohne NUL bei Text). Grenzen je Gruppe: Bilder und PDF 20 MB, Videos (mp4, webm, mov) 50 MB, Text und Code 5 MB, Office (docx, xlsx, pptx) 20 MB; dazu 30 Uploads je Nutzer in 10 Minuten und 500 MB Dateien je Raum. Alle Rollen dürfen hochladen, wenn sie in den Raum schreiben dürfen (auch PDFs, auch Gäste über den Gruppenlink). Altweg ohne `endung` (nicht neu geladene Tabs): Content-Type `image/png`, `image/jpeg`, `image/gif`, `image/webp` oder `application/pdf`. Dateien ohne Verweis im Board werden nach 24 h gelöscht. Fehler tragen `grund`.',
	tags: ['board'],
	security: boardSecurity,
	request: {
		query: z.object({
			endung: BoardAssetEndung.optional().openapi({
				description:
					'Art der Datei (Groß/Klein egal, genau einmal). Fehlt sie, gilt der Altweg über den Content-Type.',
				example: 'xlsx',
			}),
			raum: z.string().optional().openapi({
				description:
					'Zielraum (genau einmal angeben): `vorlage` oder ein Kurs-Board `k-…`; ohne Angabe der eigene Raum',
				example: 'k-2026-11-19-demo-3f9a1c',
			}),
		}),
		body: {
			required: true,
			content: {
				'application/octet-stream': { schema: assetBody },
				'image/png': { schema: assetBody },
				'image/jpeg': { schema: assetBody },
				'image/gif': { schema: assetBody },
				'image/webp': { schema: assetBody },
				'application/pdf': { schema: assetBody },
			},
		},
	},
	responses: {
		201: {
			description: 'Gespeichert (gleicher Inhalt ergibt dieselbe URL)',
			content: { 'application/json': { schema: BoardAssetUploadResponse } },
		},
		400: assetFehler(
			'Leere Datei (`leer`), ungültige `endung` (`endung-ungueltig`) oder ungültiger `raum` (`raum-ungueltig`)',
		),
		401: assetFehler('Nicht authentifiziert (`nicht-angemeldet`)'),
		403: assetFehler(
			'Keine Berechtigung (`keine-berechtigung`): `raum` ist ein Raum, in den das Konto nicht schreiben darf',
		),
		413: assetFehler(
			'Datei größer als die Grenze ihrer Gruppe (`zu-gross`) oder Speicherplatz des Raums (500 MB) erschöpft (`raum-voll`); `grenzeBytes` nennt die Grenze',
		),
		415: assetFehler(
			'Art nicht erlaubt (`art-nicht-erlaubt`), Content-Type nicht `application/octet-stream` (`typ-ungueltig`) oder Inhalt passt nicht zur Endung (`inhalt-passt-nicht`)',
		),
		429: {
			description:
				'Mehr als 30 Uploads in 10 Minuten (`zu-viele`); `Retry-After` nennt die Sekunden bis zum nächsten Versuch',
			content: { 'application/json': { schema: BoardAssetError } },
		},
		500: assetFehler('Speichern fehlgeschlagen (`fehler`)'),
	},
})

// ---------------------------------------------------------------------------
// GET /board/assets/:courseId/:file — Board-Asset abrufen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/board/assets/{courseId}/{file}',
	summary: 'Datei des Boards abrufen oder herunterladen',
	description:
		"Liefert eine hochgeladene Datei mit festem Content-Type aus der Art-Tabelle (`server/board/datei-arten.ts`), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'` und `Cache-Control: private, max-age=31536000, immutable`. Text und Code kommen als `text/plain; charset=utf-8`, Office als `application/octet-stream`, beide immer als Anhang (`Content-Disposition: attachment`), nie als HTML oder SVG. Bild, PDF und Video haben ohne `download` keine `Content-Disposition` (Anzeige auf dem Board). Mit `?download=<Name>` kommt jede Datei als Anhang unter dem bereinigten Namen (`filename` ASCII-Ersatz, `filename*` UTF-8; Endung der Ablage erzwungen). `Range`-Anfragen werden mit 206 und `Content-Range` beantwortet (Spulen im Video). Nur für Mitglieder des Raums. Fehler tragen `grund`.",
	tags: ['board'],
	security: boardSecurity,
	request: {
		params: z.object({
			courseId: z.string().openapi({ example: '2026-04-20' }),
			file: z.string().openapi({
				description:
					'SHA-256 des Inhalts plus Endung der Ablage (png, jpg, gif, webp, pdf, mp4, webm, mov, txt, md, csv, json, html, htm, css, js, ts, py, xml, yaml, yml, sql, svg, docx, xlsx, pptx)',
				example: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.png',
			}),
		}),
		query: z.object({
			download: z.string().optional().openapi({
				description:
					'Name für den Download (Anzeigename, wird bereinigt; genau einmal). Leer ergibt einen Standardnamen wie `Bild.png`.',
				example: 'Auswertung Q3.xlsx',
			}),
		}),
	},
	responses: {
		200: {
			description: 'Die Datei (206 bei `Range`)',
			content: {
				'image/png': { schema: assetBody },
				'image/jpeg': { schema: assetBody },
				'image/gif': { schema: assetBody },
				'image/webp': { schema: assetBody },
				'application/pdf': { schema: assetBody },
				'video/mp4': { schema: assetBody },
				'video/webm': { schema: assetBody },
				'text/plain': { schema: assetBody },
				'application/octet-stream': { schema: assetBody },
			},
		},
		400: assetFehler(
			'Ungültiger Raum oder Dateiname (`pfad-ungueltig`) oder mehrfacher `download` (`download-ungueltig`)',
		),
		401: assetFehler('Nicht authentifiziert (`nicht-angemeldet`)'),
		403: assetFehler('Fremder Raum (`keine-berechtigung`)'),
		404: assetFehler('Nicht gefunden (`nicht-gefunden`)'),
	},
})

// ---------------------------------------------------------------------------
// GET /board/inhalt/:stand/* — eingefrorener Folienstand eines Kurs-Boards
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/board/inhalt/{stand}/{pfad}',
	summary: 'Datei eines eingefrorenen Folienstands abrufen',
	security: boardSecurity,
	description:
		'Liefert Manifest, Folien-HTML, Bilder und weitere Dateien des Stands, den ein Kurs-Board beim Anlegen eingefroren hat (`server/data/inhalte/<stand>/`). Nur mit gültiger Sitzung (Nutzer oder Gast eines Kurs-Boards, Cookie oder Bearer; wie `/board-content/` hinter nginx `auth_request`); der Stand ändert sich nie: `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`. Der Pfad kann mehrere Segmente haben (`manifest.json`, `docs/…`); Verzeichnisse, `..` und Pfade aus dem Stand heraus gibt es nicht.',
	tags: ['board'],
	request: {
		params: z.object({
			stand: z.string().openapi({
				description: 'Folienstand `<modul>@<12 Hex>`',
				example: 'demo@0123456789ab',
			}),
			pfad: z.string().openapi({
				description: 'Dateipfad im Stand, ggf. mit Schrägstrichen',
				example: 'manifest.json',
			}),
		}),
	},
	responses: {
		200: {
			description: 'Die Datei, Content-Type nach Endung',
			content: { 'application/octet-stream': { schema: assetBody } },
		},
		401: {
			description: 'Keine gültige Sitzung',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Stand oder Datei unbekannt, ungültiger Stand oder Pfad',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Auslieferung fehlgeschlagen',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// /board/kurs-boards — Kurs-Boards auflisten, anlegen, Link erneuern, löschen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/board/kurs-boards',
	summary: 'Kurs-Boards auflisten',
	description:
		'Alle Kurs-Boards, eigene zuerst, dann Datum absteigend, dann Name. Je Eintrag der Gruppenlink (`link`), ob das Board vom abfragenden Konto stammt (`eigenes`) und ob es den Link erneuern darf; nie die E-Mail des Erstellers. Nur Trainer/Freelancer (Rolle live aus `users.json`), keine Gäste.',
	tags: ['kurs-boards'],
	security: bearerOrCookie,
	responses: {
		200: {
			description: 'Liste der Kurs-Boards',
			content: { 'application/json': { schema: KursBoardsListResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer/Freelancer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'post',
	path: '/board/kurs-boards',
	summary: 'Kurs-Board anlegen',
	description:
		'Friert den aktuellen Folienstand des Moduls ein, legt einen neuen Raum `k-<datum>-<modul>-<6 Hex>` an, kopiert die Vorlage des Moduls dorthin und trägt das Board mit seinem Gruppenlink ein. Fehlen Dateien in der Vorlage, steht das in `hinweise`, das Board entsteht trotzdem. Scheitert das Eintragen nach der Kopie, wird der kopierte Raumordner wieder entfernt. Nur Trainer/Freelancer.',
	tags: ['kurs-boards'],
	security: bearerOrCookie,
	request: {
		body: {
			required: true,
			content: { 'application/json': { schema: CreateKursBoardRequest } },
		},
	},
	responses: {
		201: {
			description: 'Kurs-Board angelegt',
			content: { 'application/json': { schema: CreateKursBoardResponse } },
		},
		400: {
			description:
				'Ungültiges Feld; `feld` nennt das erste fehlerhafte (`modul`, `datum`, `trainer`, `gruppe`)',
			content: { 'application/json': { schema: KursBoardFeldError } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer/Freelancer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Kopie der Vorlage oder Anlegen fehlgeschlagen',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		502: {
			description: 'Folien des Moduls konnten nicht eingefroren werden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'post',
	path: '/board/kurs-boards/{id}/link',
	summary: 'Gruppenlink eines Kurs-Boards erneuern',
	description:
		'Erzeugt ein neues Link-Token (Version plus 1); der alte Link und alle Gast-Sitzungen dieses Boards werden ungültig, offene Gast-Verbindungen des Raums werden geschlossen (Staff bleibt verbunden). Trainer immer, Freelancer nur bei selbst angelegten Boards.',
	tags: ['kurs-boards'],
	security: bearerOrCookie,
	request: {
		params: z.object({
			id: z.string().openapi({ example: 'k-2026-11-19-demo-3f9a1c' }),
		}),
	},
	responses: {
		200: {
			description: 'Neuer Link',
			content: { 'application/json': { schema: KursBoardLinkResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (Freelancer bei fremdem Board, Teilnehmer, Gäste)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Kurs-Board nicht gefunden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Link konnte nicht erneuert werden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'post',
	path: '/board/kurs-boards/{id}/slides',
	summary: 'Aktuelle Folien auf ein Kurs-Board übernehmen',
	description:
		'Friert die aktuellen Folien des Kurses ein und zeigt sie auf diesem Board. Link, Notizen und Quiz-Ergebnisse bleiben; Notizen wandern mit ihrer Folie, offene Seiten laden neu. Trainer immer, Freelancer nur bei selbst angelegten Boards.',
	tags: ['kurs-boards'],
	security: bearerOrCookie,
	request: {
		params: z.object({
			id: z.string().openapi({ example: 'k-2026-11-19-demo-3f9a1c' }),
		}),
	},
	responses: {
		200: {
			description: 'Das Board mit seinem Folienstand',
			content: { 'application/json': { schema: KursBoardSlidesResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (Freelancer bei fremdem Board, Teilnehmer, Gäste)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Kurs-Board nicht gefunden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Folien konnten nicht aktualisiert werden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		502: {
			description: 'Folien des Kurses nicht abrufbar',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'delete',
	path: '/board/kurs-boards/{id}',
	summary: 'Kurs-Board löschen',
	description:
		'Löscht ein Kurs-Board endgültig (Notizen, Zeichnungen, Dateien, Quiz-Ergebnisse); nicht rückgängig zu machen. Der Rumpf muss den genauen Namen des Boards tragen. Reihenfolge: Eintrag in `kurs-boards.json` (Gruppenlink und Gast-Sitzungen gelten sofort nicht mehr), offene Verbindungen schließen und Dokumente ohne Zurückschreiben entladen, Raumordner entfernen, eingefrorenen Folienstand entfernen, wenn kein anderes Board ihn braucht. Scheitert das Entfernen der Dateien, bleibt das Board unerreichbar und `dateienEntfernt` ist `false`. Trainer immer, Freelancer nur bei selbst angelegten Boards; Vorlagen lassen sich nicht löschen.',
	tags: ['kurs-boards'],
	security: bearerOrCookie,
	request: {
		params: z.object({
			id: z.string().openapi({ example: 'k-2026-11-19-demo-3f9a1c' }),
		}),
		body: {
			required: true,
			content: { 'application/json': { schema: DeleteKursBoardRequest } },
		},
	},
	responses: {
		200: {
			description: 'Board gelöscht',
			content: { 'application/json': { schema: DeleteKursBoardResponse } },
		},
		400: {
			description:
				'Der Name im Rumpf stimmt nicht mit dem Namen des Boards überein (`feld: "name"`)',
			content: { 'application/json': { schema: KursBoardFeldError } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description:
				'Keine Berechtigung (Freelancer bei fremdem Board, Teilnehmer, Gäste) oder Vorlage',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Kurs-Board nicht gefunden (auch beim zweiten Löschen)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Der Eintrag konnte nicht entfernt werden; das Board bleibt unverändert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// /auth/gruppe/{token} — Gruppenlink eines Kurs-Boards
// ---------------------------------------------------------------------------

const gruppeToken = z.object({
	token: z.string().openapi({
		description: 'Gruppenlink-Token (32 Zeichen, base64url)',
		example: 'k3Jx0aVQm9b1uYcTn5ZpWq8RdLhE2sFo',
	}),
})
const gruppe429 = {
	description:
		'Zu viele Anfragen von dieser IP (ein Rate-Limit für beide Gruppenlink-Routen); `Retry-After` nennt die Sekunden bis zum nächsten Versuch',
	headers: z.object({
		'Retry-After': z
			.string()
			.openapi({ description: 'Sekunden bis zum nächsten Versuch', example: '42' }),
	}),
	content: { 'application/json': { schema: ErrorResponse } },
}

registry.registerPath({
	method: 'get',
	path: '/auth/gruppe/{token}',
	summary: 'Gruppenlink eines Kurs-Boards prüfen',
	description:
		'Öffentlich, Rate-Limit je IP. Liefert Name und Modul des Boards und ob die Sitzung der Anfrage schon dazugehört (Staff, Gast dieser Link-Version oder eingeladener Teilnehmer dieses Boards). Unbekannte und falsch geformte Token geben dieselbe 404-Antwort. Setzt keine Sitzung.',
	tags: ['auth'],
	request: { params: gruppeToken },
	responses: {
		200: {
			description: 'Board des Gruppenlinks',
			content: { 'application/json': { schema: GruppeInfoResponse } },
		},
		404: {
			description: 'Gruppenlink unbekannt (oder erneuert)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		429: gruppe429,
	},
})

registry.registerPath({
	method: 'post',
	path: '/auth/gruppe/{token}',
	summary: 'Einem Kurs-Board als Gast beitreten',
	description:
		'Öffentlich, Rate-Limit je IP. Legt eine Gast-Sitzung für dieses Board an (Rolle `teilnehmer`, Name aus dem Rumpf, kein Eintrag in `users.json`) und setzt den `session`-Cookie (30 Tage). Jeder Beitritt gibt eine neue Kennung. Nur von der eigenen Seite: Sendet der Browser `Sec-Fetch-Site`, muss es `same-origin` sein, sonst muss ein vorhandener `Origin` zum Host passen (Schutz vor Login-CSRF); curl ohne beide Header ist erlaubt. Eine Staff-Sitzung bleibt unberührt (409). Ein erneuerter Link macht alle Gast-Sitzungen ungültig.',
	tags: ['auth'],
	request: {
		params: gruppeToken,
		body: {
			required: true,
			content: { 'application/json': { schema: GruppeJoinRequest } },
		},
	},
	responses: {
		200: {
			description: 'Beigetreten, Session-Cookie gesetzt',
			headers: z.object({
				'Set-Cookie': z.string().openapi({
					description: '`session=<Token>; SameSite=Lax; Path=/; Max-Age=2592000`',
				}),
			}),
			content: { 'application/json': { schema: OkResponse } },
		},
		400: {
			description: 'Name fehlt oder ist ungültig (1 bis 40 Zeichen, ohne Steuerzeichen)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Beitritt nicht von der eigenen Seite; es wird kein Cookie gesetzt',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Gruppenlink unbekannt (oder erneuert)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		409: {
			description: 'Die Sitzung gehört einem Trainer oder Freelancer; sie bleibt bestehen',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		429: gruppe429,
	},
})

// ---------------------------------------------------------------------------
// GET /board/leitfaden/{modul} — Trainer-Leitfaden je Folie
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/board/leitfaden/{modul}',
	summary: 'Trainer-Leitfaden je Folie',
	description:
		'Ablauf und Hinweise für Trainer und Freelancer zu jeder Folie des Moduls, erzeugt vom Content-Import aus der Leitfaden-Quelle des Kurses (nach `server/board-content/<modul>/leitfaden.json`, nie unter `public/`). Das Board lädt ihn erst beim ersten Öffnen des Leitfaden-Panels. Rolle live aus `users.json`. Nur Trainer/Freelancer.',
	tags: ['board'],
	security: boardSecurity,
	request: {
		params: z.object({
			modul: z.string().openapi({ example: 'demo' }),
		}),
	},
	responses: {
		200: {
			description: 'Leitfaden des Moduls (`Cache-Control: private, no-cache`)',
			content: { 'application/json': { schema: LeitfadenResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer/Freelancer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Kein Leitfaden für dieses Modul',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /board/time: Serverzeit für den Uhrversatz der Clients (Timer)
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/board/time',
	summary: 'Serverzeit',
	description:
		'`Date.now()` des Servers. Jeder Client misst damit seinen Uhrversatz (halbe Antwortzeit als Laufzeit, `src/board/sync/server-clock.ts`), denn der Timer im Kurs-Dokument führt `endsAt` und `alarmAt` in Serverzeit. Ohne Anmeldung, die Antwort enthält nur die Uhrzeit.',
	tags: ['board'],
	responses: {
		200: {
			description: 'Serverzeit in Unix-Millisekunden (`Cache-Control: no-store`)',
			content: {
				'application/json': {
					schema: z.object({ now: z.number().int().openapi({ example: 1794560400000 }) }),
				},
			},
		},
	},
})

// ---------------------------------------------------------------------------
// POST /board/rooms/reset-all — alle Räume des eigenen Boards zurücksetzen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'post',
	path: '/board/rooms/reset-all',
	summary: 'Alle Räume des Boards zurücksetzen',
	description:
		'Wie `POST /board/rooms/{courseId}/reset` für jedes Board mit Dokumenten (jeder Raum, jedes Modul). Fehler einzelner Boards stehen in `errors`, die übrigen werden trotzdem zurückgesetzt. Die Vorlage und die Kurs-Boards (`vorlage`, `k-…`) werden übersprungen. Läuft auch im 3-Wochen-Cron. Nur Trainer.',
	tags: ['rooms'],
	security: boardSecurity,
	responses: {
		200: {
			description: 'Ergebnis je Board',
			content: { 'application/json': { schema: BoardResetAllResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Reset fehlgeschlagen',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// POST /board/rooms/:courseId/reset — Raum des eigenen Boards zurücksetzen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'post',
	path: '/board/rooms/{courseId}/reset',
	summary: 'Board eines Raums zurücksetzen (neue Generation)',
	description:
		'Ein Board ist (Raum, Modul); `?modul=` wählt es, ohne Angabe der Standardkurs des Kursindex. Archiviert das Arbeitsdokument der aktuellen Generation nach `server/data/board/<courseId>/backups/` (andere Module: `<courseId>/<modul>/backups/`), zählt `kurs.session.arbeitGeneration` dieses Boards hoch (auch für nicht geladene Boards), schließt die Verbindungen zur alten Generation und entfernt Bilder/PDFs des Raums, auf die kein Board des Raums mehr verweist. Verbundene Clients wechseln auf ein leeres Board; andere Boards des Raums bleiben unberührt. Der Kurs-Zustand (ausgeblendete Folien, Timer) bleibt. Nur Trainer. Die Vorlage und Kurs-Boards (`vorlage`, `k-…`) werden nie zurückgesetzt (409).',
	tags: ['rooms'],
	security: boardSecurity,
	request: {
		params: z.object({
			courseId: z.string().openapi({ example: '001' }),
		}),
		query: z.object({
			modul: BoardModul.optional().openapi({
				description: 'Modul des Boards; ohne Angabe der Standardkurs des Kursindex',
				example: 'demo',
			}),
		}),
	},
	responses: {
		200: {
			description: 'Reset erfolgreich',
			content: { 'application/json': { schema: BoardResetResponse } },
		},
		400: {
			description: 'Ungültige courseId oder ungültiges Modul',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Board (Raum, Modul) hat keine Daten',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		409: {
			description: 'Vorlage und Kurs-Boards bleiben dauerhaft und werden nicht zurückgesetzt',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		500: {
			description: 'Reset fehlgeschlagen',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /auth/invite — Einladungslink annehmen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/auth/invite',
	summary: 'Einladungslink annehmen und Session erstellen',
	description:
		'Validiert das Invite-Token, setzt einen Session-Cookie (30 Tage) und leitet zum Board weiter. Der Link ist bis `inviteExpiresAt` beliebig oft nutzbar (Standard 14 Tage ab Ausstellung, `INVITE_TTL_DAYS`). Nur als Top-Level-Navigation (Klick auf den Link): Sendet der Browser Fetch-Metadaten, muss `Sec-Fetch-Dest` `document` und `Sec-Fetch-Mode` `navigate` sein; Einbindung als Bild, per fetch oder im iframe wird ohne Cookie mit 403 abgewiesen (Schutz vor Login-CSRF). Ohne diese Header (ältere Browser, curl) gilt der Aufruf als Navigation. Ist eine gültige Sitzung eines anderen Kontos (oder eines Gasts) angemeldet, wird sie nicht ersetzt: Antwort 200 mit einer kleinen HTML-Seite (ohne Token), die sagt, wer angemeldet ist, mit den Wegen „Zum Board“ und „Zum anderen Konto wechseln“ (`POST` an dieselbe Adresse). Jede Antwort trägt `Referrer-Policy: no-referrer`.',
	tags: ['auth'],
	request: {
		query: z.object({
			token: z.string().openapi({
				description: 'Invite-Token aus dem Einladungslink',
				example: 'abc123def456',
			}),
			next: z.enum(['/', '/neu']).optional().openapi({
				description:
					'Ziel nach dem Login: `/` (altes Board) oder `/neu` (neues Board). Andere Werte werden ignoriert. Ohne Angabe gilt die Server-Einstellung `INVITE_REDIRECT`, sonst `/`.',
				example: '/neu',
			}),
		}),
	},
	responses: {
		200: {
			description:
				'Ein anderes Konto ist angemeldet: Seite mit der Wahl, kein Cookie (`Cache-Control: no-store`)',
			content: { 'text/html': { schema: z.string() } },
		},
		302: {
			description:
				'Weiterleitung zum Board (`next` bzw. `INVITE_REDIRECT`, sonst `/`) mit gesetztem Session-Cookie',
		},
		400: {
			description: 'Ungültiger oder fehlender Token',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description:
				'Keine Top-Level-Navigation (z. B. `<img>`, fetch, iframe); es wird kein Cookie gesetzt',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		410: {
			description: 'Einladungslink abgelaufen; es wird kein Cookie gesetzt',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'post',
	path: '/auth/invite',
	summary: 'Zum Konto eines Einladungslinks wechseln',
	description:
		'Formular der Seite von `GET /auth/invite`, wenn ein anderes Konto angemeldet ist: meldet mit dem Invite-Token aus der Adresse an (Cookie wie beim Einladungslink) und leitet mit 303 weiter. Nur von der eigenen Seite (`Sec-Fetch-Site: same-origin`, sonst passender `Origin`) und als Navigation, sonst 403 ohne Cookie. `Referrer-Policy: no-referrer`.',
	tags: ['auth'],
	request: {
		query: z.object({
			token: z
				.string()
				.openapi({ description: 'Invite-Token aus dem Einladungslink', example: 'abc123def456' }),
			next: z
				.enum(['/', '/neu'])
				.optional()
				.openapi({ description: 'Ziel nach dem Wechsel, wie bei GET' }),
		}),
	},
	responses: {
		303: { description: 'Weiterleitung zum Board mit gesetztem Session-Cookie des anderen Kontos' },
		400: {
			description: 'Ungültiger oder fehlender Token',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Nicht von der eigenen Seite oder keine Navigation; kein Cookie',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		410: {
			description: 'Einladungslink abgelaufen; kein Cookie',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /auth/status — Auth-Status prüfen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/auth/status',
	summary: 'Authentifizierungs-Status prüfen',
	description:
		'Gibt zurück ob der anfragende Client authentifiziert ist. Liest Token aus Cookie oder Authorization-Header. Name, Rolle, Raum und Modul stammen aus users.json bzw. beim Gast aus dem Kurs-Board, nie aus dem Token; gelöschte Nutzer, beendete Sitzungen (sessionVersion) und Gäste mit erneuertem Gruppenlink gelten als nicht authentifiziert. Für Trainer und Freelancer (Rolle aus users.json) zusätzlich `boards`: alle Module, deren Board sie öffnen dürfen (Menü „Vorlagen“, Kurs-Boards anlegen, im eigenen Raum über `?modul=`). Gäste eines Kurs-Boards (Beitritt über den Gruppenlink) haben keine `email`, dafür `gast: true`. Ist `courseId` ein Kurs-Board (Gast oder eingeladener Teilnehmer), steht `kursBoard: { id, name, stand }` (Name und eingefrorener Folienstand) dabei. Bei gültigem `session`-Cookie wird es mit demselben Token und der Restlaufzeit als HttpOnly neu gesetzt (Übergang für Cookies von vor HttpOnly).',
	tags: ['auth'],
	responses: {
		200: {
			description: 'Auth-Status (immer 200, auch wenn nicht authentifiziert)',
			content: { 'application/json': { schema: AuthStatusResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /auth/ws-token — Token für die Board-Anmeldung
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/auth/ws-token',
	summary: 'Kurzlebiges Token für die Board-Anmeldung (WebSocket)',
	description:
		'Liefert ein WebSocket-Token für die Hocuspocus-Auth-Nachricht an `/board-ws`. Der Board-Client holt es vor jedem Verbindungsaufbau, weil er das HttpOnly-Cookie nicht lesen kann; das gilt für Nutzer und für Gäste eines Kurs-Boards. Zwei Minuten gültig, an das Konto und die sessionVersion gebunden; an HTTP-Routen gilt es nicht. Antwort mit `Cache-Control: no-store`. Anfragen mit fremdem `Origin` bekommen 403.',
	tags: ['auth'],
	// wie bearerOrCookie, als Literal (die Konstante löst hier denselben Typfehler aus wie an den anderen Routen)
	security: [{ bearerAuth: [] }, { cookieAuth: [] }],
	responses: {
		200: {
			description: 'WebSocket-Token',
			content: { 'application/json': { schema: WsTokenResponse } },
		},
		401: {
			description: 'Keine gültige Sitzung',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Anfrage von fremder Herkunft (`Origin` passt nicht zur eigenen Adresse)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /auth/me — Eigene Nutzerdaten
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/auth/me',
	summary: 'Eigene Nutzerdaten abrufen',
	description:
		'Gibt E-Mail, Name, Rolle und Kursmodul des authentifizierten Nutzers zurück, wie sie in users.json stehen. Gäste eines Kurs-Boards bekommen stattdessen `{ name, role, modul, gast: true }` ohne E-Mail.',
	tags: ['auth'],
	security: bearerOrCookie,
	responses: {
		200: {
			description: 'Eigene Nutzerdaten',
			content: { 'application/json': { schema: MeResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /auth/users — Alle Nutzer auflisten
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/auth/users',
	summary: 'Alle Nutzer auflisten',
	description:
		'Gibt alle registrierten Nutzer zurück (ohne Invite-Tokens). Für Trainer und Freelancer.',
	tags: ['auth'],
	security: bearerOrCookie,
	responses: {
		200: {
			description: 'Liste aller Nutzer',
			content: { 'application/json': { schema: UsersListResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// POST /auth/users — Neuen Nutzer anlegen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'post',
	path: '/auth/users',
	summary: 'Neuen Nutzer anlegen',
	description:
		'Erstellt einen neuen Nutzer und gibt einen Einladungslink zurück. Nur für Trainer. Ohne `modul` gilt der Standardkurs des Kursindex. Das Modul gilt je Nutzer: Ein Raum (courseId) kann Nutzer verschiedener Module haben, jedes Modul hat dort sein eigenes Board.',
	tags: ['auth'],
	security: bearerOrCookie,
	request: {
		body: {
			content: { 'application/json': { schema: CreateUserRequest } },
		},
	},
	responses: {
		201: {
			description: 'Nutzer angelegt',
			content: { 'application/json': { schema: CreateUserResponse } },
		},
		400: {
			description: 'Ungültige Eingabe oder E-Mail bereits vorhanden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// PATCH /auth/users/:email — Nutzer-Daten ändern
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'patch',
	path: '/auth/users/{email}',
	summary: 'Nutzer-Daten ändern',
	description:
		'Ändert Rolle, Kurs-ID und/oder Kursmodul eines Nutzers. Trainer können alles ändern, Freelancer nur Kurs-ID und Modul.',
	tags: ['auth'],
	security: bearerOrCookie,
	request: {
		params: z.object({
			email: z
				.string()
				.openapi({ description: 'URL-enkodierte E-Mail-Adresse', example: 'anna%40example.com' }),
		}),
		body: {
			content: { 'application/json': { schema: PatchUserRequest } },
		},
	},
	responses: {
		200: {
			description: 'Änderung erfolgreich',
			content: { 'application/json': { schema: SuccessResponse } },
		},
		400: {
			description: 'Ungültige Eingabe',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Nutzer nicht gefunden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// DELETE /auth/users/:email — Nutzer entfernen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'delete',
	path: '/auth/users/{email}',
	summary: 'Nutzer entfernen',
	description: 'Löscht den Nutzer dauerhaft aus der Datenbank. Nur für Trainer.',
	tags: ['auth'],
	security: bearerOrCookie,
	request: {
		params: z.object({
			email: z
				.string()
				.openapi({ description: 'URL-enkodierte E-Mail-Adresse', example: 'anna%40example.com' }),
		}),
	},
	responses: {
		200: {
			description: 'Nutzer erfolgreich entfernt',
			content: { 'application/json': { schema: SuccessResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Nutzer nicht gefunden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// POST /auth/users/:email/invite — Einladungslink neu ausstellen
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'post',
	path: '/auth/users/{email}/invite',
	summary: 'Einladungslink neu ausstellen',
	description:
		'Erzeugt ein neues Invite-Token mit voller Frist (Standard 14 Tage, `INVITE_TTL_DAYS`). Das alte Token gilt sofort nicht mehr, alle Sitzungen des Nutzers enden (sessionVersion +1). Nur für Trainer (Rolle aus users.json).',
	tags: ['auth'],
	security: bearerOrCookie,
	request: {
		params: z.object({
			email: z
				.string()
				.openapi({ description: 'URL-enkodierte E-Mail-Adresse', example: 'anna%40example.com' }),
		}),
	},
	responses: {
		200: {
			description: 'Neuer Einladungslink',
			content: { 'application/json': { schema: CreateUserResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Nutzer nicht gefunden',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// GET /auth/check: Sitzung gültig? (nginx auth_request vor /board-content/)
// ---------------------------------------------------------------------------

registry.registerPath({
	method: 'get',
	path: '/auth/check',
	summary: 'Sitzung prüfen (für nginx)',
	description:
		'Prüft das Session-Token wie die anderen geschützten Routen (Signatur, Ablauf, sessionVersion) und ob der Nutzer noch in `users.json` steht bzw. der Gruppenlink eines Gasts noch gilt. nginx ruft die Route per `auth_request` vor jeder Datei unter `/board-content/` auf (Manifest, Folien-HTML, Vorschaubilder) und reicht dabei das Cookie weiter; ohne gültige Sitzung liefert nginx die Datei nicht aus. Die Antwort enthält keine Nutzerdaten. Gilt für jede Rolle.',
	tags: ['auth'],
	security: [{ cookieAuth: [] }, { bearerAuth: [] }],
	responses: {
		204: {
			description: 'Sitzung gültig (ohne Inhalt, `Cache-Control: no-store`)',
		},
		401: {
			description:
				'Kein, ungültiges oder abgelaufenes Token, beendete Sitzung, gelöschter Nutzer oder erneuerter Gruppenlink',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// API-Schlüssel für Maschinen: /api/v1/keys, /api/v1/whoami, /api/v1/courses
// ---------------------------------------------------------------------------

const keyRoutesSecurity: Record<string, string[]>[] = [{ cookieAuth: [] }, { bearerAuth: [] }]

registry.registerPath({
	method: 'get',
	path: '/api/v1/keys',
	summary: 'API-Schlüssel auflisten',
	description:
		'Alle API-Schlüssel ohne Geheimnis und ohne Hash. Nur Trainer, mit der Sitzung (Cookie); ein API-Schlüssel selbst wird hier nie angenommen. Schlüssel eines gelöschten oder herabgestuften Kontos stehen mit `status: void` in der Liste.',
	tags: ['api-keys'],
	security: keyRoutesSecurity,
	responses: {
		200: {
			description: 'Liste',
			content: { 'application/json': { schema: ApiKeysListResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung (nur Trainer)',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'post',
	path: '/api/v1/keys',
	summary: 'API-Schlüssel erstellen',
	description:
		'Erstellt einen Schlüssel für das Konto der Sitzung. Nur Trainer, mit der Sitzung (Cookie), Herkunftsprüfung wie bei anderen Schreibzugriffen. Der Schlüssel steht nur in dieser Antwort. Standardlaufzeit 90 Tage, höchstens 365; höchstens 20 gültige Schlüssel je Konto.',
	tags: ['api-keys'],
	security: keyRoutesSecurity,
	request: { body: { content: { 'application/json': { schema: CreateApiKeyRequest } } } },
	responses: {
		201: {
			description: 'Schlüssel erstellt (`Cache-Control: no-store`)',
			content: { 'application/json': { schema: CreateApiKeyResponse } },
		},
		400: {
			description: 'Ungültige Eingabe',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung oder fremde Herkunft',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		409: {
			description: 'Schon 20 gültige Schlüssel',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'delete',
	path: '/api/v1/keys/{id}',
	summary: 'API-Schlüssel widerrufen',
	description:
		'Wirkt ab der nächsten Anfrage mit dem Schlüssel. Jeder Trainer darf jeden Schlüssel widerrufen, auch einen mit `status: void`.',
	tags: ['api-keys'],
	security: keyRoutesSecurity,
	request: { params: z.object({ id: z.string().openapi({ example: '0a1b2c3d' }) }) },
	responses: {
		200: {
			description: 'Widerrufen',
			content: { 'application/json': { schema: SuccessResponse } },
		},
		401: {
			description: 'Nicht authentifiziert',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Keine Berechtigung oder fremde Herkunft',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		404: {
			description: 'Kein solcher Schlüssel',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'get',
	path: '/api/v1/whoami',
	summary: 'Wer bin ich (API-Schlüssel oder Trainer-Sitzung)',
	description:
		'Name, Rolle und Rechte des Schlüssels (bei einer Trainer-Sitzung alle Rechte), ohne E-Mail-Adresse. Das Konto hinter einem Schlüssel wird bei jeder Anfrage geprüft: Es muss noch existieren und Trainer sein, sonst 401. Zu viele Fehlversuche von einer Adresse: 429.',
	tags: ['api-keys'],
	security: [{ apiKeyAuth: [] }, { cookieAuth: [] }],
	responses: {
		200: {
			description: 'Konto und Rechte',
			content: { 'application/json': { schema: WhoamiResponse } },
		},
		401: {
			description: 'Kein gültiger Schlüssel',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Sitzung ohne Trainer-Rolle',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		429: {
			description: 'Zu viele Fehlversuche',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

registry.registerPath({
	method: 'get',
	path: '/api/v1/courses',
	summary: 'Kurse auflisten',
	description:
		'Recht `read`: alle Kurse, mitgelieferte und hochgeladene, mit Herkunft, aktueller Fassung, Fassungsliste und Manifest-Adresse. `uploads` ist false, wenn der Server das Hochladen ausgeschaltet hat.',
	tags: ['api-keys'],
	security: [{ apiKeyAuth: [] }, { cookieAuth: [] }],
	responses: {
		200: { description: 'Kurse', content: { 'application/json': { schema: ApiCoursesResponse } } },
		401: {
			description: 'Kein gültiger Schlüssel',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		403: {
			description: 'Dem Schlüssel fehlt das Recht `read`',
			content: { 'application/json': { schema: ErrorResponse } },
		},
		429: {
			description: 'Zu viele Fehlversuche',
			content: { 'application/json': { schema: ErrorResponse } },
		},
	},
})

// ---------------------------------------------------------------------------
// Kurse hochladen: /api/v1/courses/* (Entwurf, Fassungen, aktuelle Fassung)
// ---------------------------------------------------------------------------

const writeSecurity: Record<string, string[]>[] = [{ apiKeyAuth: [] }, { cookieAuth: [] }]
const idParam = z.object({
	id: z.string().openapi({ description: 'Kennung des hochgeladenen Kurses' }),
})
const courseError = (description: string) => ({
	description,
	content: { 'application/json': { schema: CourseErrorResponse } },
})
const writeErrors = {
	401: courseError('Kein gültiger Schlüssel'),
	403: courseError(
		'Dem Schlüssel fehlt das Recht `content:write`, oder der Server hat das Hochladen ausgeschaltet (`rule: uploads-off`)',
	),
	404: courseError('Kein hochgeladener Kurs mit dieser Kennung'),
	429: courseError(
		'Zu viele Anfragen (600 und 500 MB je Schlüssel in zehn Minuten), mehr als vier gleichzeitige Uploads je Schlüssel (`too-many-uploads`), Warteschlange der Prüfungen voll oder Warteschlange der Veröffentlichungen voll (`publish-queue-full`)',
	),
	503: courseError(
		'`registry-broken`: `courses.json` ist vorhanden, ließ sich aber nicht laden; jeder Schreibzugriff wird verweigert, bis die Datei wiederhergestellt ist',
	),
}

registry.registerPath({
	method: 'post',
	path: '/api/v1/courses',
	summary: 'Hochgeladenen Kurs anlegen',
	description:
		'Recht `content:write`. Legt den Kurs mit leerem Entwurf an. Eine Kennung, die es als mitgelieferten Kurs gibt, ist erlaubt (die hochgeladene Fassung ersetzt ihn, sobald sie aktuell ist).',
	tags: ['courses'],
	security: writeSecurity,
	request: { body: { content: { 'application/json': { schema: CreateCourseRequest } } } },
	responses: {
		201: { description: 'Angelegt', content: { 'application/json': { schema: ApiCourse } } },
		400: courseError('Ungültige Kennung, Name oder Angaben'),
		409: courseError(
			'`course-exists` (Kennung vergeben) oder `courses-limit` (höchstens 100 hochgeladene Kurse je Installation)',
		),
		...writeErrors,
	},
})

registry.registerPath({
	method: 'patch',
	path: '/api/v1/courses/{id}',
	summary: 'Name, Reihenfolge oder Archivierung ändern',
	tags: ['courses'],
	security: writeSecurity,
	request: {
		params: idParam,
		body: { content: { 'application/json': { schema: PatchCourseRequest } } },
	},
	responses: {
		200: { description: 'Geändert', content: { 'application/json': { schema: ApiCourse } } },
		400: courseError('Ungültige Angaben'),
		...writeErrors,
	},
})

registry.registerPath({
	method: 'get',
	path: '/api/v1/courses/{id}/draft',
	summary: 'Entwurf lesen',
	description:
		'Recht `read`: Revision und Hash jeder Datei im Entwurf. Der Push-Befehl lädt nur Dateien hoch, deren Hash abweicht.',
	tags: ['courses'],
	security: writeSecurity,
	request: { params: idParam },
	responses: {
		200: {
			description: 'Entwurf',
			content: { 'application/json': { schema: CourseDraftResponse } },
		},
		401: writeErrors[401],
		403: writeErrors[403],
		404: writeErrors[404],
	},
})

const filePath = z.object({
	id: z.string(),
	path: z.string().openapi({ description: 'Pfad der Datei im Kurs, zum Beispiel `slides/a.html`' }),
})

registry.registerPath({
	method: 'put',
	path: '/api/v1/courses/{id}/draft/files/{path}',
	summary: 'Eine Datei in den Entwurf legen',
	description:
		'Recht `content:write`. Der Körper sind die rohen Bytes der Datei. Sie werden in eine temporäre Datei geschrieben, geprüft (in einem Worker, höchstens 5 s) und erst dann in den Entwurf gelegt; bei einem Befund bleibt der Entwurf unverändert (422 mit `rule`, `file`, `line`, `detail`). Folien werden als Serialisierung des geprüften Baums gespeichert.',
	tags: ['courses'],
	security: writeSecurity,
	request: { params: filePath },
	responses: {
		200: {
			description: 'Gespeichert',
			content: {
				'application/json': {
					schema: z
						.object({
							path: z.string(),
							sha256: z.string(),
							received: z.string(),
							bytes: z.number().int(),
							revision: z.number().int(),
						})
						.openapi('PutDraftFileResponse'),
				},
			},
		},
		409: courseError('Der Kurs ist archiviert'),
		413: courseError('Datei oder Fassung zu groß'),
		422: courseError('Pfad oder Inhalt abgelehnt'),
		...writeErrors,
	},
})

registry.registerPath({
	method: 'delete',
	path: '/api/v1/courses/{id}/draft/files/{path}',
	summary: 'Eine Datei aus dem Entwurf löschen',
	tags: ['courses'],
	security: writeSecurity,
	request: { params: filePath },
	responses: {
		200: {
			description: 'Gelöscht',
			content: {
				'application/json': {
					schema: z
						.object({ path: z.string(), revision: z.number().int() })
						.openapi('DeleteDraftFileResponse'),
				},
			},
		},
		...writeErrors,
	},
})

registry.registerPath({
	method: 'post',
	path: '/api/v1/courses/{id}/publish',
	summary: 'Entwurf als unveränderliche Fassung veröffentlichen',
	description:
		'Recht `content:write`. Prüft den ganzen Entwurf (höchstens 60 s) und legt dann `inhalte/<stand>/` an. Die Fassungskennung deckt das Manifest und alle Dateien ab. Macht die Fassung nur mit `activate: true` aktuell. `removedFrames` nennt Folien, die es in der bisherigen Fassung gab und jetzt nicht mehr; die Veröffentlichung wird dadurch nicht verweigert. Ein Befund (422) veröffentlicht nichts.',
	tags: ['courses'],
	security: writeSecurity,
	request: {
		params: idParam,
		body: { content: { 'application/json': { schema: PublishCourseRequest } } },
	},
	responses: {
		200: {
			description: 'Veröffentlicht',
			content: { 'application/json': { schema: PublishCourseResponse } },
		},
		400: courseError('Ungültige Anfrage'),
		409: courseError(
			'`draft-changed` (andere Revision), `publish-in-progress`, `draft-corrupt` oder `versions-limit` (höchstens 200 Fassungen je Kurs)',
		),
		422: courseError('Befunde der Prüfung (`findings`) oder die Fassung ließ sich nicht aufbauen'),
		...writeErrors,
	},
})

registry.registerPath({
	method: 'delete',
	path: '/api/v1/courses/{id}/versions/{stand}',
	summary: 'Eine Fassung löschen',
	description:
		'Recht `content:write`. Entfernt eine Fassung, die nicht aktuell ist und die kein Kurs-Board verwendet: Eintrag, Ordner `inhalte/<stand>/` und Leitfaden. Sonst 409 mit dem Grund (`version-current`, `version-in-use`).',
	tags: ['courses'],
	security: writeSecurity,
	request: {
		params: z.object({
			id: z.string(),
			stand: z.string().openapi({ description: 'Fassung, `<kurs>@<12 Hex>`' }),
		}),
	},
	responses: {
		200: { description: 'Gelöscht', content: { 'application/json': { schema: ApiCourse } } },
		409: courseError('`version-current`, `version-in-use` oder `publish-in-progress`'),
		...writeErrors,
	},
})

registry.registerPath({
	method: 'put',
	path: '/api/v1/courses/{id}/current',
	summary: 'Aktuelle Fassung setzen oder zurücknehmen',
	description:
		'Recht `content:write`. `stand` einer Fassung dieses Kurses, oder `null` (zurück zur mitgelieferten Fassung). Vorlage und neue Kurs-Boards nehmen danach diese Fassung; bestehende Kurs-Boards behalten ihre Folien. Geht auch mit `BOARD_UPLOADS=off`, damit sich eine schlechte Fassung zurücknehmen lässt.',
	tags: ['courses'],
	security: writeSecurity,
	request: {
		params: idParam,
		body: { content: { 'application/json': { schema: SetCurrentRequest } } },
	},
	responses: {
		200: { description: 'Gesetzt', content: { 'application/json': { schema: ApiCourse } } },
		400: courseError('Ungültige Anfrage'),
		409: courseError('Die Dateien der Fassung fehlen auf dem Server'),
		...writeErrors,
	},
})
