/**
 * Gemeinsame Test-Helfer für server/board.
 *
 * server/auth.ts liest AUTH_DATA_DIR beim Laden des Moduls. Deshalb setzt
 * setupAuth() die Env-Variablen und importiert alles, was (transitiv)
 * server/auth.ts lädt, erst danach dynamisch.
 */

import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pino, { type Logger } from 'pino'
import type { BoardServer, BoardServerOptions } from '../server.js'

export const TEST_SECRET = 'c'.repeat(64)

export const TEST_USERS = {
	trainer: { email: 'tina@example.com', name: 'Tina Trainer', role: 'trainer', courseId: 'k1' },
	freelancer: {
		email: 'fritz@example.com',
		name: 'Fritz Frei',
		role: 'freelancer',
		courseId: 'k1',
	},
	teilnehmer: { email: 'anna@example.com', name: 'Anna Teil', role: 'teilnehmer', courseId: 'k1' },
	teilnehmer2: { email: 'carl@example.com', name: 'Carl Teil', role: 'teilnehmer', courseId: 'k1' },
	fremd: { email: 'bert@example.com', name: 'Bert Fremd', role: 'teilnehmer', courseId: 'k2' },
	/** Teilnehmer im selben Raum wie Trainer, aber im Modul Second */
	aae: {
		email: 'eva@example.com',
		name: 'Eva AAE',
		role: 'teilnehmer',
		courseId: 'k1',
		modul: 'second',
	},
} as const

export type TestUserKey = keyof typeof TEST_USERS

export interface AuthFixture {
	authDir: string
	tokens: Record<TestUserKey, string>
	cleanup: () => void
}

export async function setupAuth(): Promise<AuthFixture> {
	const authDir = mkdtempSync(join(tmpdir(), 'board-auth-'))
	process.env.AUTH_DATA_DIR = authDir
	process.env.AUTH_SECRET = TEST_SECRET

	const users: Record<string, unknown> = {}
	for (const u of Object.values(TEST_USERS)) {
		users[u.email] = { ...u, inviteToken: `invite-${u.name}`, createdAt: '2026-10-14T00:00:00Z' }
	}
	writeFileSync(join(authDir, 'users.json'), JSON.stringify({ users, serverSecret: '' }), 'utf-8')

	const auth = await import('../../auth.js')
	const tokens = {} as Record<TestUserKey, string>
	for (const [key, u] of Object.entries(TEST_USERS)) {
		tokens[key as TestUserKey] = auth.createSessionToken(u.email, u.role, u.name)
	}
	return { authDir, tokens, cleanup: () => rmSync(authDir, { recursive: true, force: true }) }
}

/**
 * Legt ein Kurs-Board im Store des Servers an (kurs-boards.json in AUTH_DATA_DIR, nur Metadaten). Erst nach
 * setupAuth() aufrufen.
 */
export async function kursBoardAnlegen(
	id: string,
	modul: 'intro' | 'primary' | 'second' | 'trail' | 'lab' | 'demo' = 'trail',
	erstelltVon: { email: string; name: string } = {
		email: TEST_USERS.freelancer.email,
		name: TEST_USERS.freelancer.name,
	},
) {
	const { kursBoards } = await import('../kurs-boards.js')
	return kursBoards().anlegen({
		id,
		modul,
		datum: '2026-11-19',
		trainer: 'Tina',
		gruppe: '1',
		stand: `${modul}@000000000000`,
		erstelltVon,
	})
}

/** Signiertes Sitzungs-Token in Gast-Form `gast/<raum>/<version>/<16 Hex>` (wie nach dem Gruppenlink). */
export async function gastToken(raum: string, version = 1, name = 'Gina Gast'): Promise<string> {
	const auth = await import('../../auth.js')
	const email = `gast/${raum}/${version}/${randomBytes(8).toString('hex')}`
	return auth.createSessionToken(email, 'teilnehmer', name)
}

