/**
 * Quiz gegen den echten Board-Server (Hocuspocus): Annahme der Antworten, Summen, Ablage, Staff-Nachrichten.
 * Die reinen Regeln stehen in quiz-regeln.test.ts, das Protokoll in quiz-protokoll.test.ts.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import {
	gastToken,
	kursBoardAnlegen,
	setupAuth,
	sleep,
	startBoardTestServer,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
	type TestUserKey,
} from './helpers.js'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import type { QuizAblage } from '../quiz-ablage.js'
import { createBoardPersistence } from '../persistence.js'
import { captureLogger, tempDataDir } from './helpers.js'

let fx: AuthFixture
let boardAuth: typeof import('../auth.js')
let server: BoardTestServer | null = null

beforeAll(async () => {
	fx = await setupAuth()
	boardAuth = await import('../auth.js')
})
afterAll(() => fx.cleanup())

const KEY = 'frame:lokal-quiz-n8n#1'
const LAUF = 'Xy3kP0aQ9bR_'
const HASH = '0a1b2c3d4e5f'

// Nachrichten und Steuerwerte des Tests: bewusst locker getippt
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Msg = Record<string, any>

interface Client {
	provider: HocuspocusProvider
	socket: HocuspocusProviderWebsocket
	doc: Y.Doc
	/** alle Stateless-Nachrichten in der Reihenfolge des Empfangs */
	stateless: Msg[]
}

const clients: Client[] = []
const tempDirs: string[] = []

afterEach(async () => {
	for (const c of clients.splice(0)) {
		c.provider.destroy()
		c.socket.destroy()
	}
	await server?.close()
	server = null
	for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function open(user: TestUserKey | { token: string }, name = 'k1/kurs', url = server!.url): Client {
	const socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: WebSocket })
	const doc = new Y.Doc()
	const client: Client = { provider: null!, socket, doc, stateless: [] }
	client.provider = new HocuspocusProvider({
		websocketProvider: socket,
		name,
		token: typeof user === 'string' ? fx.tokens[user] : user.token,
		document: doc,
		onStateless: ({ payload }) => client.stateless.push(JSON.parse(payload) as Msg),
	})
	client.provider.attach()
	clients.push(client)
	return client
}

/** Verbunden und angemeldet: whoami ist da. */
async function bereit(c: Client) {
	await waitFor(() => c.stateless.some((m) => m.type === 'whoami'), { label: 'whoami' })
	return c
}

const typen = (c: Client, type: string) => c.stateless.filter((m) => m.type === type)
const letzte = (c: Client, type: string) => typen(c, type).at(-1)

const steuerung = (phase: string, frage: number, extra: Msg = {}) => ({
	lauf: LAUF,
	hash: HASH,
	anzahl: 6,
	phase,
	frage,
	...extra,
})

const antwort = (frage: number, wahl: number, id = 1, extra: Msg = {}) => ({
	type: 'quiz-antwort',
	quiz: KEY,
	lauf: LAUF,
	hash: HASH,
	frage,
	antwort: wahl,
	id,
	...extra,
})

const sende = (c: Client, nachricht: Msg | string) =>
	c.provider.sendStateless(typeof nachricht === 'string' ? nachricht : JSON.stringify(nachricht))

/** Trainer schreibt die Steuerung und wartet, bis der Server `quizStand` geschrieben hat. */
async function setzeSteuerung(trainer: Client, wert: Msg, key = KEY) {
	trainer.doc.getMap('quiz').set(key, wert)
	await waitFor(() => trainer.doc.getMap('quizStand').get(key) !== undefined, {
		label: 'quizStand',
	})
	await waitFor(
		() => {
			const s = trainer.doc.getMap('quizStand').get(key) as Msg | undefined
			return s?.lauf === wert.lauf && s?.frage === (wert.phase === 'bereit' ? 0 : wert.frage)
		},
		{ label: 'quizStand passt zur Steuerung' },
	)
}

const stand = (c: Client, key = KEY) => c.doc.getMap('quizStand').get(key) as Msg | undefined

/** Server-Dokument des Boards */
const kursDoc = (name = 'k1/kurs') => server!.hocuspocus.documents.get(name)

/** Server, Trainer (verbunden) und die genannten Teilnehmenden. */
async function start(
	teilnehmende: TestUserKey[] = ['teilnehmer'],
	quiz: NonNullable<Parameters<typeof startBoardTestServer>[0]>['quiz'] = {},
) {
	server = await startBoardTestServer({ quiz })
	const trainer = await bereit(open('trainer'))
	const tn: Client[] = []
	for (const user of teilnehmende) tn.push(await bereit(open(user)))
	return { trainer, tn }
}

