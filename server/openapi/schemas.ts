/**
 * server/openapi/schemas.ts — Wiederverwendbare Zod-Schemas für die OpenAPI-Dokumentation.
 *
 * Jedes Schema registriert sich mit `.openapi('Name')` als benannte Komponente.
 * Diese Datei NICHT im Produktionsbetrieb importieren — nur für Code-Gen.
 */

import { z } from 'zod'
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi'
import { API_SCOPES } from '../api-scopes.js'
import { DATEI_ARTEN } from '../board/datei-arten.js'

extendZodWithOpenApi(z)

// ---------------------------------------------------------------------------
// Grundlegende Typen
// ---------------------------------------------------------------------------

export const UserRole = z.enum(['trainer', 'freelancer', 'teilnehmer']).openapi('UserRole')

export const BoardModul = z
	.string()
	.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
	.openapi('BoardModul', {
		description:
			'Kursmodul (Kurs-ID): eine Kennung aus dem Kursindex des Servers (`server/board-content/courses.json`, den der Content-Import schreibt); `/auth/status` listet sie für Staff unter `boards`. Gilt je Nutzer (ohne Angabe der Standardkurs des Index). Ein Board ist (Raum, Modul): Jeder Raum (courseId) kann für jedes Modul ein eigenes Board haben; Teilnehmer sehen das Board ihres Moduls, Staff wählt im Menü.',
		example: 'demo',
	})

export const BoardInfo = z
	.object({
		modul: BoardModul,
		name: z.string().openapi({ example: 'Boardwalk demo' }),
	})
	.openapi('BoardInfo')

export const User = z
	.object({
		email: z.string().email().openapi({ example: 'anna@example.com' }),
		name: z.string().openapi({ example: 'Anna Müller' }),
		role: UserRole,
		courseId: z.string().openapi({ example: '2026-04-20' }),
		modul: BoardModul,
		inviteToken: z
			.string()
			.openapi({ example: 'abc123def456', description: 'Geheimer Invite-Token' }),
		inviteExpiresAt: z.string().datetime().optional().openapi({
			example: '2026-04-23T10:00:00.000Z',
			description:
				'Ablauf des Einladungslinks (Standard 14 Tage ab Ausstellung, `INVITE_TTL_DAYS`). Bis dahin beliebig oft nutzbar.',
		}),
		createdAt: z.string().datetime().openapi({ example: '2026-04-09T10:00:00.000Z' }),
		sessionVersion: z.number().int().min(0).optional().openapi({
			example: 0,
			description:
				'Steht auch im Session-Token; Hochzählen beendet alle Sitzungen des Nutzers. Fehlt = 0.',
		}),
	})
	.openapi('User')

// Öffentliche User-Ansicht (ohne inviteToken)
export const PublicUser = User.omit({ inviteToken: true }).openapi('PublicUser')

// ---------------------------------------------------------------------------
// Auth-Schemas
// ---------------------------------------------------------------------------

export const KursBoardAnzeige = z
	.object({
		id: z.string().openapi({ example: 'k-2026-11-19-demo-3f9a1c' }),
		name: z.string().openapi({ example: '2026-11-19 Demo Tina Gruppe 1' }),
		stand: z.string().openapi({
			description:
				'Eingefrorener Folienstand `<modul>@<12 Hex>`; die Folien liegen unter `/board/inhalt/<stand>/`',
			example: 'demo@0123456789ab',
		}),
	})
	.openapi('KursBoardAnzeige')