export interface LogLine {
	level: number
	msg?: string
	[key: string]: unknown
}

/** pino-Logger, der JSON-Zeilen in ein Array schreibt. */
export function captureLogger(): { logger: Logger; lines: LogLine[] } {
	const lines: LogLine[] = []
	const logger = pino(
		{ level: 'debug' },
		{
			write: (s: string) => {
				lines.push(JSON.parse(s) as LogLine)
			},
		},
	)
	return { logger, lines }
}

export function tempDataDir(): string {
	return mkdtempSync(join(tmpdir(), 'board-data-'))
}

export interface BoardTestServer {
	/** ws://127.0.0.1:<port>/board-ws */
	url: string
	dataDir: string
	hocuspocus: BoardServer
	lines: LogLine[]
	/** Reißt alle WebSockets ab (wie ein Netzausfall); Clients verbinden sich mit Backoff neu. */
	dropSockets: () => void
	/** Trennt alle Verbindungen, wartet auf das Entladen der Dokumente, löscht dataDir. */
	close: () => Promise<void>
}

/**
 * createBoardServer + HTTP-Upgrade auf einem freien Port (127.0.0.1).
 * Erst nach setupAuth() aufrufen (server.js lädt transitiv server/auth.ts).
 */
export async function startBoardTestServer(
	opts: {
		debounce?: number
		maxDebounce?: number
		/** Einstellungen des Quiz (Ablage, Verzögerungen) */
		quiz?: BoardServerOptions['quiz']
		/** vorhandener Datenordner (Neustart-Tests); wird beim Schließen nicht gelöscht */
		dataDir?: string
	} = {},
): Promise<BoardTestServer> {
	const mod = await import('../server.js')
	const dataDir = opts.dataDir ?? tempDataDir()
	const { logger, lines } = captureLogger()
	const hocuspocus = mod.createBoardServer({
		dataDir,
		logger,
		debounce: opts.debounce ?? 30,
		maxDebounce: opts.maxDebounce ?? 200,
		snapshotIntervalMs: 0,
		cleanupIntervalMs: 0,
		quiz: opts.quiz,
	})
	const handleUpgrade = mod.createBoardUpgradeHandler(hocuspocus, logger)
	const httpServer = http.createServer()
	const sockets = new Set<Duplex>()
	httpServer.on('upgrade', (req, socket, head) => {
		sockets.add(socket)
		socket.on('close', () => sockets.delete(socket))
		if (mod.isBoardUpgradePath(req.url)) handleUpgrade(req, socket, head)
		else socket.destroy()
	})
	await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
	const { port } = httpServer.address() as AddressInfo
	return {
		url: `ws://127.0.0.1:${port}${mod.BOARD_WS_PATH}`,
		dataDir,
		hocuspocus,
		lines,
		dropSockets: () => {
			for (const socket of sockets) socket.destroy()
		},
		close: async () => {
			hocuspocus.closeConnections()
			httpServer.closeAllConnections()
			await new Promise<void>((resolve) => httpServer.close(() => resolve()))
			await waitFor(() => hocuspocus.getDocumentsCount() === 0, { label: 'Dokumente entladen' })
			// Das Quiz schreibt quiz.json beim Entladen, also erst nachdem das Dokument schon aus der Zählung ist:
			// darauf warten und beim Löschen nachfassen, sonst kippt rmSync gelegentlich mit ENOTEMPTY.
			await hocuspocus.quiz.flush()
			if (!opts.dataDir) {
				rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
			}
		},
	}
}

export async function waitFor(
	predicate: () => boolean,
	{ timeout = 3000, label = 'Bedingung' }: { timeout?: number; label?: string } = {},
): Promise<void> {
	const start = Date.now()
	while (!predicate()) {
		if (Date.now() - start > timeout) throw new Error(`Timeout: ${label}`)
		await new Promise((r) => setTimeout(r, 10))
	}
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