describe('A2: Nachrichten über das Kurs-Dokument', () => {
	it('antwortet einer Teilnehmerin ohne Steuerung mit nicht-offen; whoami kommt weiter', async () => {
		const { tn } = await start()
		const [anna] = tn
		expect(typen(anna, 'whoami')).toHaveLength(1)
		sende(anna, antwort(0, 1, 7))
		await waitFor(() => typen(anna, 'quiz-fehler').length > 0, { label: 'quiz-fehler' })
		expect(letzte(anna, 'quiz-fehler')).toEqual({
			type: 'quiz-fehler',
			quiz: KEY,
			id: 7,
			grund: 'nicht-offen',
		})
	})

	it('ignoriert Quiz-Nachrichten über das Arbeitsdokument', async () => {
		server = await startBoardTestServer()
		const arbeit = await bereit(open('teilnehmer', 'k1/arbeit@0'))
		sende(arbeit, antwort(0, 1))
		sende(arbeit, 'kein json')
		await sleep(300)
		expect(arbeit.stateless.map((m) => m.type)).toEqual(['whoami'])
	})

	it('Trainer bekommt nur-teilnehmende', async () => {
		const { trainer } = await start([])
		sende(trainer, antwort(0, 1, 3))
		await waitFor(() => typen(trainer, 'quiz-fehler').length > 0)
		expect(letzte(trainer, 'quiz-fehler')).toMatchObject({ grund: 'nur-teilnehmende', id: 3 })
	})

	it('kaputtes JSON und 600 Byte: ungueltig, Log warn ohne Inhalt', async () => {
		const { tn } = await start()
		const [anna] = tn
		sende(anna, '{"type":"quiz-antwort","geheim":')
		await waitFor(() => typen(anna, 'quiz-fehler').length === 1)
		sende(anna, antwort(0, 1, 2, { geheim: 'G'.repeat(600) }))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 2)
		expect(typen(anna, 'quiz-fehler').map((m) => m.grund)).toEqual(['ungueltig', 'ungueltig'])
		const warnungen = server!.lines.filter((l) => l.msg === 'Quiz-Nachricht abgelehnt')
		expect(warnungen).toHaveLength(2)
		for (const l of warnungen) {
			expect(l.level).toBe(40)
			expect(l.grund).toBe('ungueltig')
			expect(JSON.stringify(l)).not.toContain('geheim')
			expect(JSON.stringify(l)).not.toContain('GGGG')
		}
	})

	it('eine werfende Ablage beendet nichts: Antwort server, Log error', async () => {
		const kaputt: QuizAblage = {
			laden: async () => {
				throw new Error('Platte kaputt')
			},
			speichern: async () => {
				throw new Error('Platte kaputt')
			},
		}
		const { tn } = await start(['teilnehmer'], { ablage: kaputt })
		const [anna] = tn
		sende(anna, antwort(0, 1, 5))
		await waitFor(() => typen(anna, 'quiz-fehler').length > 0)
		expect(letzte(anna, 'quiz-fehler')).toEqual({
			type: 'quiz-fehler',
			quiz: KEY,
			id: 5,
			grund: 'server',
		})
		expect(
			server!.lines.some((l) => l.level === 50 && l.msg === 'Quiz-Nachricht fehlgeschlagen'),
		).toBe(true)
		// der Server lebt weiter
		sende(anna, antwort(0, 1, 6))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 2)
	})
})