export const AuthStatusResponse = z
	.object({
		authenticated: z.boolean(),
		rootFolder: z.string().nullable().optional().openapi({
			description:
				'Kurs, dessen Boards direkt im Raumordner liegen (zweiteilige Dokumentnamen, `rootFolder` im Kursindex); `null`, wenn kein Kurs das Merkmal hat. Fehlt, wenn nicht angemeldet.',
		}),
		defaultModul: z.string().nullable().optional().openapi({
			description:
				'Standardkurs des Index (`default`, sonst der erste nach `order`); `null` bei leerem Index. Fehlt, wenn nicht angemeldet.',
		}),
		user: z
			.object({
				email: z.string().email().optional().openapi({
					description:
						'Fehlt bei Gästen eines Kurs-Boards (ihre interne Kennung verlässt den Server nicht)',
				}),
				name: z.string(),
				role: UserRole,
				courseId: z.string(),
				modul: BoardModul,
				boards: z.array(BoardInfo).optional().openapi({
					description:
						'Nur für Trainer und Freelancer: alle Module, deren Board sie öffnen dürfen (Menü „Vorlagen“, Kurs-Boards anlegen, im eigenen Raum über `?modul=`)',
				}),
			})
			.optional(),
	})
	.openapi('AuthStatusResponse')

export const WsTokenResponse = z
	.object({
		token: z.string().openapi({
			description:
				'WebSocket-Token für die Hocuspocus-Auth-Nachricht an `/board-ws`; zwei Minuten gültig, an Nutzer und sessionVersion gebunden, an HTTP-Routen ungültig',
		}),
	})
	.openapi('WsTokenResponse')

export const MeResponse = z
	.object({
		email: z
			.string()
			.email()
			.optional()
			.openapi({ description: 'Fehlt bei Gästen eines Kurs-Boards' }),
		name: z.string(),
		role: UserRole,
		modul: BoardModul,
		gast: z.literal(true).optional().openapi({ description: 'Nur bei Gästen eines Kurs-Boards' }),
	})
	.openapi('MeResponse')

export const UsersListResponse = z
	.object({
		users: z.array(PublicUser),
	})
	.openapi('UsersListResponse')

export const CreateUserRequest = z
	.object({
		email: z.string().email().openapi({ example: 'anna@example.com' }),
		name: z.string().openapi({ example: 'Anna Müller' }),
		role: UserRole,
		courseId: z.string().optional().openapi({ example: '2026-04-20' }),
		modul: BoardModul.optional(),
	})
	.openapi('CreateUserRequest')

export const CreateUserResponse = z
	.object({
		user: PublicUser,
		inviteUrl: z.string().openapi({ example: '/auth/invite?token=abc123' }),
	})
	.openapi('CreateUserResponse')

export const PatchUserRequest = z
	.object({
		role: UserRole.optional(),
		courseId: z.string().optional().openapi({ example: '2026-04-20' }),
		modul: BoardModul.optional(),
	})
	.openapi('PatchUserRequest')

export const SuccessResponse = z
	.object({
		success: z.boolean(),
	})
	.openapi('SuccessResponse')

// ---------------------------------------------------------------------------
// Fehler-Schema
// ---------------------------------------------------------------------------

export const ErrorResponse = z
	.object({
		error: z.string(),
	})
	.openapi('ErrorResponse')

// ---------------------------------------------------------------------------
// Board-Assets (eigenes Board, server/board/assets.ts)
// ---------------------------------------------------------------------------

export const BoardAssetUploadResponse = z
	.object({
		url: z.string().openapi({
			description: 'Relative URL des gespeicherten Assets (inhaltsadressiert, SHA-256 des Inhalts)',
			example:
				'/board/assets/2026-04-20/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.png',
		}),
		bytes: z.number().int().openapi({
			description: 'Größe der abgelegten Datei in Bytes',
			example: 48213,
		}),
	})
	.openapi('BoardAssetUploadResponse')

/** Alle Endungen, die der Upload annimmt (Quelle: server/board/datei-arten.ts). */
export const BoardAssetEndung = z
	.enum(DATEI_ARTEN.map((a) => a.endung) as [string, ...string[]])
	.openapi('BoardAssetEndung')

