/**
 * server/board/server.ts — Hocuspocus-Sync-Server des eigenen Boards.
 *
 * Läuft im Prozess von server/sync.ts. Upgrades auf
 * BOARD_WS_PATH gehen über createBoardUpgradeHandler() an Hocuspocus; ein
 * Client öffnet `kurs` und `arbeit@<n>` eines Boards über eine Verbindung
 * (`<courseId>/…` für Automation, `<courseId>/<modul>/…` für andere Module,
 * siehe rooms.ts; n = aktuelle Generation, siehe generations.ts). Je Dokument-
 * Verbindung geht eine whoami-Nachricht an den Client; Awareness-Updates laufen
 * durch guardAwarenessUpdate (siehe presence.ts). Größengrenzen je Nachricht und
 * je Arbeitsdokument sowie gültige Notizblöcke (guardNotePads) und Folientexte (guardSlideTexts): limits.ts.
 *
 * Logging: pino-Child mit `channel: 'board'`; Zeilen einer WebSocket-Verbindung
 * tragen deren `requestId` (aus X-Request-ID des Upgrades oder neu erzeugt).
 * Je Dokument-Verbindung eine info-Zeile beim Verbinden und Trennen (userId,
 * Dokument, beim Trennen die Zahl der Änderungen); einzelne Änderungen auf debug.
 */

import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { Hocuspocus } from '@hocuspocus/server'
import type { Logger } from 'pino'
import { WebSocketServer, type RawData } from 'ws'
import * as Y from 'yjs'
import { newRequestId, sanitizeRequestId } from '../request-id.js'
import { createBoardQuiz, type BoardQuiz, type BoardQuizOptions } from './quiz.js'
import { createBoardCleanup, type BoardCleanup } from './cleanup.js'
import { authorizeBoardAccess, BoardAccessDenied, type BoardContext } from './auth.js'
import {
	createBoardGenerations,
	guardGenerationField,
	type BoardGenerations,
} from './generations.js'
import {
	BOARD_MAX_DOCUMENT_BYTES,
	BOARD_MAX_PAYLOAD_BYTES,
	BOARD_MAX_UPDATE_BYTES,
	BoardLimitExceeded,
	boardMessageViolation,
	guardNotePads,
	guardSlideTexts,
} from './limits.js'
import { createBoardPersistence } from './persistence.js'
import { guardAwarenessUpdate, isBoardContext, whoamiMessage } from './presence.js'
import type { BoardModul } from './module.js'
import { VORLAGE_RAUM } from './module.js'
import type { VorlageZugriff } from './kopie.js'
import { parseBoardDocName } from './rooms.js'
import { slidesMessage } from './slide-update.js'
import { kursBoards } from './kurs-boards.js'
import { endTimerOnTime } from './timer.js'
import { istRaumVerworfen, markiereRaumVerworfen } from './verworfene-raeume.js'

export const BOARD_WS_PATH = '/board-ws'

/** Vor der Authentifizierung steht nur `requestId` im Kontext. */
export type BoardConnectionContext = Partial<BoardContext> & { requestId?: string }

export interface BoardServerOptions {
	/** Wurzel der Raumdateien, in Produktion server/data/board */
	dataDir: string
	logger: Logger
	/** ms bis onStoreDocument nach der letzten Änderung (Default 2000) */
	debounce?: number
	/** spätestens nach so vielen ms wird gespeichert, auch bei Dauer-Änderungen (Default 30000) */
	maxDebounce?: number
	/** Abstand der automatischen Snapshots (Default 1 h, 0 = aus) */
	snapshotIntervalMs?: number
	/** Aufbewahrung der Snapshots (Default 7 Tage) */
	snapshotRetentionMs?: number
	/** Abstand des Aufräumens (cleanup.ts: Assets ohne Verweis, alte Archive; Default 1 h, 0 = aus) */
	cleanupIntervalMs?: number
	/** Höchstgröße einer Nachricht außer SyncStep2 (Default BOARD_MAX_UPDATE_BYTES) */
	maxUpdateBytes?: number
	/** Höchstgröße (kodiert, geschätzt) eines Arbeitsdokuments (Default BOARD_MAX_DOCUMENT_BYTES) */
	maxDocumentBytes?: number
	/** Einstellungen des Quiz (Tests: Ablage, Verzögerungen), siehe quiz.ts */
	quiz?: Partial<
		Pick<
			BoardQuizOptions,
			| 'ablage'
			| 'persistence'
			| 'speicherVerzoegerungMs'
			| 'speicherHoechstensMs'
			| 'staffVerzoegerungMs'
			| 'jetzt'
			| 'maxPersonen'
		>
	>
}