describe('A4: Steuerung, Summen und Annahme', () => {
	it('Steuerung frage 0 ergibt quizStand mit 0 Antworten und ohne Verteilung', async () => {
		const { trainer } = await start([])
		await setzeSteuerung(trainer, steuerung('frage', 0))
		expect(stand(trainer)).toEqual({
			lauf: LAUF,
			hash: HASH,
			frage: 0,
			antworten: 0,
			verteilung: null,
		})
	})

	it('Antwort ergibt quiz-ok, Umwählen zählt die Person einmal', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 1, 11))
		await waitFor(() => typen(anna, 'quiz-ok').length === 1)
		expect(letzte(anna, 'quiz-ok')).toEqual({
			type: 'quiz-ok',
			quiz: KEY,
			lauf: LAUF,
			frage: 0,
			antwort: 1,
			id: 11,
		})
		await waitFor(() => stand(trainer)?.antworten === 1)
		sende(anna, antwort(0, 3, 12))
		await waitFor(() => typen(anna, 'quiz-ok').length === 2)
		await sleep(100)
		expect(stand(trainer)?.antworten).toBe(1)
		expect(stand(trainer)?.verteilung).toBeNull()
	})

	it('Auflösen zeigt die Verteilung, nächste Frage setzt die Zählung zurück', async () => {
		const { trainer, tn } = await start(['teilnehmer', 'teilnehmer2'])
		const [anna, carl] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 1))
		sende(carl, antwort(0, 1))
		await waitFor(() => stand(trainer)?.antworten === 2)

		trainer.doc.getMap('quiz').set(KEY, steuerung('aufgeloest', 0))
		await waitFor(() => stand(trainer)?.verteilung !== null)
		expect(stand(trainer)).toMatchObject({ frage: 0, antworten: 2, verteilung: [0, 2, 0, 0] })

		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 1))
		await waitFor(() => stand(trainer)?.frage === 1)
		expect(stand(trainer)).toMatchObject({ antworten: 0, verteilung: null })

		// Antwort auf die alte Frage jetzt zu spät
		sende(anna, antwort(0, 2, 20))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 1)
		expect(letzte(anna, 'quiz-fehler')).toMatchObject({ grund: 'andere-frage', id: 20 })
	})

	it('falscher Lauf wird abgelehnt', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 1, 30, { lauf: 'AndererLauf99' }))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 1)
		expect(letzte(anna, 'quiz-fehler')).toMatchObject({ grund: 'anderer-lauf' })
	})

	it('aufgelöst: Antworten sind nicht mehr offen', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		trainer.doc.getMap('quiz').set(KEY, steuerung('aufgeloest', 0))
		await waitFor(() => stand(trainer)?.verteilung !== null)
		sende(anna, antwort(0, 1, 31))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 1)
		expect(letzte(anna, 'quiz-fehler')).toMatchObject({ grund: 'nicht-offen' })
	})

	it('Trainer schreibt quizStand: der Server stellt zurück und loggt warn', async () => {
		const { trainer } = await start([])
		await setzeSteuerung(trainer, steuerung('frage', 0))
		const echt = stand(trainer)
		trainer.doc.getMap('quizStand').set(KEY, { ...echt, antworten: 99 })
		trainer.doc.getMap('quizStand').set('frame:fremd#2', echt)
		await waitFor(() =>
			server!.lines.some((l) => l.msg === 'Client wollte quizStand ändern; zurückgesetzt'),
		)
		await waitFor(
			() => stand(trainer)?.antworten === 0 && stand(trainer, 'frame:fremd#2') === undefined,
		)
		const serverStand = kursDoc()!.getMap('quizStand')
		expect(serverStand.get(KEY)).toEqual(echt)
		expect(serverStand.has('frame:fremd#2')).toBe(false)
		expect(
			server!.lines.find((l) => l.msg === 'Client wollte quizStand ändern; zurückgesetzt'),
		).toMatchObject({ level: 40, documentName: 'k1/kurs' })
	})

	it('Teilnehmerin schreibt quiz: kommt nicht an', async () => {
		const { tn } = await start()
		const [anna] = tn
		await waitFor(() => anna.provider.isSynced)
		anna.doc.getMap('quiz').set(KEY, steuerung('frage', 0))
		await sleep(300)
		expect(kursDoc()!.getMap('quiz').has(KEY)).toBe(false)
		expect(kursDoc()!.getMap('quizStand').has(KEY)).toBe(false)
	})

	it('gelöschte Steuerung entfernt den quizStand-Schlüssel', async () => {
		const { trainer } = await start([])
		await setzeSteuerung(trainer, steuerung('frage', 0))
		trainer.doc.getMap('quiz').delete(KEY)
		await waitFor(() => stand(trainer) === undefined)
		expect(kursDoc()!.getMap('quizStand').has(KEY)).toBe(false)
	})

	it('ungültige Steuerung gilt als nicht vorhanden', async () => {
		const { trainer } = await start([])
		await setzeSteuerung(trainer, steuerung('frage', 0))
		trainer.doc.getMap('quiz').set(KEY, { lauf: 'x', phase: 'frage' })
		await waitFor(() => stand(trainer) === undefined)
	})

	it('neuer Lauf: Summen 0, quiz-meine leer bei der Teilnehmerin', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 2))
		await waitFor(() => stand(trainer)?.antworten === 1)
		const vorher = typen(anna, 'quiz-meine').length

		await setzeSteuerung(trainer, steuerung('bereit', 0, { lauf: 'NeuerLauf0001' }))
		expect(stand(trainer)).toMatchObject({ lauf: 'NeuerLauf0001', antworten: 0, verteilung: null })
		await waitFor(() => typen(anna, 'quiz-meine').length > vorher)
		expect(letzte(anna, 'quiz-meine')).toEqual({
			type: 'quiz-meine',
			quiz: KEY,
			lauf: 'NeuerLauf0001',
			antworten: [null, null, null, null, null, null],
		})
	})

	it('anderer Hash im selben Lauf beginnt einen neuen Durchlauf', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 2))
		await waitFor(() => stand(trainer)?.antworten === 1)
		trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0, { hash: 'ffffffffffff' }))
		await waitFor(() => stand(trainer)?.hash === 'ffffffffffff')
		expect(stand(trainer)?.antworten).toBe(0)
	})

	it('21 Nachrichten in kurzer Folge: zu-schnell genau einmal', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		for (let i = 0; i < 25; i++) sende(anna, antwort(0, i % 4, i))
		await waitFor(() => typen(anna, 'quiz-ok').length === 20)
		await waitFor(() => typen(anna, 'quiz-fehler').length > 0)
		await sleep(200)
		expect(typen(anna, 'quiz-ok')).toHaveLength(20)
		expect(typen(anna, 'quiz-fehler')).toEqual([
			{ type: 'quiz-fehler', quiz: KEY, id: 20, grund: 'zu-schnell' },
		])
	})

	it('der 51. Quiz-Schlüssel wird ignoriert', async () => {
		const { trainer } = await start([])
		trainer.doc.transact(() => {
			for (let i = 1; i <= 51; i++) {
				trainer.doc.getMap('quiz').set(`frame:viele#${i}`, steuerung('bereit', 0))
			}
		})
		await waitFor(() => kursDoc()!.getMap('quizStand').size === 50, { label: '50 Einträge' })
		await sleep(100)
		expect(kursDoc()!.getMap('quizStand').size).toBe(50)
		expect(kursDoc()!.getMap('quizStand').has('frame:viele#51')).toBe(false)
		expect(
			server!.lines.some((l) => l.level === 40 && l.msg === 'Zu viele Quiz-Einträge; ignoriert'),
		).toBe(true)
	})

	it('eine Frage, die der Durchlauf nicht kennt, wird nicht angenommen (anzahl)', async () => {
		const { trainer, tn } = await start()
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0, { anzahl: 2 }))
		sende(anna, antwort(1, 1, 40))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 1)
		expect(letzte(anna, 'quiz-fehler')).toMatchObject({ grund: 'andere-frage' })
	})
})