export const BoardAssetError = z
	.object({
		error: z.string().openapi({ description: 'Meldung für Menschen, deutsch' }),
		grund: z
			.enum([
				'raum-ungueltig',
				'endung-ungueltig',
				'leer',
				'nicht-angemeldet',
				'keine-berechtigung',
				'zu-gross',
				'raum-voll',
				'art-nicht-erlaubt',
				'typ-ungueltig',
				'inhalt-passt-nicht',
				'zu-viele',
				'fehler',
				'pfad-ungueltig',
				'download-ungueltig',
				'nicht-gefunden',
			])
			.openapi({
				description:
					'Maschinenlesbarer Grund. Upload: raum-ungueltig, endung-ungueltig, leer (400); nicht-angemeldet (401); keine-berechtigung (403); zu-gross, raum-voll (413); art-nicht-erlaubt, typ-ungueltig, inhalt-passt-nicht (415); zu-viele (429); fehler (500). Abruf: pfad-ungueltig, download-ungueltig (400); nicht-angemeldet (401); keine-berechtigung (403); nicht-gefunden (404).',
			}),
		grenzeBytes: z.number().int().optional().openapi({
			description:
				'Bei 413: die überschrittene Grenze in Bytes (Gruppe der Datei bzw. Kontingent des Raums)',
		}),
	})
	.openapi('BoardAssetError')

// ---------------------------------------------------------------------------
// Trainer-Leitfaden (eigenes Board, server/board/leitfaden.ts; Typ LeitfadenDatei in src/board/content/types.ts)
// ---------------------------------------------------------------------------

export const LeitfadenAngabe = z
	.object({
		label: z.string().openapi({ example: 'Dauer' }),
		wert: z.string().optional().openapi({ example: '~3 Min.' }),
		zusatz: z.string().optional().openapi({ example: 'vor 13:00' }),
		vorschlag: z.boolean().openapi({ description: 'Im Handbuch mit „· Vorschlag“ gekennzeichnet' }),
	})
	.openapi('LeitfadenAngabe')

export const LeitfadenFolie = z
	.object({
		frameId: z.string().openapi({
			description: '`ContentFrame.id` im Manifest',
			example: 'frame:3458764678670236994',
		}),
		folie: z.string().openapi({ example: 'tag01/05-checkin' }),
		gruppe: z.string().openapi({ example: 'tag01' }),
		nr: z.string().openapi({ description: 'Nummer im Kurstag laut Handbuch', example: '5' }),
		titel: z.string().openapi({ example: 'Check-In' }),
		format: z.string().openapi({ example: 'Übung + Plenum' }),
		angaben: z.array(LeitfadenAngabe).openapi({
			description: 'Zeit- und Ablaufangaben aus dem Kopf des Handbuchs (Dauer, Übung ab 14:00 …)',
		}),
		html: z.string().openapi({
			description:
				'Bereinigtes HTML (Allowlist: h2–h6, p, ul, ol, li, strong, em, code, a mit http(s), span.lf-marke, span.lf-leise)',
			example: '<h3>Ziel / Kernbotschaft</h3>\n<p>Jede Person notiert eine Aufgabe …</p>',
		}),
	})
	.openapi('LeitfadenFolie')

export const LeitfadenResponse = z
	.object({
		version: z.literal(2),
		modul: z.string().openapi({ example: 'demo' }),
		quelle: z.object({
			repo: z.string().openapi({ example: 'course-materials' }),
			commit: z.string(),
			handbuch: z.string().openapi({
				description: 'Ordner des Trainerhandbuchs relativ zur Quelle',
				example: 'build/demo',
			}),
			importiertAm: z.string().openapi({ example: '2026-10-15T09:00:00.000Z' }),
			dateien: z.record(z.string(), z.string()).openapi({
				description: 'Je Kapiteldatei SHA-256 über den extrahierten Inhalt',
				example: { 'tag01.html': '1429fde8…' },
			}),
		}),
		folien: z.array(LeitfadenFolie).openapi({ description: 'In Kursreihenfolge' }),
	})
	.openapi('LeitfadenResponse')