const HOUR_MS = 60 * 60 * 1000

/**
 * Hocuspocus bündelt ausgehende Broadcasts (Dokument-Updates und Awareness) je Dokument in diesem Fenster. Mit 0
 * (Default) geht fast jede eingehende Cursor-Bewegung einzeln an alle Clients (Review B3/B4: 156 → 22 Nachrichten/s
 * je Client; eigene Messung mit 20 Clients à 30 Cursor-Updates/s: 72–75 → 14,8, docs/board-perf-baseline.md).
 * 40 ms zusätzliche Latenz liegen unter einem Bild bei 25 fps und unter dem Sendeabstand der Clients (≥ 33 ms).
 */
export const BOARD_FLUSH_DELAY_MS = 40

/** Hocuspocus-Instanz plus Generationen/Reset des Boards. */
export type BoardServer = Hocuspocus<BoardConnectionContext> & {
	readonly generations: BoardGenerations
	readonly cleanup: BoardCleanup
	readonly quiz: BoardQuiz
}

export function createBoardServer(options: BoardServerOptions): BoardServer {
	const log = options.logger.child({ channel: 'board' })
	const persistence = createBoardPersistence({
		dataDir: options.dataDir,
		logger: log,
		snapshotRetentionMs: options.snapshotRetentionMs,
	})
	/** Änderungen je Dokument-Verbindung (Schlüssel: Kontext-Objekt der Verbindung) für die Trennen-Zeile */
	const changeCounts = new WeakMap<object, number>()
	/** Geschätzte kodierte Größe der geladenen Arbeitsdokumente (limits.ts): geladen/gespeichert + Updates seither */
	const documentBytes = new Map<string, number>()
	const isArbeit = (documentName: string) => parseBoardDocName(documentName)?.kind === 'arbeit'
	const maxUpdateBytes = options.maxUpdateBytes ?? BOARD_MAX_UPDATE_BYTES
	const maxDocumentBytes = options.maxDocumentBytes ?? BOARD_MAX_DOCUMENT_BYTES
	// Erst die Instanz, dann die Generationen (brauchen sie), dann die Hooks (brauchen die Generationen).
	const hocuspocus = new Hocuspocus<BoardConnectionContext>()
	const quiz = createBoardQuiz({
		hocuspocus,
		persistence,
		dataDir: options.dataDir,
		logger: log,
		...options.quiz,
	})
	const generations = createBoardGenerations({
		hocuspocus,
		persistence,
		dataDir: options.dataDir,
		logger: log,
		nachReset: (board) => quiz.zuruecksetzen(board),
	})

	hocuspocus.configure({
		name: 'board',
		flushDelay: BOARD_FLUSH_DELAY_MS,
		debounce: options.debounce ?? 2000,
		maxDebounce: options.maxDebounce ?? 30_000,
		// Ein Gerät im Ruhezustand oder ohne Netz gilt nach spätestens einer Minute als weg (Pings alle PING_MS halten jede
		// lebende Verbindung wach, auch Tabs im Hintergrund, deren Timer der Browser bremst).
		timeout: 30_000,

		async onAuthenticate({ token, documentName, connectionConfig, context }) {
			const requestId = context.requestId
			try {
				const { context: boardContext, readOnly, ref } = authorizeBoardAccess(token, documentName)
				if (!(await generations.isCurrent(ref))) throw new BoardAccessDenied('stale-generation')
				connectionConfig.readOnly = readOnly
				log.debug(
					{
						requestId,
						userId: boardContext.userId,
						role: boardContext.role,
						documentName,
						readOnly,
					},
					'Board-Dokument zugelassen',
				)
				// Rückgabewert wird von Hocuspocus in den Verbindungs-Kontext gemergt
				return boardContext
			} catch (err) {
				if (err instanceof BoardAccessDenied) {
					log.warn({ requestId, documentName, reason: err.reason }, 'Board-Zugriff abgewiesen')
					throw err
				}
				// Sonst bekäme der Client `permission-denied` und gäbe endgültig auf.
				log.error({ requestId, documentName, err }, 'Board-Authentifizierung fehlgeschlagen')
				throw new BoardAccessDenied('server-error')
			}
		},

		async connected({ connection, context, documentName }) {
			// Identität + Schreibrecht für genau dieses Dokument an den Client
			if (!isBoardContext(context)) return
			connection.sendStateless(JSON.stringify(whoamiMessage(context, connection.readOnly)))
			const ref = parseBoardDocName(documentName)
			const kursBoard = ref?.kind === 'kurs' ? kursBoards().get(ref.courseId) : null
			// Wer beim Aktualisieren der Folien nicht verbunden war, erfährt es hier (slide-update.ts)
			if (kursBoard) connection.sendStateless(slidesMessage(kursBoard.stand))
			await quiz.verbunden(connection, documentName)
			changeCounts.set(context, 0)
			log.info(
				{
					requestId: (context as BoardConnectionContext).requestId,
					userId: context.userId,
					role: context.role,
					documentName,
					readOnly: connection.readOnly,
				},
				'Board verbunden',
			)
		},

		async onDisconnect({ context, documentName }) {
			quiz.getrennt(documentName)
			// auch für server-eigene DirectConnections (Reset) – die haben keinen BoardContext
			if (!isBoardContext(context)) return
			log.info(
				{
					requestId: (context as BoardConnectionContext).requestId,
					userId: context.userId,
					documentName,
					changes: changeCounts.get(context) ?? 0,
				},
				'Board getrennt',
			)
		},

		async beforeHandleMessage({ update, documentName, connection, context }) {
			const reason = boardMessageViolation({
				data: update,
				writable: !connection.readOnly,
				documentBytes: isArbeit(documentName) ? (documentBytes.get(documentName) ?? 0) : undefined,
				maxUpdateBytes,
				maxDocumentBytes,
			})
			if (!reason) return
			log.warn(
				{
					requestId: context.requestId,
					userId: context.userId,
					documentName,
					bytes: update.byteLength,
					documentBytes: documentBytes.get(documentName),
					reason,
				},
				'Board-Nachricht abgelehnt',
			)
			// Hocuspocus schließt die Verbindung zu diesem Dokument und schickt `reason` an den Client.
			throw new BoardLimitExceeded(reason)
		},

		async beforeHandleAwareness({ document, connection, states, removedClients }) {
			guardAwarenessUpdate({ document, connection, states, removedClients })
		},

		async afterLoadDocument({ documentName, document }) {
			const ref = parseBoardDocName(documentName)
			// Das Kurs-Board wurde gelöscht, während das Dokument lud: es darf nicht mehr geladen bleiben.
			if (ref && istRaumVerworfen(ref.courseId)) {
				document.destroy()
				throw new BoardAccessDenied('unknown-user')
			}
			const kind = ref?.kind
			if (kind === 'kurs') {
				guardGenerationField(document, log)
				guardSlideTexts(document, log.child({ documentName }))
				endTimerOnTime(document)
				await quiz.dokumentGeladen(documentName, document)
				if (ref && istRaumVerworfen(ref.courseId)) {
					// gelöscht während das Quiz lud
					await quiz.verwerfen(ref.courseId)
					document.destroy()
					throw new BoardAccessDenied('unknown-user')
				}
			}
			if (kind === 'arbeit') guardNotePads(document, log.child({ documentName }))
		},

		async onLoadDocument({ documentName, document, context }) {
			const ref = parseBoardDocName(documentName)
			if (ref && istRaumVerworfen(ref.courseId)) throw new BoardAccessDenied('unknown-user')
			try {
				// direkt ins Dokument von Hocuspocus: kein zweites Dekodieren (kein Rückgabewert)
				const bytes = await persistence.loadInto(documentName, document)
				if (isArbeit(documentName)) documentBytes.set(documentName, bytes)
			} catch (err) {
				log.error(
					{ requestId: context.requestId, err, documentName },
					'Board-Dokument konnte nicht geladen werden',
				)
				// geht wie eine Abweisung an den Client (Hocuspocus: permission-denied mit diesem Grund)
				throw new BoardAccessDenied('server-error')
			}
		},

		async onStoreDocument({ documentName, document }) {
			const ref = parseBoardDocName(documentName)
			if (ref && istRaumVerworfen(ref.courseId)) {
				// Ein ausstehender Speichervorgang eines gelöschten Kurs-Boards darf den Ordner nicht neu anlegen.
				log.debug({ documentName }, 'Raum gelöscht, Dokument wird nicht gespeichert')
				return
			}
			if (ref && !(await generations.isCurrent(ref))) {
				// Nach einem Reset: alte Generation ist archiviert, ihre Datei entfernt.
				log.debug({ documentName }, 'Alte Generation, wird nicht gespeichert')
				return
			}
			try {
				const bytes = await persistence.store(documentName, document)
				if (documentBytes.has(documentName)) documentBytes.set(documentName, bytes)
			} catch (err) {
				// Hocuspocus behält das Dokument dann im Speicher und versucht es beim nächsten Mal erneut
				log.error({ err, documentName }, 'Board-Dokument konnte nicht gespeichert werden')
				throw err
			}
		},

		async afterUnloadDocument({ documentName }) {
			documentBytes.delete(documentName)
			await quiz.entladen(documentName)
		},

		async onStateless(payload) {
			await quiz.nachricht(payload)
		},

		async onChange({ documentName, update, context }) {
			const estimate = documentBytes.get(documentName)
			if (estimate !== undefined) documentBytes.set(documentName, estimate + update.byteLength)
			if (isBoardContext(context)) {
				changeCounts.set(context, (changeCounts.get(context) ?? 0) + 1)
			}
			log.debug(
				{
					requestId: context.requestId,
					userId: context.userId,
					documentName,
					bytes: update.byteLength,
				},
				'Board-Änderung',
			)
		},
	})

	const snapshotIntervalMs = options.snapshotIntervalMs ?? HOUR_MS
	if (snapshotIntervalMs > 0) {
		const timer = setInterval(() => {
			persistence
				.snapshot()
				.catch((err) => log.error({ err }, 'Board-Snapshot-Lauf fehlgeschlagen'))
		}, snapshotIntervalMs)
		timer.unref()
	}

	const cleanup = createBoardCleanup({
		hocuspocus,
		persistence,
		generations,
		dataDir: options.dataDir,
		logger: log,
	})
	const cleanupIntervalMs = options.cleanupIntervalMs ?? HOUR_MS
	if (cleanupIntervalMs > 0) {
		const timer = setInterval(() => {
			cleanup.run().catch((err) => log.error({ err }, 'Board-Aufräumen fehlgeschlagen'))
		}, cleanupIntervalMs)
		timer.unref()
	}

	return Object.assign(hocuspocus, { generations, cleanup, quiz })
}