describe('A5: Ablage quiz.json', () => {
	const quizJson = (dir: string) => join(dir, 'k1', 'quiz.json')

	it('flush schreibt sofort, ohne Verzögerung abzuwarten', async () => {
		const { trainer, tn } = await start(['teilnehmer'], { speicherVerzoegerungMs: 60_000 })
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 2))
		await waitFor(() => stand(trainer)?.antworten === 1)
		expect(existsSync(quizJson(server!.dataDir))).toBe(false)
		await server!.hocuspocus.quiz.flush()
		const datei = JSON.parse(readFileSync(quizJson(server!.dataDir), 'utf-8'))
		expect(datei.version).toBe(1)
		const durchlauf = datei.quizze[KEY]
		expect(durchlauf).toMatchObject({ lauf: LAUF, hash: HASH, anzahl: 6 })
		const person = Object.values(durchlauf.personen)[0] as Msg
		expect(person.name).toBe('Anna Teil')
		expect(person.antworten).toEqual([2, null, null, null, null, null])
		expect(JSON.stringify(datei)).not.toContain('@')
	})

	it('schreibt nach der Verzögerung von selbst', async () => {
		const { trainer, tn } = await start(['teilnehmer'], { speicherVerzoegerungMs: 50 })
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(tn[0], antwort(0, 1))
		await waitFor(() => existsSync(quizJson(server!.dataDir)), { label: 'quiz.json' })
	})

	it('Entladen des Kurs-Dokuments schreibt', async () => {
		const { trainer, tn } = await start(['teilnehmer'], { speicherVerzoegerungMs: 60_000 })
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(tn[0], antwort(0, 1))
		await waitFor(() => stand(trainer)?.antworten === 1)
		for (const c of clients.splice(0)) {
			c.provider.destroy()
			c.socket.destroy()
		}
		await waitFor(() => server!.hocuspocus.getDocumentsCount() === 0, { label: 'entladen' })
		await waitFor(() => existsSync(quizJson(server!.dataDir)), { label: 'quiz.json' })
		const datei = JSON.parse(readFileSync(quizJson(server!.dataDir), 'utf-8'))
		expect(Object.values(datei.quizze[KEY].personen)).toHaveLength(1)
	})

	it('Neustart: Teilnehmerin bekommt ihre Antwort zurück, quizStand bleibt', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'quiz-neustart-'))
		tempDirs.push(dir)
		server = await startBoardTestServer({ dataDir: dir })
		let trainer = await bereit(open('trainer'))
		let anna = await bereit(open('teilnehmer'))
		await setzeSteuerung(trainer, steuerung('frage', 2))
		sende(anna, antwort(2, 3))
		await waitFor(() => stand(trainer)?.antworten === 1)
		const vorher = stand(trainer)
		for (const c of clients.splice(0)) {
			c.provider.destroy()
			c.socket.destroy()
		}
		// Entladen schreibt erst nach dem Entfernen des Dokuments aus Hocuspocus: auf die Datei warten
		await waitFor(() => existsSync(quizJson(dir)), { label: 'quiz.json' })
		await server.close()

		server = await startBoardTestServer({ dataDir: dir })
		anna = await bereit(open('teilnehmer'))
		await waitFor(() => typen(anna, 'quiz-meine').length > 0, { label: 'quiz-meine' })
		expect(letzte(anna, 'quiz-meine')).toEqual({
			type: 'quiz-meine',
			quiz: KEY,
			lauf: LAUF,
			antworten: [null, null, 3, null, null, null],
		})
		trainer = await bereit(open('trainer'))
		await waitFor(() => stand(trainer) !== undefined)
		expect(stand(trainer)).toEqual(vorher)
		expect(server.lines.filter((l) => l.level >= 50)).toEqual([])
	})

	it('kaputte quiz.json: beiseitegelegt, Log error, der Server läuft leer weiter', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'quiz-kaputt-'))
		tempDirs.push(dir)
		const { mkdirSync, writeFileSync, readdirSync } = await import('node:fs')
		mkdirSync(join(dir, 'k1'), { recursive: true })
		writeFileSync(quizJson(dir), '{kaputt')
		server = await startBoardTestServer({ dataDir: dir })
		const trainer = await bereit(open('trainer'))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		expect(readdirSync(join(dir, 'k1')).some((n) => n.startsWith('quiz.json.kaputt-'))).toBe(true)
		expect(
			server.lines.some((l) => l.level === 50 && l.msg?.startsWith('Quiz-Ablage nicht lesbar')),
		).toBe(true)
	})
})