// ---------------------------------------------------------------------------
// Board-Reset (eigenes Board, server/board/generations.ts)
// ---------------------------------------------------------------------------

export const BoardResetResult = z
	.object({
		courseId: z.string().openapi({ example: '001' }),
		modul: BoardModul,
		previousGeneration: z.number().int().openapi({ example: 0 }),
		generation: z.number().int().openapi({
			description:
				'Neue Generation; Arbeitsdokument heißt jetzt `<courseId>/arbeit@<generation>` (andere Module: `<courseId>/<modul>/arbeit@<generation>`)',
			example: 1,
		}),
		archiveFile: z.string().nullable().openapi({
			description:
				'Archiv der alten Generation relativ zu server/data/board (andere Module: `<courseId>/<modul>/backups/…`), `null` wenn sie leer war',
			example: '001/backups/arbeit-2026-10-14T06-00-00-000Z.bin',
		}),
		closedConnections: z.number().int().openapi({
			description:
				'Verbindungen zur alten Generation, die der Server schließen musste (verbundene Clients wechseln meist vorher selbst)',
		}),
		removedAssets: z.number().int().openapi({ description: 'Entfernte Bilder/PDFs ohne Verweis' }),
	})
	.openapi('BoardResetResult')

export const BoardResetResponse = BoardResetResult.extend({ success: z.boolean() }).openapi(
	'BoardResetResponse',
)

export const BoardResetAllResponse = z
	.object({
		success: z.boolean().openapi({ description: '`false`, wenn mindestens ein Board scheiterte' }),
		results: z.array(BoardResetResult),
		errors: z.array(z.object({ courseId: z.string(), modul: BoardModul, error: z.string() })),
	})
	.openapi('BoardResetAllResponse')

// ---------------------------------------------------------------------------
// Kurs-Boards (server/board/kurs-boards.ts, kurs-board-routes.ts, auth-routes.ts)
// ---------------------------------------------------------------------------

export const KursBoardLink = z
	.object({
		token: z.string().openapi({
			description: 'Geheimer Gruppenlink-Token (32 Zeichen, base64url); Beitritt über `/g/<token>`',
			example: 'k3Jx0aVQm9b1uYcTn5ZpWq8RdLhE2sFo',
		}),
		version: z
			.number()
			.int()
			.openapi({ description: '1 beim Anlegen, plus 1 je Erneuern', example: 1 }),
		erneuertAm: z.string().datetime().nullable().openapi({
			description: '`null`, solange der Link nie erneuert wurde',
		}),
	})
	.openapi('KursBoardLink')

export const KursBoardInfo = z
	.object({
		id: z
			.string()
			.openapi({ description: 'Raum des Kurs-Boards', example: 'k-2026-11-19-demo-3f9a1c' }),
		modul: BoardModul,
		datum: z.string().openapi({ example: '2026-11-19', description: 'Kursdatum `JJJJ-MM-TT`' }),
		trainer: z.string().openapi({ example: 'Tina' }),
		gruppe: z.string().openapi({ example: '1' }),
		name: z.string().openapi({ example: '2026-11-19 Demo Tina Gruppe 1' }),
		stand: z
			.string()
			.openapi({ description: 'Eingefrorener Folienstand', example: 'demo@0123456789ab' }),
		erstelltVonName: z.string().openapi({ example: 'Tina Trainer' }),
		erstelltAm: z.string().datetime(),
		eigenes: z.boolean().openapi({
			description: 'Vom abfragenden Konto angelegt (E-Mail, Groß-/Kleinschreibung egal)',
		}),
		darfLinkErneuern: z
			.boolean()
			.openapi({ description: 'Trainer immer, Freelancer nur bei eigenen Boards' }),
		darfLoeschen: z
			.boolean()
			.openapi({ description: 'Trainer immer, Freelancer nur bei eigenen Boards' }),
		link: KursBoardLink,
	})
	.openapi('KursBoardInfo')