/**
 * Zugriff der Kopie (kopie.ts) auf die Vorlage: Generation des Arbeitsdokuments von `vorlage/<modul>` und, wenn
 * Hocuspocus das Dokument gerade offen hat, dessen Stand aus dem Speicher (auch ungespeichert).
 */
export function vorlageZugriff(board: {
	generations: Pick<BoardGenerations, 'current'>
	documents: Hocuspocus['documents']
}): VorlageZugriff {
	return {
		generation: (modul: BoardModul) => board.generations.current(VORLAGE_RAUM, modul),
		speicherstand: (documentName) => {
			const doc = board.documents.get(documentName)
			return doc ? Y.encodeStateAsUpdate(doc) : null
		},
	}
}

/** Schließt `Reset Connection` (4205) wie Hocuspocus.closeConnections; der Client verbindet sich neu und wird geprüft. */
const RESET_CONNECTION = { code: 4205, reason: 'Reset Connection' }

/**
 * Schließt alle offenen Gast-Verbindungen eines Kurs-Boards (Kontext `gast` und `courseId`), über alle Dokumente.
 * Staff-Verbindungen bleiben. Gibt die Zahl der geschlossenen Verbindungen zurück.
 */
export function schliesseGastVerbindungen(
	board: { documents: Hocuspocus['documents'] },
	raum: string,
): number {
	let anzahl = 0
	for (const document of [...board.documents.values()]) {
		for (const connection of document.getConnections()) {
			const context = connection.context as BoardConnectionContext
			if (context.gast === true && context.courseId === raum) {
				connection.close(RESET_CONNECTION)
				anzahl++
			}
		}
	}
	return anzahl
}