describe('A6: Staff-Nachrichten und Wiederanmeldung', () => {
	it('Staff bekommt beim Verbinden quiz-staff, Teilnehmende nie', async () => {
		server = await startBoardTestServer()
		const trainer = await bereit(open('trainer'))
		const anna = await bereit(open('teilnehmer'))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 2))
		await waitFor(() => stand(trainer)?.antworten === 1)

		const freelancer = await bereit(open('freelancer'))
		await waitFor(() => typen(freelancer, 'quiz-staff').length > 0, { label: 'quiz-staff' })
		expect(letzte(freelancer, 'quiz-staff')).toMatchObject({
			quiz: KEY,
			lauf: LAUF,
			hash: HASH,
			anzahl: 6,
			personen: [
				{ anzeige: 'Anna Teil', verbunden: true, antworten: [2, null, null, null, null, null] },
			],
		})
		const carl = await bereit(open('teilnehmer2'))
		await sleep(400)
		for (const t of [anna, carl]) {
			expect(t.stateless.some((m) => m.type === 'quiz-staff')).toBe(false)
		}
		expect(JSON.stringify(anna.stateless)).not.toContain('Carl')
		expect(JSON.stringify(carl.stateless)).not.toContain('Anna')
	})

	it('Antwort löst quiz-staff aus, Trennen setzt verbunden auf false', async () => {
		const { trainer, tn } = await start(['teilnehmer'])
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 1))
		await waitFor(() => letzte(trainer, 'quiz-staff')?.personen?.[0]?.antworten?.[0] === 1, {
			label: 'Antwort bei Staff',
		})
		expect(letzte(trainer, 'quiz-staff').personen[0]).toMatchObject({
			anzeige: 'Anna Teil',
			verbunden: true,
		})
		anna.provider.destroy()
		anna.socket.destroy()
		await waitFor(() => letzte(trainer, 'quiz-staff')?.personen?.[0]?.verbunden === false, {
			timeout: 800,
			label: 'verbunden false',
		})
		expect(letzte(trainer, 'quiz-staff').personen[0].antworten[0]).toBe(1)
	})

	it('Teilnehmerin, die während der Frage verbindet, steht verbunden ohne Antwort da', async () => {
		const { trainer } = await start([])
		await setzeSteuerung(trainer, steuerung('frage', 0))
		await bereit(open('teilnehmer'))
		await waitFor(() => letzte(trainer, 'quiz-staff')?.personen?.some((p: Msg) => p.verbunden), {
			label: 'verbunden',
		})
		expect(letzte(trainer, 'quiz-staff').personen).toEqual([
			{
				userId: boardAuth.boardUserId('anna@example.com'),
				anzeige: 'Anna Teil',
				verbunden: true,
				antworten: [null, null, null, null, null, null],
			},
		])
	})

	it('gleiche Namen bekommen den Zusatz (2)', async () => {
		const K = 'k-2026-11-21-trail-a1b2c3'
		server = await startBoardTestServer()
		await kursBoardAnlegen(K, 'trail')
		const doc = `${K}/trail/kurs`
		const trainer = await bereit(open('trainer', doc))
		const g1 = await bereit(open({ token: await gastToken(K, 1, 'Gina Gast') }, doc))
		const g2 = await bereit(open({ token: await gastToken(K, 1, 'Gina Gast') }, doc))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(g1, antwort(0, 0))
		await waitFor(() => stand(trainer)?.antworten === 1)
		sende(g2, antwort(0, 1))
		await waitFor(() => stand(trainer)?.antworten === 2)
		await waitFor(
			() =>
				letzte(trainer, 'quiz-staff')?.personen?.length === 2 &&
				letzte(trainer, 'quiz-staff').personen.every((p: Msg) => p.antworten[0] !== null),
		)
		expect(letzte(trainer, 'quiz-staff').personen.map((p: Msg) => p.anzeige)).toEqual([
			'Gina Gast',
			'Gina Gast (2)',
		])
		// Gäste bekommen weder fremde Antworten noch fremde Namen: g1 hat 0 gewählt, g2 hat 1 gewählt
		expect(
			typen(g1, 'quiz-meine').every((m) => m.antworten.every((a: unknown) => a === null)),
		).toBe(true)
		expect(
			typen(g2, 'quiz-meine').every((m) => m.antworten.every((a: unknown) => a === null)),
		).toBe(true)
		expect(JSON.stringify(g1.stateless)).not.toContain('(2)')
		expect(JSON.stringify(g2.stateless)).not.toContain('(2)')
	})

	it('zweiter Tab derselben Person bekommt quiz-meine nach der Antwort im ersten', async () => {
		const { trainer, tn } = await start(['teilnehmer'])
		const tab1 = tn[0]
		const tab2 = await bereit(open('teilnehmer'))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(tab1, antwort(0, 3))
		await waitFor(() => letzte(tab2, 'quiz-meine')?.antworten?.[0] === 3, { label: 'quiz-meine' })
		// der Absender bekommt quiz-ok, nicht noch einmal quiz-meine für seine eigene Antwort
		expect(typen(tab1, 'quiz-ok')).toHaveLength(1)
		expect(typen(tab1, 'quiz-meine').every((m) => m.antworten[0] === null)).toBe(true)
	})

	it('Reconnect: quiz-meine kommt erneut', async () => {
		const { trainer, tn } = await start(['teilnehmer'])
		const [anna] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 2))
		await waitFor(() => stand(trainer)?.antworten === 1)
		const vorher = typen(anna, 'quiz-meine').length
		server!.dropSockets()
		await waitFor(() => typen(anna, 'quiz-meine').length > vorher, {
			timeout: 8000,
			label: 'quiz-meine nach Reconnect',
		})
		expect(letzte(anna, 'quiz-meine')?.antworten[0]).toBe(2)
	}, 12_000)
})