export const KursBoardsListResponse = z
	.object({
		boards: z.array(KursBoardInfo).openapi({
			description: 'Eigene zuerst, dann Datum absteigend, dann Name; ohne E-Mail des Erstellers',
		}),
		namensmuster: z.string().openapi({
			description:
				'Muster für den Namen neuer Kurs-Boards (Einstellung `BOARD_NAME_PATTERN`): `{date}`, `{course}`, `{trainer}`, `{group}`',
			example: '{date} {course} {trainer} Gruppe {group}',
		}),
		zeitzone: z.string().openapi({
			description:
				'IANA-Zeitzone für „heute“ im Formular (Einstellung `BOARD_TIMEZONE`); leer = Zeitzone des Browsers',
			example: '',
		}),
		adresse: z.string().openapi({
			description:
				'Adresse der Installation für kopierte Gruppenlinks (Einstellung `BASE_URL`); leer = Adresse im Browser',
			example: 'https://board.example.com',
		}),
	})
	.openapi('KursBoardsListResponse')

export const CreateKursBoardRequest = z
	.object({
		modul: BoardModul,
		datum: z
			.string()
			.openapi({ description: 'Gültiges Datum `JJJJ-MM-TT`', example: '2026-11-19' }),
		trainer: z.string().min(1).max(40).openapi({
			description: '1 bis 40 Zeichen, ohne Zeilenumbrüche und Steuerzeichen',
			example: 'Tina',
		}),
		gruppe: z.string().min(1).max(40).openapi({
			description: '1 bis 40 Zeichen, ohne Zeilenumbrüche und Steuerzeichen',
			example: '1',
		}),
	})
	.openapi('CreateKursBoardRequest')

export const CreateKursBoardResponse = z
	.object({
		board: KursBoardInfo,
		link: KursBoardLink,
		hinweise: z.array(z.string()).openapi({
			description:
				'Nicht abbrechende Hinweise, z. B. Dateien, die in der Vorlage fehlen (`Datei in der Vorlage fehlt: …`)',
		}),
	})
	.openapi('CreateKursBoardResponse')

export const KursBoardFeldError = z
	.object({
		error: z
			.string()
			.openapi({ example: 'Bitte ein gültiges Datum im Format JJJJ-MM-TT angeben.' }),
		feld: z
			.enum(['modul', 'datum', 'trainer', 'gruppe'])
			.openapi({ description: 'Das fehlerhafte Feld' }),
	})
	.openapi('KursBoardFeldError')

export const KursBoardLinkResponse = z
	.object({ link: KursBoardLink })
	.openapi('KursBoardLinkResponse')

export const KursBoardSlidesResponse = z
	.object({
		board: KursBoardInfo,
		updated: z.boolean().openapi({
			description: '`false`, wenn das Board die aktuellen Folien schon zeigt',
		}),
	})
	.openapi('KursBoardSlidesResponse')

export const DeleteKursBoardRequest = z
	.object({
		name: z.string().openapi({
			description: 'Genauer Name des Boards (`KursBoardInfo.name`) als Bestätigung',
			example: '2026-11-19 Demo Tina Gruppe 1',
		}),
	})
	.openapi('DeleteKursBoardRequest')

export const DeleteKursBoardResponse = z
	.object({
		id: z.string(),
		dateienEntfernt: z.boolean().openapi({
			description:
				'`false`, wenn der Eintrag gelöscht ist, die Dateien auf dem Server aber nicht entfernt werden konnten; das Board bleibt unerreichbar',
		}),
		hinweis: z.string().optional().openapi({
			description: 'Nur bei `dateienEntfernt: false`: Hinweis für den Administrator',
		}),
	})
	.openapi('DeleteKursBoardResponse')