/**
 * Löscht den Arbeitsspeicher-Zustand eines gelöschten Kurs-Boards, ohne etwas zurückzuschreiben: merkt den Raum vor
 * (verworfene-raeume.ts: Speichern, Snapshots, Quiz-Ablage und Laden tun danach nichts mehr), schließt alle
 * Verbindungen des Raums (Gäste und Staff), entlädt alle Dokumente, wartet auf Ladevorgänge, die noch laufen (sie
 * scheitern an der Markierung), und lässt zuletzt das Quiz seine laufenden Schreibvorgänge beenden. Gibt die Zahl der
 * geschlossenen Verbindungen zurück. Die Dateien entfernt der Aufrufer danach.
 */
export async function verwerfeRaum(
	board: {
		documents: Hocuspocus['documents']
		loadingDocuments?: Hocuspocus['loadingDocuments']
		quiz?: Pick<BoardQuiz, 'verwerfen'>
	},
	raum: string,
): Promise<number> {
	markiereRaumVerworfen(raum)
	const gehoert = (name: string) => parseBoardDocName(name)?.courseId === raum
	let anzahl = 0
	const raeume = () => {
		for (const [name, document] of [...board.documents]) {
			if (!gehoert(name)) continue
			for (const connection of document.getConnections()) {
				connection.close(RESET_CONNECTION)
				anzahl++
			}
			board.documents.delete(name)
			document.destroy()
		}
	}
	raeume()
	const ladend = [...(board.loadingDocuments ?? [])]
		.filter(([name]) => gehoert(name))
		.map(([, p]) => p)
	await Promise.allSettled(ladend)
	raeume()
	await board.quiz?.verwerfen(raum)
	return anzahl
}