describe('Review-Mängel: Server', () => {
	const BOARD = { courseId: 'k1', modul: 'primary' } as const

	it('voll: die Person über der Grenze wird abgelehnt, wer schon drin ist, darf ändern', async () => {
		const { trainer, tn } = await start(['teilnehmer', 'teilnehmer2'], { maxPersonen: 1 })
		const [anna, carl] = tn
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(anna, antwort(0, 1, 1))
		await waitFor(() => typen(anna, 'quiz-ok').length === 1)
		sende(carl, antwort(0, 2, 5))
		await waitFor(() => typen(carl, 'quiz-fehler').length === 1)
		expect(letzte(carl, 'quiz-fehler')).toEqual({
			type: 'quiz-fehler',
			quiz: KEY,
			id: 5,
			grund: 'voll',
		})
		sende(anna, antwort(0, 3, 2))
		await waitFor(() => typen(anna, 'quiz-ok').length === 2)
		await waitFor(() => stand(trainer)?.antworten === 1, { label: 'eine Person gezählt' })
		expect(server!.lines.some((l) => l.level === 40 && l.grund === 'voll')).toBe(true)
	})

	it('M2: 51 Steuerungen, davon eine mit Eintrag in quiz.json: geschriebene Datei bleibt ladbar', async () => {
		const dir = tempDataDir()
		tempDirs.push(dir)
		const schluessel = (i: number) => `frame:viele#${i}`
		server = await startBoardTestServer({ dataDir: dir })
		const trainer = await bereit(open('trainer'))
		trainer.doc.transact(() => {
			for (let i = 1; i <= 51; i++)
				trainer.doc.getMap('quiz').set(schluessel(i), steuerung('bereit', 0))
		})
		await waitFor(() => kursDoc()!.getMap('quizStand').size === 50, { label: '50 Einträge' })
		for (const c of clients.splice(0)) {
			c.provider.destroy()
			c.socket.destroy()
		}
		await server.close()
		server = null
		const eintrag = {
			lauf: LAUF,
			hash: HASH,
			anzahl: 6,
			begonnen: '2026-11-21T09:00:00.000Z',
			personen: {},
		}
		const quizze: Record<string, unknown> = {}
		for (let i = 2; i <= 51; i++) quizze[schluessel(i)] = eintrag
		mkdirSync(join(dir, 'k1'), { recursive: true })
		writeFileSync(join(dir, 'k1', 'quiz.json'), JSON.stringify({ version: 1, quizze }))

		server = await startBoardTestServer({ dataDir: dir })
		const t2 = await bereit(open('trainer'))
		await waitFor(() => t2.doc.getMap('quizStand').size === 50, { label: 'Neustart' })
		await server.hocuspocus.quiz.flush()
		const datei = JSON.parse(readFileSync(join(dir, 'k1', 'quiz.json'), 'utf-8'))
		expect(Object.keys(datei.quizze).length).toBeLessThanOrEqual(50)
		const { ladeQuizAblage } = await import('../quiz-ablage.js')
		const { logger, lines } = captureLogger()
		const geladen = await ladeQuizAblage(join(dir, 'k1', 'quiz.json'), logger)
		expect(Object.keys(geladen)).toHaveLength(Object.keys(datei.quizze).length)
		expect(lines.filter((l) => l.level >= 50)).toEqual([])
	}, 15_000)

	describe('M3: Staff ändert quiz und quizStand in einer Transaktion', () => {
		const NEU = 'NeuerLauf0001'
		const falsch = { lauf: NEU, hash: HASH, frage: 0, antworten: 42, verteilung: [10, 10, 11, 11] }
		const richtig = { lauf: NEU, hash: HASH, frage: 0, antworten: 0, verteilung: null }

		for (const reihenfolge of ['quiz zuerst', 'quizStand zuerst'] as const) {
			it(`neuer Lauf, ${reihenfolge}: quizStand passt danach zum neuen Lauf`, async () => {
				const { trainer } = await start([])
				await setzeSteuerung(trainer, steuerung('frage', 0))
				trainer.doc.transact(() => {
					const setzeQuiz = () =>
						trainer.doc.getMap('quiz').set(KEY, steuerung('frage', 0, { lauf: NEU }))
					const setzeStand = () => trainer.doc.getMap('quizStand').set(KEY, falsch)
					if (reihenfolge === 'quiz zuerst') {
						setzeQuiz()
						setzeStand()
					} else {
						setzeStand()
						setzeQuiz()
					}
				})
				await waitFor(() => server!.lines.some((l) => l.msg?.startsWith('Client wollte quizStand')))
				await sleep(300)
				expect(kursDoc()!.getMap('quizStand').get(KEY)).toEqual(richtig)
				expect(stand(trainer)).toEqual(richtig)
			})
		}

		it('Steuerung gelöscht und quizStand geschrieben: der Schlüssel ist danach weg', async () => {
			const { trainer } = await start([])
			await setzeSteuerung(trainer, steuerung('frage', 0))
			trainer.doc.transact(() => {
				trainer.doc.getMap('quiz').delete(KEY)
				trainer.doc.getMap('quizStand').set(KEY, falsch)
			})
			await waitFor(() => server!.lines.some((l) => l.msg?.startsWith('Client wollte quizStand')))
			await sleep(300)
			expect(kursDoc()!.getMap('quizStand').has(KEY)).toBe(false)
			expect(trainer.doc.getMap('quizStand').has(KEY)).toBe(false)
		})

		it('Staff löscht nur quizStand: der Server schreibt die Summe wieder hin', async () => {
			const { trainer } = await start([])
			await setzeSteuerung(trainer, steuerung('frage', 0))
			const vorher = { ...stand(trainer) }
			trainer.doc.getMap('quizStand').delete(KEY)
			await waitFor(() => server!.lines.some((l) => l.msg?.startsWith('Client wollte quizStand')))
			await waitFor(() => stand(trainer) !== undefined, { label: 'wiederhergestellt' })
			expect(stand(trainer)).toEqual(vorher)
		})
	})

	describe('M4/M5/M6: Board-Reset', () => {
		it('M4: löscht auch quiz.json.kaputt-* des Boards, andere Boards bleiben', async () => {
			const dir = tempDataDir()
			tempDirs.push(dir)
			mkdirSync(join(dir, 'k1', 'trail'), { recursive: true })
			for (const n of [
				'quiz.json.kaputt-2026-11-20T10-00-00',
				'quiz.json.kaputt-2026-11-21T10-00-00',
			])
				writeFileSync(join(dir, 'k1', n), 'Anna Teil')
			writeFileSync(join(dir, 'k1', 'trail', 'quiz.json.kaputt-2026-11-20T10-00-00'), 'x')
			server = await startBoardTestServer({ dataDir: dir })
			await server.hocuspocus.quiz.zuruecksetzen(BOARD)
			expect(readdirSync(join(dir, 'k1')).filter((n) => n.startsWith('quiz.json'))).toEqual([])
			expect(readdirSync(join(dir, 'k1', 'trail'))).toEqual([
				'quiz.json.kaputt-2026-11-20T10-00-00',
			])
		})

		it('M5: scheitert das Speichern des Kurs-Dokuments, wirft der Reset und quiz.json bleibt', async () => {
			const dir = tempDataDir()
			tempDirs.push(dir)
			const { logger } = captureLogger()
			const echt = createBoardPersistence({ dataDir: dir, logger })
			const persistence = {
				store: async () => {
					throw new Error('Platte voll')
				},
			}
			void echt
			mkdirSync(join(dir, 'k1'), { recursive: true })
			writeFileSync(join(dir, 'k1', 'quiz.json'), JSON.stringify({ version: 1, quizze: {} }))
			server = await startBoardTestServer({ dataDir: dir, quiz: { persistence } })
			await expect(server.hocuspocus.quiz.zuruecksetzen(BOARD)).rejects.toThrow('Platte voll')
		})

		it('M5: geladenes Dokument wird nach dem Leeren gespeichert (kurs.bin ohne Steuerung)', async () => {
			const { trainer } = await start([])
			await setzeSteuerung(trainer, steuerung('frage', 0))
			await server!.hocuspocus.quiz.zuruecksetzen(BOARD)
			expect(kursDoc()!.getMap('quiz').size).toBe(0)
			expect(kursDoc()!.getMap('quizStand').size).toBe(0)
		})
	})

	it('M7: quiz-fehler ungueltig trägt quiz und id, wenn sie lesbar sind', async () => {
		const { tn } = await start()
		const [anna] = tn
		sende(anna, antwort(0, 9, 11))
		await waitFor(() => typen(anna, 'quiz-fehler').length === 1)
		expect(letzte(anna, 'quiz-fehler')).toEqual({
			type: 'quiz-fehler',
			quiz: KEY,
			id: 11,
			grund: 'ungueltig',
		})
		// unlesbare Kennung: weglassen; id außerhalb des Bereichs: weglassen
		sende(anna, { type: 'quiz-antwort', quiz: 'kein-schluessel', id: 2 ** 31 })
		await waitFor(() => typen(anna, 'quiz-fehler').length === 2)
		expect(letzte(anna, 'quiz-fehler')).toEqual({ type: 'quiz-fehler', grund: 'ungueltig' })
		sende(anna, '{"type":"quiz-antwort","quiz":')
		await waitFor(() => typen(anna, 'quiz-fehler').length === 3)
		expect(letzte(anna, 'quiz-fehler')).toEqual({ type: 'quiz-fehler', grund: 'ungueltig' })
	})
})

