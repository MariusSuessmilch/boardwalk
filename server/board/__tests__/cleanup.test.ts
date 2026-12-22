/**
 * Stündliches Aufräumen (cleanup.ts): unverwiesene Assets älter als 24 h, liegengebliebene Upload-tmp-Dateien,
 * Reset-Archive in backups/ älter als 90 Tage.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import {
	setupAuth,
	startBoardTestServer,
	waitFor,
	type AuthFixture,
	type BoardTestServer,
} from './helpers.js'

let fx: AuthFixture
let gens: typeof import('../generations.js')
let server: BoardTestServer
const destroyers: Array<() => void> = []

beforeAll(async () => {
	fx = await setupAuth()
	gens = await import('../generations.js')
})
afterAll(() => fx.cleanup())
afterEach(async () => {
	for (const d of destroyers.splice(0)) d()
	await server?.close()
})

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const hex = (c: string) => c.repeat(64)
const now = new Date()

function file(...parts: string[]) {
	return join(server.dataDir, ...parts)
}

function writeAged(path: string, ageMs: number, content = 'x') {
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, content)
	const t = new Date(now.getTime() - ageMs)
	utimesSync(path, t, t)
}

function writeDoc(path: string, fill: (doc: Y.Doc) => void) {
	const doc = new Y.Doc()
	fill(doc)
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, Y.encodeStateAsUpdate(doc))
}

describe('cleanup.run', () => {
	it('löscht unverwiesene Assets älter als 24 h; Verweise aus Datei und Speicher bleiben', async () => {
		server = await startBoardTestServer({ debounce: 60_000, maxDebounce: 120_000 })
		// Generation 2: Verweise in arbeit@2.bin, ältere Generationen zählen nicht
		writeDoc(file('k1', 'kurs.bin'), (d) => d.getMap('session').set(gens.ARBEIT_GENERATION_KEY, 2))
		writeDoc(file('k1', 'arbeit@2.bin'), (d) =>
			d.getMap('shapes').set('shape:bild', { src: `/board/assets/k1/${hex('a')}.png` }),
		)
		const assets = (name: string) => file('k1', 'assets', name)
		writeAged(assets(`${hex('a')}.png`), 2 * DAY) // verwiesen (Datei)
		writeAged(assets(`${hex('b')}.png`), 2 * DAY) // verwiesen (nur im Speicher, noch nicht gespeichert)
		writeAged(assets(`${hex('c')}.pdf`), 25 * HOUR) // unverwiesen, alt → weg
		writeAged(assets(`${hex('d')}.png`), 23 * HOUR) // unverwiesen, jung → bleibt
		writeAged(assets('.upload-1234.tmp'), 25 * HOUR) // liegengebliebener Upload → weg
		writeAged(assets('.upload-5678.tmp'), HOUR) // laufender Upload → bleibt
		writeAged(assets('notiz.txt'), 30 * DAY) // fremde Datei bleibt

		const socket = new HocuspocusProviderWebsocket({
			url: server.url,
			WebSocketPolyfill: WebSocket,
		})
		const doc = new Y.Doc()
		let synced = false
		const provider = new HocuspocusProvider({
			websocketProvider: socket,
			name: 'k1/arbeit@2',
			token: fx.tokens.teilnehmer,
			document: doc,
			onSynced: () => {
				synced = true
			},
		})
		provider.attach()
		destroyers.push(() => {
			provider.destroy()
			socket.destroy()
		})
		await waitFor(() => synced)
		doc.getMap('shapes').set('shape:neu', { src: `/board/assets/k1/${hex('b')}.png` })
		await waitFor(
			() =>
				server.hocuspocus.documents.get('k1/arbeit@2')?.getMap('shapes').has('shape:neu') === true,
		)

		const result = await server.hocuspocus.cleanup.run(now)

		expect(readdirSync(file('k1', 'assets')).sort()).toEqual(
			[
				`${hex('a')}.png`,
				`${hex('b')}.png`,
				`${hex('d')}.png`,
				'.upload-5678.tmp',
				'notiz.txt',
			].sort(),
		)
		expect(result).toMatchObject({ removedAssets: 1, removedUploads: 1 })
	})

	it('Dateien neuer Arten: verwiesene bleiben (json nicht als js), unverwiesene alte gehen', async () => {
		server = await startBoardTestServer({ debounce: 60_000, maxDebounce: 120_000 })
		writeDoc(file('k1', 'kurs.bin'), (d) => d.getMap('session').set(gens.ARBEIT_GENERATION_KEY, 0))
		writeDoc(file('k1', 'arbeit.bin'), (d) => {
			d.getMap('shapes').set('shape:json', { src: `/board/assets/k1/${hex('a')}.json` })
			d.getMap('shapes').set('shape:video', { src: `/board/assets/k1/${hex('b')}.mp4` })
			d.getMap('shapes').set('shape:html', { src: `/board/assets/k1/${hex('c')}.html` })
		})
		const assets = (name: string) => file('k1', 'assets', name)
		writeAged(assets(`${hex('a')}.json`), 2 * DAY) // verwiesen
		writeAged(assets(`${hex('a')}.js`), 2 * DAY) // gleicher Hash, andere Endung, nicht verwiesen → weg
		writeAged(assets(`${hex('b')}.mp4`), 2 * DAY) // verwiesen
		writeAged(assets(`${hex('c')}.html`), 2 * DAY) // verwiesen
		writeAged(assets(`${hex('d')}.docx`), 2 * DAY) // unverwiesen → weg
		writeAged(assets(`${hex('e')}.xlsx`), HOUR) // unverwiesen, jung → bleibt

		const result = await server.hocuspocus.cleanup.run(now)

		expect(readdirSync(file('k1', 'assets')).sort()).toEqual(
			[`${hex('a')}.json`, `${hex('b')}.mp4`, `${hex('c')}.html`, `${hex('e')}.xlsx`].sort(),
		)
		expect(result).toMatchObject({ removedAssets: 2 })
	})

	it('löscht Reset-Archive älter als 90 Tage, jüngere und fremde Dateien bleiben', async () => {
		server = await startBoardTestServer()
		const stamp = (ageDays: number) =>
			new Date(now.getTime() - ageDays * DAY).toISOString().replace(/[:.]/g, '-')
		writeDoc(file('k1', 'kurs.bin'), () => {})
		const old = `arbeit@3-${stamp(91)}.bin`
		const oldDuplicate = `arbeit-${stamp(120)}-1.bin`
		const young = `arbeit@4-${stamp(89)}.bin`
		for (const name of [old, oldDuplicate, young, 'notiz.txt']) {
			writeAged(file('k1', 'backups', name), 0)
		}

		const result = await server.hocuspocus.cleanup.run(now)

		expect(readdirSync(file('k1', 'backups')).sort()).toEqual([young, 'notiz.txt'].sort())
		expect(result.removedBackups).toBe(2)
		// kurs.bin unberührt
		expect(readFileSync(file('k1', 'kurs.bin')).length).toBeGreaterThan(0)
	})

	it('Boards anderer Module: ihre Verweise zählen, ihre alten Archive werden aufgeräumt', async () => {
		const AAE = 'second'
		server = await startBoardTestServer()
		writeDoc(file('k1', AAE, 'kurs.bin'), (d) =>
			d.getMap('session').set(gens.ARBEIT_GENERATION_KEY, 1),
		)
		writeDoc(file('k1', AAE, 'arbeit@1.bin'), (d) =>
			d.getMap('shapes').set('shape:bild', { src: `/board/assets/k1/${hex('e')}.png` }),
		)
		writeAged(file('k1', 'assets', `${hex('e')}.png`), 2 * DAY) // vom AAE-Board verwiesen
		writeAged(file('k1', 'assets', `${hex('f')}.png`), 2 * DAY) // niemand
		const stamp = new Date(now.getTime() - 91 * DAY).toISOString().replace(/[:.]/g, '-')
		writeAged(file('k1', AAE, 'backups', `arbeit-${stamp}.bin`), 0)

		const result = await server.hocuspocus.cleanup.run(now)

		expect(readdirSync(file('k1', 'assets'))).toEqual([`${hex('e')}.png`])
		expect(readdirSync(file('k1', AAE, 'backups'))).toEqual([])
		expect(result).toMatchObject({ removedAssets: 1, removedBackups: 1 })
	})
})

describe('cleanup.run in Vorlage und Kurs-Boards', () => {
	it('keine Archive löschen; verwiesene Assets bleiben, unverwiesene alte gehen wie überall', async () => {
		server = await startBoardTestServer()
		const K = 'k-2026-11-19-trail-a9a9a9'
		for (const [raum, board] of [
			[K, `${K}/trail`],
			['vorlage', 'vorlage/trail'],
		] as const) {
			writeDoc(file(...board.split('/'), 'arbeit.bin'), (d) =>
				d.getMap('shapes').set('shape:bild', { src: `/board/assets/${raum}/${hex('a')}.png` }),
			)
			writeAged(file(raum, 'assets', `${hex('a')}.png`), 30 * DAY)
			writeAged(file(raum, 'assets', `${hex('b')}.png`), 30 * DAY)
			writeAged(file(...board.split('/'), 'backups', 'kurs-2026-01-01T00-00-00-000Z.bin'), 0)
			writeAged(file(raum, 'backups', 'kurs-2026-01-01T00-00-00-000Z.bin'), 0)
		}
		// (Archive des Kurs-Dokuments: ein Archiv von arbeit höbe die Generation)
		// gewöhnlicher Raum zum Vergleich: altes Archiv geht
		writeAged(file('k1', 'backups', 'kurs-2026-01-01T00-00-00-000Z.bin'), 0)

		// today, because writeAged counts the age of a file from today
		const result = await server.hocuspocus.cleanup.run(new Date())
		for (const [raum, board] of [
			[K, `${K}/trail`],
			['vorlage', 'vorlage/trail'],
		] as const) {
			expect(readdirSync(file(raum, 'assets')), raum).toEqual([`${hex('a')}.png`])
			expect(readdirSync(file(...board.split('/'), 'backups')), raum).toHaveLength(1)
			expect(readdirSync(file(raum, 'backups')), raum).toHaveLength(1)
		}
		expect(readdirSync(file('k1', 'backups'))).toEqual([])
		expect(result.removedBackups).toBe(1)
	})
})