/**
 * Speichert alle geladenen Dokumente sofort (statt nach Debounce) und wartet
 * darauf. Für den Graceful Shutdown, sonst gehen bis zu maxDebounce Änderungen verloren.
 */
export async function flushBoardStores(hocuspocus: Hocuspocus): Promise<void> {
	await Promise.allSettled(
		[...hocuspocus.documents.values()].map((document) =>
			hocuspocus.storeDocumentHooks(
				document,
				{
					instance: hocuspocus,
					clientsCount: document.getConnectionsCount(),
					document,
					documentName: document.name,
					lastContext: {},
					lastTransactionOrigin: undefined,
				},
				true,
			),
		),
	)
}

export function isBoardUpgradePath(url: string | undefined): boolean {
	if (!url) return false
	const q = url.indexOf('?')
	return (q === -1 ? url : url.slice(0, q)) === BOARD_WS_PATH
}

/**
 * Hocuspocus erwartet einen Fetch-`Request`. Cookie und Authorization bleiben
 * bewusst draußen: Das Token kommt nur über die Auth-Nachricht.
 */
function toFetchRequest(req: IncomingMessage): Request {
	const headers = new Headers()
	for (const [key, value] of Object.entries(req.headers)) {
		if (value === undefined || key === 'cookie' || key === 'authorization') continue
		for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v)
	}
	return new Request(new URL(req.url ?? '/', 'http://localhost'), { headers })
}

function toUint8Array(data: RawData): Uint8Array {
	if (Array.isArray(data)) return Buffer.concat(data)
	return data instanceof ArrayBuffer ? new Uint8Array(data) : data
}

/** Abstand der WebSocket-Pings; der Browser antwortet von selbst, ohne JavaScript. */
const PING_MS = 10_000

export interface BoardUpgradeHandler {
	(req: IncomingMessage, socket: Duplex, head: Buffer): void
	/** Nimmt ab jetzt keine Nachrichten mehr an (vor dem letzten Speichern: danach wird nichts mehr bestätigt). */
	pause: () => void
}

/** Liefert einen `upgrade`-Handler, der den Socket an Hocuspocus übergibt. */
export function createBoardUpgradeHandler(
	hocuspocus: Hocuspocus<BoardConnectionContext>,
	logger: Logger,
): BoardUpgradeHandler {
	// Grenze je Nachricht schon auf WebSocket-Ebene (Default von ws: 100 MiB, auch vor der Anmeldung)
	const wss = new WebSocketServer({ noServer: true, maxPayload: BOARD_MAX_PAYLOAD_BYTES })
	const log = logger.child({ channel: 'board' })

	const pings = setInterval(() => {
		for (const ws of wss.clients) if (ws.readyState === ws.OPEN) ws.ping()
	}, PING_MS)
	pings.unref()

	const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
		wss.handleUpgrade(req, socket, head, (ws) => {
			const rawReqId = req.headers['x-request-id']
			const requestId =
				sanitizeRequestId(Array.isArray(rawReqId) ? rawReqId[0] : rawReqId) ?? newRequestId()
			const wsLog = log.child({ requestId })

			const connection = hocuspocus.handleConnection(ws, toFetchRequest(req), { requestId })
			wsLog.info('Board-WebSocket verbunden')

			ws.on('message', (data) => connection.handleMessage(toUint8Array(data)))
			ws.on('pong', () => connection.touch())
			ws.on('error', (err) => wsLog.warn({ err }, 'Board-WebSocket-Fehler'))
			ws.on('close', (code, reason) => {
				connection.handleClose({ code, reason: reason.toString() })
				wsLog.info({ code }, 'Board-WebSocket getrennt')
			})
		})
	}
	return Object.assign(upgrade, {
		pause: () => {
			for (const ws of wss.clients) ws.pause()
		},
	})
}