export const GruppeInfoResponse = z
	.object({
		board: z.object({
			name: z.string().openapi({ example: '2026-11-19 Demo Tina Gruppe 1' }),
			modul: BoardModul,
			id: z.string().optional().openapi({
				description: 'Raum des Kurs-Boards, nur für Staff (Adresse `/?board=<id>`)',
				example: 'k-2026-11-19-demo-3f9a1c',
			}),
		}),
		angemeldet: z.boolean().openapi({
			description:
				'`true` für Staff, für Gäste dieser Link-Version und für eingeladene Teilnehmer dieses Boards',
		}),
		staff: z.boolean().openapi({ description: 'Trainer oder Freelancer (keine Gast-Sitzung)' }),
	})
	.openapi('GruppeInfoResponse')

export const GruppeJoinRequest = z
	.object({
		name: z.string().min(1).max(40).openapi({
			description: 'Anzeigename des Gasts, 1 bis 40 Zeichen, ohne Steuerzeichen',
			example: 'Gina',
		}),
	})
	.openapi('GruppeJoinRequest')

export const OkResponse = z.object({ ok: z.boolean() }).openapi('OkResponse')

// ---------------------------------------------------------------------------
// API-Schlüssel für Maschinen (server/api-key-routes.ts)
// ---------------------------------------------------------------------------

export const ApiScope = z.enum(API_SCOPES).openapi('ApiScope', {
	description:
		'Recht eines API-Schlüssels: `read` (Kurse lesen), `content:write` (Inhalte hochladen), `boards:write` (Vorlagen und Kurs-Boards ändern), `results:read` (Ergebnisse lesen). Es gibt kein Recht für die Nutzerverwaltung.',
})

export const ApiKeyListItem = z
	.object({
		id: z.string().openapi({ example: '0a1b2c3d' }),
		name: z.string().openapi({ example: 'Upload-Agent' }),
		scopes: z.array(ApiScope),
		createdAt: z.string().datetime(),
		lastUsedAt: z.string().datetime().nullable(),
		expiresAt: z.string().datetime(),
		status: z.enum(['active', 'expired', 'void']).openapi({
			description:
				'`void`: das Konto, das den Schlüssel erstellt hat, ist gelöscht oder kein Trainer mehr; der Schlüssel gilt nicht, bleibt aber sichtbar und lässt sich entfernen.',
		}),
		mine: z.boolean(),
		ownerName: z.string().nullable(),
	})
	.openapi('ApiKeyListItem')

export const ApiKeysListResponse = z
	.object({ keys: z.array(ApiKeyListItem) })
	.openapi('ApiKeysListResponse')

export const CreateApiKeyRequest = z
	.object({
		name: z.string().min(1).max(40).openapi({ example: 'Upload-Agent' }),
		scopes: z.array(ApiScope).min(1),
		days: z.number().int().min(1).max(365).optional().openapi({
			description:
				'Laufzeit in Tagen, Standard 90, höchstens 365; `null` (unbegrenzt) ist nicht erlaubt',
		}),
	})
	.openapi('CreateApiKeyRequest')

export const CreateApiKeyResponse = z
	.object({
		key: z.string().openapi({
			description:
				'Der Schlüssel `bw_<8 Hex>_<32 Byte base64url>`. Er wird nur in dieser Antwort geliefert und nur als Hash gespeichert.',
		}),
		id: z.string(),
		name: z.string(),
		scopes: z.array(ApiScope),
		createdAt: z.string().datetime(),
		expiresAt: z.string().datetime(),
	})
	.openapi('CreateApiKeyResponse')

export const WhoamiResponse = z
	.object({
		user: z.string().openapi({ description: 'Name des Kontos, ohne E-Mail-Adresse' }),
		role: UserRole,
		scopes: z.array(ApiScope),
	})
	.openapi('WhoamiResponse')

