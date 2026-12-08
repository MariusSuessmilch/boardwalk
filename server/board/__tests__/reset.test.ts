/**
 * Reset über Generationen (generations.ts) gegen den echten Board-Server: Generation hoch, alte abgewiesen,
 * Archiv vorhanden, nicht geladener Raum, Assets ohne Verweis, Schutz von arbeitGeneration.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import {
	captureLogger,
	setupAuth,
	sleep,
	startBoardTestServer,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
	type TestUserKey,
} from './helpers.js'

let fx: AuthFixture
let gens: typeof import('../generations.js')
let assets: typeof import('../asset-files.js')
let server: BoardTestServer

beforeAll(async () => {
	fx = await setupAuth()
	gens = await import('../generations.js')
	assets = await import('../asset-files.js')
})
afterAll(() => fx.cleanup())

interface Client {
	doc: Y.Doc
	state: { synced: boolean; failed?: string; closed: boolean }
	destroy: () => void
}
const clients: Client[] = []

afterEach(async () => {
	for (const c of clients.splice(0)) c.destroy()
	await server?.close()
})

function connect(name: string, user: TestUserKey): Client {
	const socket = new HocuspocusProviderWebsocket({ url: server.url, WebSocketPolyfill: WebSocket })
	const doc = new Y.Doc()
	const state: Client['state'] = { synced: false, closed: false }
	const provider = new HocuspocusProvider({
		websocketProvider: socket,
		name,
		token: fx.tokens[user],
		document: doc,
		onAuthenticationFailed: ({ reason }) => {
			state.failed = reason
		},
		onSynced: () => {
			state.synced = true
		},
		onClose: () => {
			state.closed = true
		},
	})
	provider.attach()
	const client = {
		doc,
		state,
		destroy: () => {
			provider.destroy()
			socket.destroy()
		},
	}
	clients.push(client)
	return client
}

const synced = (...cs: Client[]) =>
	waitFor(() => cs.every((c) => c.state.synced), { label: 'synced' })
const failed = (c: Client) => waitFor(() => c.state.failed !== undefined, { label: 'failed' })

function docFile(...parts: string[]) {
	return join(server.dataDir, ...parts)
}

function writeDoc(file: string, fill: (doc: Y.Doc) => void) {
	const doc = new Y.Doc()
	fill(doc)
	mkdirSync(join(file, '..'), { recursive: true })
	writeFileSync(file, Y.encodeStateAsUpdate(doc))
}

function readDoc(file: string): Y.Doc {
	const doc = new Y.Doc()
	Y.applyUpdate(doc, readFileSync(file))
	return doc
}

describe('Reset eines geladenen Raums', () => {
	it('zählt die Generation hoch, archiviert, schließt alte Verbindungen und weist die alte Generation ab', async () => {
		server = await startBoardTestServer()
		const kurs = connect('k1/kurs', 'teilnehmer')
		const tr = connect('k1/arbeit@0', 'trainer')
		const tn = connect('k1/arbeit@0', 'teilnehmer')
		await synced(kurs, tr, tn)
		tn.doc.getMap('shapes').set('shape:1', 'Note vor dem Reset')
		await waitFor(
			() =>
				server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes').has('shape:1') === true,
		)

		const result = await server.hocuspocus.generations.reset('k1')

		expect(result).toMatchObject({
			courseId: 'k1',
			previousGeneration: 0,
			generation: 1,
			closedConnections: 2,
		})
		// Archiv mit dem Stand aus dem Speicher
		expect(result!.archiveFile).toMatch(/^k1[/\\]backups[/\\]arbeit-.*\.bin$/)
		expect(readDoc(docFile(result!.archiveFile!)).getMap('shapes').toJSON()).toEqual({
			'shape:1': 'Note vor dem Reset',
		})
		// Clients am Kurs-Dokument sehen die neue Generation, alte Arbeits-Verbindungen sind zu
		await waitFor(() => kurs.doc.getMap('session').get(gens.ARBEIT_GENERATION_KEY) === 1, {
			label: 'Generation beim Client',
		})
		await waitFor(() => tr.state.closed && tn.state.closed, { label: 'alte Verbindungen zu' })

		const stale = connect('k1/arbeit@0', 'teilnehmer')
		await failed(stale)
		expect(stale.state.failed).toBe('stale-generation')

		const fresh = connect('k1/arbeit@1', 'teilnehmer')
		await synced(fresh)
		expect(fresh.doc.getMap('shapes').toJSON()).toEqual({})

		// Alte Generation wird entladen, ihre Datei kommt nicht zurück; kurs.bin trägt die Generation.
		await waitFor(() => !server.hocuspocus.documents.has('k1/arbeit@0'), { label: 'entladen' })
		await sleep(100)
		expect(existsSync(docFile('k1', 'arbeit.bin'))).toBe(false)
		expect(gens.readGeneration(readDoc(docFile('k1', 'kurs.bin')))).toBe(1)
	})

	it('Änderungen eines alten Clients nach dem Reset landen nicht in der neuen Generation', async () => {
		server = await startBoardTestServer()
		const old = connect('k1/arbeit@0', 'teilnehmer')
		await synced(old)
		old.doc.getMap('shapes').set('shape:alt', 'alt')
		await waitFor(
			() =>
				server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes').has('shape:alt') === true,
		)
		await server.hocuspocus.generations.reset('k1')
		old.doc.getMap('shapes').set('shape:danach', 'nach dem Reset')
		const fresh = connect('k1/arbeit@1', 'teilnehmer2')
		await synced(fresh)
		await sleep(150)
		expect(fresh.doc.getMap('shapes').toJSON()).toEqual({})
	})
})

describe('Archiv enthält auch ungespeicherte Änderungen', () => {
	it('Clients, die beim Generationswechsel sofort gehen, nehmen ihre letzten Änderungen nicht mit', async () => {
		// Speichern erst nach 60 s: Der Stand existiert beim Reset nur im Speicher.
		server = await startBoardTestServer({ debounce: 60_000, maxDebounce: 120_000 })
		const kurs = connect('k1/kurs', 'teilnehmer')
		const arbeit = connect('k1/arbeit@0', 'teilnehmer')
		await synced(kurs, arbeit)
		// Wie connectBoard: Sobald die Generation wechselt, wird das alte Arbeitsdokument verlassen.
		kurs.doc.getMap('session').observe(() => {
			if (kurs.doc.getMap('session').get(gens.ARBEIT_GENERATION_KEY) === 1) arbeit.destroy()
		})
		arbeit.doc.getMap('shapes').set('shape:frisch', 'gerade getippt')
		await waitFor(
			() =>
				server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes').has('shape:frisch') ===
				true,
		)
		expect(existsSync(docFile('k1', 'arbeit.bin'))).toBe(false)

		const result = await server.hocuspocus.generations.reset('k1')

		expect(result!.archiveFile).not.toBeNull()
		expect(readDoc(docFile(result!.archiveFile!)).getMap('shapes').toJSON()).toEqual({
			'shape:frisch': 'gerade getippt',
		})
		await waitFor(() => !server.hocuspocus.documents.has('k1/arbeit@0'), { label: 'entladen' })
		expect(existsSync(docFile('k1', 'arbeit.bin'))).toBe(false)
	})
})

describe('Reset mit I/O-Fehlern (Review M1)', () => {
	// chmod hält root nicht auf (Container); die Tests laufen lokal und in CI als normaler Nutzer.
	const asRoot = process.getuid?.() === 0

	it.skipIf(asRoot)(
		'Speichern von kurs scheitert: Generation bleibt, Clients hängen nicht an stale-generation',
		async () => {
			server = await startBoardTestServer()
			writeDoc(docFile('k1', 'kurs.bin'), (d) => d.getMap('hidden').set('frame:a', true))
			writeDoc(docFile('k1', 'arbeit.bin'), (d) => d.getMap('shapes').set('shape:x', 'vorher'))
			// Lesen geht, Schreiben (tmp-Datei im Raumordner) nicht
			chmodSync(docFile('k1'), 0o555)
			try {
				await expect(server.hocuspocus.generations.reset('k1')).rejects.toThrow()
				await waitFor(() => server.hocuspocus.getDocumentsCount() === 0, { label: 'entladen' })
			} finally {
				chmodSync(docFile('k1'), 0o755)
			}

			expect(await server.hocuspocus.generations.current('k1')).toBe(0)
			const kurs = connect('k1/kurs', 'teilnehmer')
			const arbeit = connect('k1/arbeit@0', 'teilnehmer')
			await synced(kurs, arbeit)
			expect(arbeit.state.failed).toBeUndefined()
			expect(kurs.doc.getMap('session').has(gens.ARBEIT_GENERATION_KEY)).toBe(false)
			expect(arbeit.doc.getMap('shapes').get('shape:x')).toBe('vorher')

			// mit funktionierendem Speicher klappt der nächste Reset
			const result = await server.hocuspocus.generations.reset('k1')
			expect(result).toMatchObject({ previousGeneration: 0, generation: 1 })
		},
	)

	it.skipIf(asRoot)(
		'Speichern von kurs scheitert bei verbundenen Clients: sie sehen die alte Generation wieder',
		async () => {
			server = await startBoardTestServer()
			const kurs = connect('k1/kurs', 'teilnehmer')
			const arbeit = connect('k1/arbeit@0', 'teilnehmer')
			await synced(kurs, arbeit)
			arbeit.doc.getMap('shapes').set('shape:x', 'vorher')
			await waitFor(() => existsSync(docFile('k1', 'arbeit.bin')), { label: 'gespeichert' })
			const seen: unknown[] = []
			kurs.doc
				.getMap('session')
				.observe(() => seen.push(kurs.doc.getMap('session').get(gens.ARBEIT_GENERATION_KEY)))

			chmodSync(docFile('k1'), 0o555)
			try {
				await expect(server.hocuspocus.generations.reset('k1')).rejects.toThrow()
			} finally {
				chmodSync(docFile('k1'), 0o755)
			}
			await waitFor(() => !kurs.doc.getMap('session').has(gens.ARBEIT_GENERATION_KEY), {
				label: 'Generation beim Client zurückgenommen',
			})
			expect(await server.hocuspocus.generations.current('k1')).toBe(0)
			const again = connect('k1/arbeit@0', 'teilnehmer2')
			await synced(again)
			expect(again.doc.getMap('shapes').get('shape:x')).toBe('vorher')
		},
	)

	it('Archiv scheitert: alte Generation wird vor dem Entladen gespeichert, nichts geht verloren', async () => {
		// Speichern erst nach 60 s: Der Stand existiert beim Reset nur im Speicher.
		server = await startBoardTestServer({ debounce: 60_000, maxDebounce: 120_000 })
		const arbeit = connect('k1/arbeit@0', 'teilnehmer')
		await synced(arbeit)
		arbeit.doc.getMap('shapes').set('shape:frisch', 'gerade getippt')
		await waitFor(
			() =>
				server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes').has('shape:frisch') ===
				true,
		)
		// backups/ als Datei: mkdir des Archivordners scheitert
		mkdirSync(docFile('k1'), { recursive: true })
		writeFileSync(docFile('k1', 'backups'), 'kein Ordner')

		await expect(server.hocuspocus.generations.reset('k1')).rejects.toThrow()

		await waitFor(() => !server.hocuspocus.documents.has('k1/arbeit@0'), { label: 'entladen' })
		expect(readDoc(docFile('k1', 'arbeit.bin')).getMap('shapes').toJSON()).toEqual({
			'shape:frisch': 'gerade getippt',
		})
		// Die neue Generation gilt (kurs.bin ist gespeichert)
		expect(gens.readGeneration(readDoc(docFile('k1', 'kurs.bin')))).toBe(1)
	})
})

describe('Reset eines nicht geladenen Raums', () => {
	it('lädt das Kurs-Dokument, schreibt die Generation, speichert und entlädt es wieder', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'kurs.bin'), (d) => d.getMap('hidden').set('frame:a', true))
		writeDoc(docFile('k1', 'arbeit.bin'), (d) => d.getMap('shapes').set('shape:x', 'gespeichert'))
		expect(server.hocuspocus.getDocumentsCount()).toBe(0)

		const result = await server.hocuspocus.generations.reset('k1')

		expect(result).toMatchObject({ previousGeneration: 0, generation: 1, closedConnections: 0 })
		expect(readDoc(docFile(result!.archiveFile!)).getMap('shapes').toJSON()).toEqual({
			'shape:x': 'gespeichert',
		})
		expect(existsSync(docFile('k1', 'arbeit.bin'))).toBe(false)
		const kurs = readDoc(docFile('k1', 'kurs.bin'))
		expect(gens.readGeneration(kurs)).toBe(1)
		expect(kurs.getMap('hidden').toJSON()).toEqual({ 'frame:a': true })
		await waitFor(() => server.hocuspocus.getDocumentsCount() === 0, { label: 'entladen' })

		// Zweiter Reset: Generation 1 hatte nie Inhalt → kein Archiv, Generation 2
		const second = await server.hocuspocus.generations.reset('k1')
		expect(second).toMatchObject({ previousGeneration: 1, generation: 2, archiveFile: null })

		const c = connect('k1/arbeit@2', 'teilnehmer')
		await synced(c)
		const old = connect('k1/arbeit@1', 'teilnehmer')
		await failed(old)
		expect(old.state.failed).toBe('stale-generation')
	})

	it('Neustart: die Generation kommt aus kurs.bin', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'kurs.bin'), (d) =>
			d.getMap('session').set(gens.ARBEIT_GENERATION_KEY, 4),
		)
		const c = connect('k1/arbeit@4', 'teilnehmer')
		const stale = connect('k1/arbeit@3', 'teilnehmer')
		await synced(c)
		await failed(stale)
		expect(await server.hocuspocus.generations.current('k1')).toBe(4)
	})

	it('kurs.bin unlesbar (Quarantäne): Generation aus der höchsten arbeit@<n>.bin, zurückgeschrieben', async () => {
		server = await startBoardTestServer()
		mkdirSync(docFile('k1'), { recursive: true })
		writeFileSync(docFile('k1', 'kurs.bin'), Buffer.from('kaputt'))
		writeDoc(docFile('k1', 'arbeit@3.bin'), (d) => d.getMap('shapes').set('shape:x', 'Arbeit G3'))

		expect(await server.hocuspocus.generations.current('k1')).toBe(3)

		const c = connect('k1/arbeit@3', 'teilnehmer')
		const stale = connect('k1/arbeit@0', 'teilnehmer')
		await synced(c)
		await failed(stale)
		expect(stale.state.failed).toBe('stale-generation')
		expect(c.doc.getMap('shapes').get('shape:x')).toBe('Arbeit G3')
		// zurückgeschrieben: nach einem Neustart (frischer Cache) gilt sie weiter
		await waitFor(() => existsSync(docFile('k1', 'kurs.bin')), { label: 'kurs.bin neu' })
		expect(gens.readGeneration(readDoc(docFile('k1', 'kurs.bin')))).toBe(3)
		expect(readdirSync(docFile('k1', 'quarantine'))).toHaveLength(1)
	})

	it('Generation fehlt: archivierte Generationen zählen mit (Namen werden nie wiederverwendet)', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'kurs.bin'), (d) => d.getMap('hidden').set('frame:a', true))
		writeDoc(docFile('k1', 'backups', 'arbeit@4-2026-10-01T06-00-00-000Z.bin'), () => {})
		writeDoc(docFile('k1', 'backups', 'arbeit-2026-09-01T06-00-00-000Z.bin'), () => {})

		expect(await server.hocuspocus.generations.current('k1')).toBe(5)
		await waitFor(() => gens.readGeneration(readDoc(docFile('k1', 'kurs.bin'))) === 5, {
			label: 'Generation 5 in kurs.bin',
		})
		expect(readDoc(docFile('k1', 'kurs.bin')).getMap('hidden').toJSON()).toEqual({
			'frame:a': true,
		})
	})

	it('unbekannter Raum → null; resetAll nimmt alle Räume mit Dokumenten', async () => {
		server = await startBoardTestServer()
		expect(await server.hocuspocus.generations.reset('nix')).toBeNull()
		expect(await server.hocuspocus.generations.reset('../k1')).toBeNull()
		writeDoc(docFile('k1', 'arbeit.bin'), (d) => d.getMap('shapes').set('a', 1))
		writeDoc(docFile('k2', 'kurs.bin'), () => {})
		mkdirSync(docFile('nur-assets', 'assets'), { recursive: true })

		const { results, errors } = await server.hocuspocus.generations.resetAll()

		expect(errors).toEqual([])
		expect(results.map((r) => [r.courseId, r.generation])).toEqual([
			['k1', 1],
			['k2', 1],
		])
	})

	it('gleichzeitige Resets desselben Raums laufen nacheinander', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'kurs.bin'), () => {})
		const [a, b] = await Promise.all([
			server.hocuspocus.generations.reset('k1'),
			server.hocuspocus.generations.reset('k1'),
		])
		expect([a!.generation, b!.generation].sort()).toEqual([1, 2])
		expect(gens.readGeneration(readDoc(docFile('k1', 'kurs.bin')))).toBe(2)
	})
})

describe('arbeitGeneration schreibt nur der Server', () => {
	it('eine Staff-Änderung des Felds wird zurückgenommen', async () => {
		server = await startBoardTestServer()
		const tr = connect('k1/kurs', 'trainer')
		await synced(tr)
		tr.doc.getMap('session').set(gens.ARBEIT_GENERATION_KEY, 7)
		tr.doc.getMap('session').set('followUserId', 'erlaubt')
		await waitFor(
			() =>
				server.hocuspocus.documents.get('k1/kurs')?.getMap('session').get('followUserId') ===
				'erlaubt',
		)
		await waitFor(() => !tr.doc.getMap('session').has(gens.ARBEIT_GENERATION_KEY), {
			label: 'Rücknahme beim Client',
		})
		expect(server.hocuspocus.documents.get('k1/kurs')!.getMap('session').toJSON()).toEqual({
			followUserId: 'erlaubt',
		})
		const c = connect('k1/arbeit@7', 'teilnehmer')
		await failed(c)
		expect(c.state.failed).toBe('stale-generation')
	})
})

describe('Assets beim Reset', () => {
	const hex = (c: string) => c.repeat(64)

	it('entfernt Dateien ohne Verweis, die vor dem Reset geschrieben wurden', async () => {
		server = await startBoardTestServer()
		const dir = docFile('k1', 'assets')
		mkdirSync(dir, { recursive: true })
		const past = new Date(Date.now() - 60_000)
		const future = new Date(Date.now() + 60_000)
		for (const [name, time] of [
			[`${hex('a')}.png`, past],
			[`${hex('b')}.pdf`, past],
			// während des Resets hochgeladen
			[`${hex('c')}.png`, future],
		] as const) {
			writeFileSync(join(dir, name), 'x')
			utimesSync(join(dir, name), time, time)
		}
		writeFileSync(join(dir, 'fremd.txt'), 'bleibt')
		writeDoc(docFile('k1', 'arbeit.bin'), (d) =>
			d.getMap('shapes').set('shape:bild', `/board/assets/k1/${hex('a')}.png`),
		)

		const result = await server.hocuspocus.generations.reset('k1')

		expect(result!.removedAssets).toBe(2)
		expect(readdirSync(dir).sort()).toEqual([`${hex('c')}.png`, 'fremd.txt'])
	})

	it('referencedAssetFiles findet nur Dateien des eigenen Raums; pruneAssets behält sie', async () => {
		const text = JSON.stringify({
			a: { props: { src: `/board/assets/k1/${hex('d')}.png` } },
			b: { props: { src: `/board/assets/k2/${hex('e')}.png` } },
			c: `kaputt /board/assets/k1/xyz.png`,
		})
		expect([...assets.referencedAssetFiles(text, 'k1')]).toEqual([`${hex('d')}.png`])

		server = await startBoardTestServer()
		const dir = docFile('k1', 'assets')
		mkdirSync(dir, { recursive: true })
		const past = new Date(Date.now() - 60_000)
		for (const c of ['d', 'f']) {
			writeFileSync(join(dir, `${hex(c)}.png`), 'x')
			utimesSync(join(dir, `${hex(c)}.png`), past, past)
		}
		const removed = await assets.pruneAssets({
			dataDir: server.dataDir,
			courseId: 'k1',
			keep: assets.referencedAssetFiles(text, 'k1'),
			olderThan: new Date(),
		})
		expect(removed).toEqual([`${hex('f')}.png`])
		expect(readdirSync(dir)).toEqual([`${hex('d')}.png`])
	})
})

describe('Reset je Board (Raum × Modul)', () => {
	const AAE = 'second'
	const hex = (c: string) => c.repeat(64)

	it('setzt nur das Board des Moduls zurück; Primary im selben Raum bleibt verbunden und unverändert', async () => {
		server = await startBoardTestServer()
		const auto = connect('k1/arbeit@0', 'trainer')
		const aaeKurs = connect(`k1/${AAE}/kurs`, 'aae')
		const aae = connect(`k1/${AAE}/arbeit@0`, 'aae')
		await synced(auto, aaeKurs, aae)
		auto.doc.getMap('shapes').set('shape:auto', 'bleibt')
		aae.doc.getMap('shapes').set('shape:aae', 'wird archiviert')
		await waitFor(
			() =>
				server.hocuspocus.documents.get(`k1/${AAE}/arbeit@0`)?.getMap('shapes').has('shape:aae') ===
					true &&
				server.hocuspocus.documents.get('k1/arbeit@0')?.getMap('shapes').has('shape:auto') === true,
		)

		const result = await server.hocuspocus.generations.reset('k1', AAE)

		expect(result).toMatchObject({
			courseId: 'k1',
			modul: AAE,
			previousGeneration: 0,
			generation: 1,
			closedConnections: 1,
		})
		expect(result!.archiveFile).toMatch(new RegExp(`^k1[/\\\\]${AAE}[/\\\\]backups[/\\\\]arbeit-`))
		expect(await server.hocuspocus.generations.current('k1', AAE)).toBe(1)
		expect(await server.hocuspocus.generations.current('k1')).toBe(0)
		await waitFor(() => aaeKurs.doc.getMap('session').get(gens.ARBEIT_GENERATION_KEY) === 1, {
			label: 'Generation beim AAE-Client',
		})
		await waitFor(() => aae.state.closed, { label: 'alte AAE-Verbindung zu' })
		expect(auto.state.closed).toBe(false)

		const stale = connect(`k1/${AAE}/arbeit@0`, 'aae')
		await failed(stale)
		expect(stale.state.failed).toBe('stale-generation')
		// Primary: Generation 0 gilt weiter
		const autoNeu = connect('k1/arbeit@0', 'teilnehmer')
		await synced(autoNeu)
		expect(autoNeu.doc.getMap('shapes').toJSON()).toEqual({ 'shape:auto': 'bleibt' })

		await sleep(100)
		expect(gens.readGeneration(readDoc(docFile('k1', AAE, 'kurs.bin')))).toBe(1)
		expect(existsSync(docFile('k1', 'kurs.bin'))).toBe(false)
	})

	it('Reset eines Boards ohne Daten: null, auch wenn der Raum andere Boards hat', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'kurs.bin'), () => {})
		expect(await server.hocuspocus.generations.reset('k1', AAE)).toBeNull()
		expect(existsSync(docFile('k1', AAE))).toBe(false)
	})

	it('resetAll nimmt alle Boards mit Dokumenten, je Raum und Modul', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'arbeit.bin'), (d) => d.getMap('shapes').set('a', 1))
		writeDoc(docFile('k1', AAE, 'kurs.bin'), () => {})
		writeDoc(docFile('k2', AAE, 'arbeit@3.bin'), () => {})
		mkdirSync(docFile('k3', AAE, 'snapshots'), { recursive: true })

		const { results, errors } = await server.hocuspocus.generations.resetAll()

		expect(errors).toEqual([])
		expect(results.map((r) => [r.courseId, r.modul, r.generation])).toEqual([
			['k1', 'primary', 1],
			['k1', AAE, 1],
			['k2', AAE, 4],
		])
	})

	it('Bilder und PDFs gehören dem Raum: ein Reset behält, worauf andere Boards verweisen', async () => {
		server = await startBoardTestServer()
		const dir = docFile('k1', 'assets')
		mkdirSync(dir, { recursive: true })
		const past = new Date(Date.now() - 60_000)
		for (const c of ['a', 'b', 'c']) {
			writeFileSync(join(dir, `${hex(c)}.png`), 'x')
			utimesSync(join(dir, `${hex(c)}.png`), past, past)
		}
		// a: Primary-Board, b: alte AAE-Generation (wird archiviert), c: niemand
		writeDoc(docFile('k1', 'arbeit.bin'), (d) =>
			d.getMap('shapes').set('shape:a', `/board/assets/k1/${hex('a')}.png`),
		)
		writeDoc(docFile('k1', AAE, 'arbeit.bin'), (d) =>
			d.getMap('shapes').set('shape:b', `/board/assets/k1/${hex('b')}.png`),
		)

		const result = await server.hocuspocus.generations.reset('k1', AAE)

		expect(result!.removedAssets).toBe(2)
		expect(readdirSync(dir)).toEqual([`${hex('a')}.png`])
	})
})

describe('Reset leert das Quiz des Boards', () => {
	const KEY = 'frame:q#1'
	const quizJson = (...teile: string[]) => docFile(...teile, 'quiz.json')
	const steuerung = {
		lauf: 'Xy3kP0aQ9bR_',
		hash: '0a1b2c3d4e5f',
		anzahl: 3,
		phase: 'frage',
		frage: 0,
	}

	it('geladenes Kurs-Dokument: quiz, quizStand und quiz.json sind weg', async () => {
		server = await startBoardTestServer()
		const tr = connect('k1/kurs', 'trainer')
		await synced(tr)
		tr.doc.getMap('quiz').set(KEY, steuerung)
		await waitFor(() => tr.doc.getMap('quizStand').has(KEY), { label: 'quizStand' })
		await server.hocuspocus.quiz.flush()
		expect(existsSync(quizJson('k1'))).toBe(true)

		await server.hocuspocus.generations.reset('k1')

		await waitFor(() => tr.doc.getMap('quiz').size === 0 && tr.doc.getMap('quizStand').size === 0, {
			label: 'Quiz beim Client leer',
		})
		const serverDoc = server.hocuspocus.documents.get('k1/kurs')!
		expect(serverDoc.getMap('quiz').size).toBe(0)
		expect(serverDoc.getMap('quizStand').size).toBe(0)
		expect(existsSync(quizJson('k1'))).toBe(false)
	})

	it('Kurs-Dokument nicht geladen: Datei und Einträge werden trotzdem entfernt', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'arbeit.bin'), (d) => d.getMap('shapes').set('shape:1', 'x'))
		writeDoc(docFile('k1', 'kurs.bin'), (d) => {
			d.getMap('quiz').set(KEY, steuerung)
			d.getMap('quizStand').set(KEY, { ...steuerung, antworten: 0, verteilung: null })
			d.getMap('hidden').set('frame:1', true)
		})
		const { schreibeQuizAblage } = await import('../quiz-ablage.js')
		const { neuerDurchlauf } = await import('../quiz-regeln.js')
		await schreibeQuizAblage(quizJson('k1'), {
			[KEY]: neuerDurchlauf(steuerung as never, Date.now()),
		})
		expect(server.hocuspocus.documents.size).toBe(0)

		await server.hocuspocus.generations.reset('k1')

		const kurs = readDoc(docFile('k1', 'kurs.bin'))
		expect(kurs.getMap('quiz').size).toBe(0)
		expect(kurs.getMap('quizStand').size).toBe(0)
		// Nur das Quiz wird geleert
		expect(kurs.getMap('hidden').get('frame:1')).toBe(true)
		expect(kurs.getMap('session').get(gens.ARBEIT_GENERATION_KEY)).toBe(1)
		expect(existsSync(quizJson('k1'))).toBe(false)
	})

	it('auch in einem Board eines anderen Moduls', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'second', 'arbeit.bin'), (d) => d.getMap('shapes').set('shape:1', 'x'))
		writeDoc(docFile('k1', 'second', 'kurs.bin'), (d) => d.getMap('quiz').set(KEY, steuerung))
		await server.hocuspocus.generations.reset('k1', 'second')
		expect(readDoc(docFile('k1', 'second', 'kurs.bin')).getMap('quiz').size).toBe(0)
	})

	it('ein Fehler in nachReset lässt den Reset gelingen und wird geloggt', async () => {
		server = await startBoardTestServer()
		writeDoc(docFile('k1', 'arbeit.bin'), (d) => d.getMap('shapes').set('shape:1', 'x'))
		const { createBoardPersistence } = await import('../persistence.js')
		const { logger, lines } = captureLogger()
		const eigene = gens.createBoardGenerations({
			hocuspocus: server.hocuspocus,
			persistence: createBoardPersistence({ dataDir: server.dataDir, logger }),
			dataDir: server.dataDir,
			logger,
			nachReset: async () => {
				throw new Error('Quiz kaputt')
			},
		})
		const result = await eigene.reset('k1')
		expect(result).toMatchObject({ previousGeneration: 0, generation: 1 })
		expect(lines.some((l) => l.level === 50 && l.msg === 'Quiz nach dem Reset nicht geleert')).toBe(
			true,
		)
	})
})