describe('Probelauf in der Vorlage', () => {
	const VORLAGE = 'vorlage/kurs'

	it('Trainer und Freelancer antworten in der Vorlage, Zählung, Namen und quiz-meine stimmen', async () => {
		server = await startBoardTestServer()
		const trainer = await bereit(open('trainer', VORLAGE))
		const freelancer = await bereit(open('freelancer', VORLAGE))
		await setzeSteuerung(trainer, steuerung('frage', 0))

		sende(trainer, antwort(0, 1, 5))
		await waitFor(() => typen(trainer, 'quiz-ok').length === 1)
		expect(letzte(trainer, 'quiz-ok')).toMatchObject({ frage: 0, antwort: 1, id: 5 })
		sende(freelancer, antwort(0, 2, 6))
		await waitFor(() => typen(freelancer, 'quiz-ok').length === 1)
		await waitFor(() => stand(trainer)?.antworten === 2)

		await waitFor(
			() =>
				letzte(freelancer, 'quiz-staff')?.personen?.length === 2 &&
				letzte(freelancer, 'quiz-staff').personen.every((p: Msg) => p.antworten[0] !== null),
			{ label: 'quiz-staff mit beiden Antworten' },
		)
		const personen = letzte(freelancer, 'quiz-staff').personen as Msg[]
		expect(personen.map((p) => [p.anzeige, p.antworten[0], p.verbunden])).toEqual([
			['Fritz Frei', 2, true],
			['Tina Trainer', 1, true],
		])

		// Auflösen: Verteilung enthält beide, jede Person sieht nur die eigene Antwort
		await setzeSteuerung(trainer, steuerung('aufgeloest', 0))
		await waitFor(() => stand(trainer)?.verteilung !== null)
		expect(stand(trainer)?.verteilung).toEqual([0, 1, 1, 0])
		// Wiederanmeldung: der Server schickt die eigenen Antworten
		const wieder = await bereit(open('freelancer', VORLAGE))
		await waitFor(() => typen(wieder, 'quiz-meine').length > 0, { label: 'quiz-meine für Staff' })
		expect(letzte(wieder, 'quiz-meine')).toMatchObject({
			quiz: KEY,
			lauf: LAUF,
			antworten: [2, null, null, null, null, null],
		})
	})

	it('Staff bekommt in der Vorlage bei neuem Lauf quiz-meine mit leeren Antworten', async () => {
		server = await startBoardTestServer()
		const trainer = await bereit(open('trainer', VORLAGE))
		await setzeSteuerung(trainer, steuerung('bereit', 0))
		await waitFor(() => typen(trainer, 'quiz-meine').length > 0, { label: 'quiz-meine' })
		expect(letzte(trainer, 'quiz-meine')).toMatchObject({
			lauf: LAUF,
			antworten: [null, null, null, null, null, null],
		})
	})

	it('Teilnehmende und Gäste verhalten sich im Kurs-Board wie bisher, Staff bekommt dort nur-teilnehmende', async () => {
		const K = 'k-2026-11-22-trail-b1c2d3'
		server = await startBoardTestServer()
		await kursBoardAnlegen(K, 'trail')
		const doc = `${K}/trail/kurs`
		const trainer = await bereit(open('trainer', doc))
		const freelancer = await bereit(open('freelancer', doc))
		const gast = await bereit(open({ token: await gastToken(K, 1, 'Gina Gast') }, doc))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(trainer, antwort(0, 1, 1))
		sende(freelancer, antwort(0, 1, 2))
		sende(gast, antwort(0, 3, 3))
		await waitFor(() => typen(gast, 'quiz-ok').length === 1)
		await waitFor(() => typen(trainer, 'quiz-fehler').length === 1)
		await waitFor(() => typen(freelancer, 'quiz-fehler').length === 1)
		expect(letzte(trainer, 'quiz-fehler')).toMatchObject({ grund: 'nur-teilnehmende', id: 1 })
		expect(letzte(freelancer, 'quiz-fehler')).toMatchObject({ grund: 'nur-teilnehmende', id: 2 })
		await sleep(100)
		expect(stand(trainer)?.antworten).toBe(1)
		expect(typen(trainer, 'quiz-meine')).toHaveLength(0)
		expect(typen(freelancer, 'quiz-meine')).toHaveLength(0)
	})

	it('die Vorlage eines anderen Moduls zählt ebenfalls als Vorlage', async () => {
		server = await startBoardTestServer()
		const trainer = await bereit(open('trainer', 'vorlage/trail/kurs'))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(trainer, antwort(0, 0, 4))
		await waitFor(() => typen(trainer, 'quiz-ok').length === 1)
		await waitFor(() => stand(trainer)?.antworten === 1)
	})

	it('übrige Ablehnungsgründe und das Tempolimit gelten für Staff in der Vorlage unverändert', async () => {
		server = await startBoardTestServer()
		const trainer = await bereit(open('trainer', VORLAGE))
		// nicht offen
		sende(trainer, antwort(0, 1, 1))
		await waitFor(() => typen(trainer, 'quiz-fehler').length === 1)
		expect(letzte(trainer, 'quiz-fehler')).toMatchObject({ grund: 'nicht-offen', id: 1 })
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(trainer, antwort(0, 1, 2, { lauf: 'AndererLauf12' }))
		sende(trainer, antwort(3, 1, 3))
		sende(trainer, '{"type":"quiz-antwort","quiz":')
		await waitFor(() => typen(trainer, 'quiz-fehler').length === 4)
		expect(typen(trainer, 'quiz-fehler').map((m) => m.grund)).toEqual([
			'nicht-offen',
			'anderer-lauf',
			'andere-frage',
			'ungueltig',
		])
		// Tempolimit: 20 Nachrichten im Fenster, die 21. wird einmal gemeldet
		for (let i = 0; i < 25; i++) sende(trainer, antwort(0, i % 4, 100 + i))
		await waitFor(() => typen(trainer, 'quiz-fehler').some((m) => m.grund === 'zu-schnell'))
		expect(typen(trainer, 'quiz-fehler').filter((m) => m.grund === 'zu-schnell')).toHaveLength(1)
	})

	it('Staff steht in der Vorlage als verbunden, bis er geht', async () => {
		server = await startBoardTestServer()
		const trainer = await bereit(open('trainer', VORLAGE))
		const freelancer = await bereit(open('freelancer', VORLAGE))
		await setzeSteuerung(trainer, steuerung('frage', 0))
		sende(freelancer, antwort(0, 0, 1))
		await waitFor(() => stand(trainer)?.antworten === 1)
		freelancer.provider.destroy()
		freelancer.socket.destroy()
		await waitFor(
			() =>
				letzte(trainer, 'quiz-staff')?.personen?.find((p: Msg) => p.anzeige === 'Fritz Frei')
					?.verbunden === false,
			{ timeout: 1500, label: 'Freelancer getrennt' },
		)
	})
})