export const ApiCourse = z
	.object({
		id: z.string(),
		name: z.string(),
		order: z.number(),
		guide: z.enum(['none', 'staff', 'public']),
		source: z.enum(['builtin', 'uploaded', 'both']).openapi({
			description:
				'`builtin`: Teil der Installation, `uploaded`: hochgeladen, `both`: beides (die hochgeladene Fassung gilt, solange `current` gesetzt ist)',
		}),
		current: z
			.string()
			.nullable()
			.openapi({ description: 'Aktuelle hochgeladene Fassung (`<kurs>@<12 Hex>`) oder null' }),
		versions: z.array(
			z.object({
				stand: z.string(),
				at: z.string(),
				by: z.string(),
				deletable: z.boolean().openapi({
					description:
						'true, wenn `DELETE …/versions/{stand}` sie löschen würde: nicht aktuell und von keinem Kurs-Board verwendet',
				}),
			}),
		),
		archived: z.boolean(),
		manifestUrl: z
			.string()
			.openapi({ description: 'Adresse des Manifests, das ein Client für diesen Kurs lädt' }),
	})
	.openapi('ApiCourse')

export const ApiCoursesResponse = z
	.object({
		uploads: z
			.boolean()
			.openapi({ description: 'false, wenn der Server mit `BOARD_UPLOADS=off` läuft' }),
		courses: z.array(ApiCourse),
	})
	.openapi('ApiCoursesResponse')

export const CreateCourseRequest = z
	.object({
		id: z.string().openapi({
			description:
				'Ordnername: Kleinbuchstaben, Ziffern, einzelne Bindestriche, höchstens 40 Zeichen',
		}),
		name: z.string(),
		order: z.number().int().min(0).max(9999).optional(),
		guide: z.enum(['none', 'staff', 'public']).optional(),
	})
	.openapi('CreateCourseRequest')

export const PatchCourseRequest = z
	.object({
		name: z.string().optional(),
		order: z.number().int().min(0).max(9999).optional(),
		archived: z.boolean().optional(),
	})
	.openapi('PatchCourseRequest')

export const CourseDraftResponse = z
	.object({
		revision: z.number().int(),
		updatedAt: z.string(),
		files: z.record(
			z.string(),
			z.object({
				sha256: z.string().openapi({
					description: 'Hash der gespeicherten Bytes (bei Folien: der geprüften Serialisierung)',
				}),
				received: z.string().openapi({ description: 'Hash der Bytes, wie sie ankamen' }),
				bytes: z.number().int(),
			}),
		),
	})
	.openapi('CourseDraftResponse')

export const PublishCourseRequest = z
	.object({ draftRevision: z.number().int(), activate: z.boolean().optional() })
	.openapi('PublishCourseRequest')

export const PublishCourseResponse = z
	.object({
		stand: z.string(),
		previewUrl: z.string(),
		current: z.boolean(),
		removedFrames: z.array(z.object({ id: z.string(), title: z.string() })).openapi({
			description:
				'Folien der bisherigen Fassung, die es nicht mehr gibt; Notizen und Texte daran verwaisen',
		}),
		findings: z
			.array(z.object({ rule: z.string() }))
			.openapi({ description: 'Bei Erfolg immer leer' }),
	})
	.openapi('PublishCourseResponse')

export const CourseFinding = z
	.object({
		rule: z.string(),
		file: z.string().optional(),
		line: z.number().int().optional(),
		detail: z.string(),
	})
	.openapi('CourseFinding')

export const CourseErrorResponse = z
	.object({
		error: z.string(),
		rule: z.string(),
		file: z.string().optional(),
		line: z.number().int().optional(),
		detail: z.string(),
		findings: z.array(CourseFinding).optional(),
	})
	.openapi('CourseErrorResponse')

export const SetCurrentRequest = z
	.object({ stand: z.string().nullable() })
	.openapi('SetCurrentRequest')
