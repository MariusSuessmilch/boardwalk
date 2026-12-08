import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import * as Y from 'yjs'
import { createBoardPersistence, snapshotFileName } from '../persistence.js'
import { captureLogger, tempDataDir, type LogLine } from './helpers.js'

// Zählt, wie oft persistence.ts ein Update anwendet (Review B7: Laden hat die Datei zweimal dekodiert).
vi.mock('yjs', async (importOriginal) => {
	const actual = await importOriginal<typeof import('yjs')>()
	return { ...actual, applyUpdate: vi.fn(actual.applyUpdate) }
})

let dataDir: string
let lines: LogLine[]
let persistence: ReturnType<typeof createBoardPersistence>

beforeEach(() => {
	dataDir = tempDataDir()
	const cap = captureLogger()
	lines = cap.lines
	persistence = createBoardPersistence({ dataDir, logger: cap.logger })
})

afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

function docWith(entries: Record<string, string>): Y.Doc {
	const doc = new Y.Doc()
	const map = doc.getMap('shapes')
	for (const [k, v] of Object.entries(entries)) map.set(k, v)
	return doc
}

function restore(update: Uint8Array | null): Record<string, unknown> {
	const doc = new Y.Doc()
	if (update) Y.applyUpdate(doc, update)
	return doc.getMap('shapes').toJSON()
}

/** Lädt wie Hocuspocus in ein frisches Dokument; `null`, wenn nichts geladen wurde. */
async function load(name: string): Promise<Record<string, unknown> | null> {
	const doc = new Y.Doc()
	const bytes = await persistence.loadInto(name, doc)
	return bytes > 0 ? doc.getMap('shapes').toJSON() : null
}

describe('store / load', () => {
	it('speichert nach <dataDir>/<courseId>/<doc>.bin und lädt den Stand wieder', async () => {
		await persistence.store('k1/arbeit@0', docWith({ a: 'eins' }))
		expect(existsSync(join(dataDir, 'k1', 'arbeit.bin'))).toBe(true)
		expect(await load('k1/arbeit@0')).toEqual({ a: 'eins' })
	})

	it('liefert null für ein noch nie gespeichertes Dokument', async () => {
		expect(await load('k1/kurs')).toBeNull()
	})

	it('schreibt atomar: keine tmp-Reste, Datei ist ein vollständiges Yjs-Update', async () => {
		await persistence.store('k1/arbeit@0', docWith({ a: '1' }))
		await persistence.store('k1/arbeit@0', docWith({ a: '1', b: '2' }))
		expect(readdirSync(join(dataDir, 'k1'))).toEqual(['arbeit.bin'])
		expect(restore(readFileSync(join(dataDir, 'k1', 'arbeit.bin')))).toEqual({ a: '1', b: '2' })
	})

	it('räumt die tmp-Datei auf, wenn das Umbenennen scheitert', async () => {
		// Ziel ist ein nicht-leeres Verzeichnis → rename schlägt fehl
		mkdirSync(join(dataDir, 'k1', 'arbeit.bin', 'blockiert'), { recursive: true })
		await expect(persistence.store('k1/arbeit@0', docWith({ a: '1' }))).rejects.toThrow()
		expect(readdirSync(join(dataDir, 'k1'))).toEqual(['arbeit.bin'])
	})

	it('wendet die Datei beim Laden genau einmal an, direkt im Ziel-Dokument', async () => {
		await persistence.store('k1/arbeit@0', docWith({ a: 'eins' }))
		const apply = vi.mocked(Y.applyUpdate)
		apply.mockClear()
		const target = new Y.Doc()
		const bytes = await persistence.loadInto('k1/arbeit@0', target)
		expect(bytes).toBe(readFileSync(join(dataDir, 'k1', 'arbeit.bin')).byteLength)
		expect(apply).toHaveBeenCalledTimes(1)
		expect(apply.mock.calls[0][0]).toBe(target)
		expect(target.getMap('shapes').toJSON()).toEqual({ a: 'eins' })
	})

	it('store liefert die geschriebenen Bytes', async () => {
		const doc = docWith({ a: 'eins' })
		expect(await persistence.store('k1/arbeit@0', doc)).toBe(Y.encodeStateAsUpdate(doc).byteLength)
	})

	it('verweigert ungültige Dokumentnamen', async () => {
		await expect(load('../k1/arbeit@0')).rejects.toThrow()
		await expect(persistence.store('k1/x', new Y.Doc())).rejects.toThrow()
	})
})

describe('kaputte Datei', () => {
	it('verschiebt sie nach quarantine/, loggt den Fehler und startet leer', async () => {
		const garbage = Buffer.from('das ist kein Yjs-Update {json}')
		mkdirSync(join(dataDir, 'k1'), { recursive: true })
		writeFileSync(join(dataDir, 'k1', 'arbeit.bin'), garbage)

		expect(await load('k1/arbeit@0')).toBeNull()

		expect(existsSync(join(dataDir, 'k1', 'arbeit.bin'))).toBe(false)
		const quarantined = readdirSync(join(dataDir, 'k1', 'quarantine'))
		expect(quarantined).toHaveLength(1)
		expect(quarantined[0]).toMatch(/^arbeit-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.bin$/)
		expect(readFileSync(join(dataDir, 'k1', 'quarantine', quarantined[0]))).toEqual(garbage)

		const err = lines.find((l) => l.level >= 50)
		expect(err).toMatchObject({ documentName: 'k1/arbeit@0' })
		expect(err?.msg).toMatch(/quarant/i)
	})

	it('Update mit fehlenden Abhängigkeiten: Quarantäne, Ziel-Dokument bleibt leer', async () => {
		const base = docWith({ a: '1' })
		const sv = Y.encodeStateVector(base)
		base.getMap('shapes').set('b', '2')
		// nur der zweite Teil, ohne den ersten: Yjs hält ihn als pendingStructs zurück
		const dangling = Y.encodeStateAsUpdate(base, sv)
		mkdirSync(join(dataDir, 'k1'), { recursive: true })
		writeFileSync(join(dataDir, 'k1', 'arbeit.bin'), dangling)

		const target = new Y.Doc()
		expect(await persistence.loadInto('k1/arbeit@0', target)).toBe(0)
		expect(target.store.pendingStructs).toBeNull()
		expect(target.getMap('shapes').toJSON()).toEqual({})
		expect(readdirSync(join(dataDir, 'k1', 'quarantine'))).toHaveLength(1)
	})

	it('überschreibt die Quarantäne-Kopie nicht beim nächsten Speichern', async () => {
		mkdirSync(join(dataDir, 'k1'), { recursive: true })
		writeFileSync(join(dataDir, 'k1', 'kurs.bin'), Buffer.from([0xff, 0xfe, 0x01]))
		await load('k1/kurs')
		await persistence.store('k1/kurs', docWith({ neu: 'ja' }))
		expect(await load('k1/kurs')).toEqual({ neu: 'ja' })
		expect(readdirSync(join(dataDir, 'k1', 'quarantine'))).toHaveLength(1)
	})
})

describe('snapshot', () => {
	const DAY = 24 * 60 * 60 * 1000
	const now = new Date('2026-10-14T12:00:00.000Z')

	function snapshotsOf(courseId: string): string[] {
		const dir = join(dataDir, courseId, 'snapshots')
		return existsSync(dir) ? readdirSync(dir).sort() : []
	}

	const readSnapshot = (courseId: string, name: string) =>
		restore(gunzipSync(readFileSync(join(dataDir, courseId, 'snapshots', name))))

	it('legt snapshots/<doc>-<ISO>.bin.gz an (gzip), wenn sich seit dem letzten Snapshot etwas geändert hat', async () => {
		await persistence.store('k1/arbeit@0', docWith({ a: '1' }))
		await persistence.snapshot(now)
		expect(snapshotsOf('k1')).toEqual([snapshotFileName('arbeit', now)])

		// unverändert → kein neuer Snapshot
		const later = new Date(now.getTime() + 60 * 60 * 1000)
		await persistence.snapshot(later)
		expect(snapshotsOf('k1')).toHaveLength(1)

		// geändert → neuer Snapshot
		await persistence.store('k1/arbeit@0', docWith({ a: '1', b: '2' }))
		await persistence.snapshot(later)
		expect(snapshotsOf('k1')).toEqual([
			snapshotFileName('arbeit', now),
			snapshotFileName('arbeit', later),
		])
		expect(snapshotFileName('arbeit', later)).toMatch(/\.bin\.gz$/)
		expect(readSnapshot('k1', snapshotFileName('arbeit', later))).toEqual({ a: '1', b: '2' })
	})

	it('nach 24 h bleibt je Tag und Dokument nur der letzte Snapshot', async () => {
		const dir = join(dataDir, 'k1', 'snapshots')
		mkdirSync(dir, { recursive: true })
		const at = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000)
		const write = (base: string, h: number) => {
			const name = snapshotFileName(base, at(h))
			writeFileSync(join(dir, name), gzipSync(Y.encodeStateAsUpdate(docWith({ h: String(h) }))))
			return name
		}
		// now = 14.10. 12:00Z
		const keep = [
			write('arbeit', 1), // jünger als 24 h: alle bleiben
			write('arbeit', 20),
			write('arbeit', 26), // 13.10. 10:00 – letzter des 13.10. unter den älteren
			write('arbeit', 50), // 12.10. 10:00 – einziger des 12.10.
			write('kurs', 30), // anderes Dokument, eigener Tag
		]
		const drop = [write('arbeit', 28), write('arbeit', 30), write('arbeit', 52)]

		const { deleted } = await persistence.snapshot(now)

		expect(snapshotsOf('k1')).toEqual([...keep].sort())
		expect(deleted.map((f) => f.split('/').pop()).sort()).toEqual([...drop].sort())
	})

	it('alte unkomprimierte Snapshots (.bin) werden weiter verglichen und aufgeräumt', async () => {
		const dir = join(dataDir, 'k1', 'snapshots')
		mkdirSync(dir, { recursive: true })
		const doc = docWith({ a: '1' })
		await persistence.store('k1/arbeit@0', doc)
		const legacy = snapshotFileName('arbeit', new Date(now.getTime() - 60 * 60 * 1000)).replace(
			/\.gz$/,
			'',
		)
		writeFileSync(join(dir, legacy), Y.encodeStateAsUpdate(doc))
		const tooOld = snapshotFileName('kurs', new Date(now.getTime() - 8 * DAY)).replace(/\.gz$/, '')
		writeFileSync(join(dir, tooOld), Y.encodeStateAsUpdate(docWith({})))

		const { created } = await persistence.snapshot(now)

		// unverändert gegenüber dem .bin-Snapshot → kein neuer
		expect(created).toEqual([])
		expect(snapshotsOf('k1')).toEqual([legacy])
	})

	it('löscht Snapshots älter als 7 Tage, auch in Räumen ohne Änderungen', async () => {
		const dir = join(dataDir, 'k2', 'snapshots')
		mkdirSync(dir, { recursive: true })
		const old = snapshotFileName('kurs', new Date(now.getTime() - 8 * DAY))
		const young = snapshotFileName('kurs', new Date(now.getTime() - 6 * DAY))
		writeFileSync(join(dir, old), gzipSync(Y.encodeStateAsUpdate(docWith({ x: 'alt' }))))
		writeFileSync(join(dir, young), gzipSync(Y.encodeStateAsUpdate(docWith({ x: 'jung' }))))
		writeFileSync(join(dir, 'notiz.txt'), 'fremde Datei bleibt')

		await persistence.snapshot(now)

		expect(snapshotsOf('k2')).toEqual([young, 'notiz.txt'].sort())
	})

	it('schreibt Snapshots ohne tmp-Reste', async () => {
		await persistence.store('k1/kurs', docWith({ a: '1' }))
		await persistence.snapshot(now)
		expect(snapshotsOf('k1').every((f) => f.endsWith('.bin.gz'))).toBe(true)
	})
})

describe('Generationen', () => {
	it('arbeit@0 liegt in arbeit.bin, höhere Generationen haben eigene Dateien', async () => {
		await persistence.store('k1/arbeit@0', docWith({ g: '0' }))
		expect(existsSync(join(dataDir, 'k1', 'arbeit.bin'))).toBe(true)
		expect(await load('k1/arbeit@0')).toEqual({ g: '0' })
		await persistence.store('k1/arbeit@2', docWith({ g: '2' }))
		expect(readdirSync(join(dataDir, 'k1')).sort()).toEqual(['arbeit.bin', 'arbeit@2.bin'])
		expect(await load('k1/arbeit@2')).toEqual({ g: '2' })
		expect(await load('k1/arbeit@1')).toBeNull()
	})

	it('snapshottet jede Generation unter ihrem Dateinamen', async () => {
		const now = new Date('2026-10-14T12:00:00.000Z')
		await persistence.store('k1/arbeit@3', docWith({ a: '1' }))
		await persistence.store('k1/kurs', docWith({ k: '1' }))
		const { created } = await persistence.snapshot(now)
		expect(created.map((f) => f.split('/').pop()).sort()).toEqual(
			[snapshotFileName('arbeit@3', now), snapshotFileName('kurs', now)].sort(),
		)
	})

	it('hasDocuments/listCourseIds: Räume mit Dokumentdateien', async () => {
		mkdirSync(join(dataDir, 'nur-assets', 'assets'), { recursive: true })
		await persistence.store('k1/kurs', docWith({}))
		await persistence.store('k2/arbeit@1', docWith({}))
		expect((await persistence.listCourseIds()).sort()).toEqual(['k1', 'k2', 'nur-assets'])
		expect(await persistence.hasDocuments('k1')).toBe(true)
		expect(await persistence.hasDocuments('k2')).toBe(true)
		expect(await persistence.hasDocuments('nur-assets')).toBe(false)
		expect(await persistence.hasDocuments('gibt-es-nicht')).toBe(false)
		expect(await persistence.hasDocuments('../k1')).toBe(false)
	})
})

describe('Boards anderer Module (Unterordner des Raums)', () => {
	const AAE = 'second'
	const now = new Date('2026-10-16T12:00:00.000Z')

	it('liegen in <courseId>/<modul>/, Primary bleibt im Raumordner', async () => {
		await persistence.store('k1/kurs', docWith({ m: 'primary' }))
		await persistence.store(`k1/${AAE}/kurs`, docWith({ m: 'aae' }))
		await persistence.store(`k1/${AAE}/arbeit@2`, docWith({ g: '2' }))
		expect(readdirSync(join(dataDir, 'k1')).sort()).toEqual([AAE, 'kurs.bin'].sort())
		expect(readdirSync(join(dataDir, 'k1', AAE)).sort()).toEqual(['arbeit@2.bin', 'kurs.bin'])
		expect(await load('k1/kurs')).toEqual({ m: 'primary' })
		expect(await load(`k1/${AAE}/kurs`)).toEqual({ m: 'aae' })
		expect(await persistence.generationFromFiles('k1', AAE)).toBe(2)
		expect(await persistence.generationFromFiles('k1')).toBe(0)
	})

	it('hasDocuments/listBoards: je Raum und Modul, nur mit Dokumentdateien', async () => {
		mkdirSync(join(dataDir, 'nur-assets', 'assets'), { recursive: true })
		mkdirSync(join(dataDir, 'k3', AAE, 'snapshots'), { recursive: true })
		await persistence.store('k1/kurs', docWith({}))
		await persistence.store(`k1/${AAE}/arbeit@0`, docWith({}))
		await persistence.store(`k2/${AAE}/kurs`, docWith({}))
		expect(await persistence.hasDocuments('k2')).toBe(false)
		expect(await persistence.hasDocuments('k2', AAE)).toBe(true)
		expect(await persistence.hasDocuments('k3', AAE)).toBe(false)
		expect(await persistence.listBoards()).toEqual([
			{ courseId: 'k1', modul: 'primary' },
			{ courseId: 'k1', modul: AAE },
			{ courseId: 'k2', modul: AAE },
		])
	})

	it('Snapshots, Quarantäne und Archive im Ordner des Boards', async () => {
		await persistence.store('k1/kurs', docWith({ a: '1' }))
		await persistence.store(`k1/${AAE}/kurs`, docWith({ b: '1' }))
		await persistence.snapshot(now)
		expect(readdirSync(join(dataDir, 'k1', 'snapshots'))).toEqual([snapshotFileName('kurs', now)])
		expect(readdirSync(join(dataDir, 'k1', AAE, 'snapshots'))).toEqual([
			snapshotFileName('kurs', now),
		])

		const archiv = await persistence.archive(`k1/${AAE}/kurs`)
		expect(archiv).toContain(join('k1', AAE, 'backups', 'kurs-'))
		expect(existsSync(join(dataDir, 'k1', 'kurs.bin'))).toBe(true)

		writeFileSync(join(dataDir, 'k1', AAE, 'arbeit.bin'), 'kein Yjs')
		expect(await load(`k1/${AAE}/arbeit@0`)).toBeNull()
		expect(readdirSync(join(dataDir, 'k1', AAE, 'quarantine'))).toHaveLength(1)
		expect(existsSync(join(dataDir, 'k1', 'quarantine'))).toBe(false)
	})

	it('pruneBackups je Board', async () => {
		const alt = new Date('2026-01-01T00:00:00.000Z')
		for (const dir of [join(dataDir, 'k1', 'backups'), join(dataDir, 'k1', AAE, 'backups')]) {
			mkdirSync(dir, { recursive: true })
			writeFileSync(join(dir, `arbeit-${alt.toISOString().replace(/[:.]/g, '-')}.bin`), 'x')
		}
		expect(await persistence.pruneBackups('k1', now, AAE)).toHaveLength(1)
		expect(readdirSync(join(dataDir, 'k1', 'backups'))).toHaveLength(1)
		expect(await persistence.pruneBackups('k1', now)).toHaveLength(1)
	})
})

describe('archive', () => {
	it('verschiebt die Datei nach backups/<doc>-<ISO>.bin', async () => {
		await persistence.store('k1/arbeit@0', docWith({ a: 'alt' }))
		const target = await persistence.archive('k1/arbeit@0')
		expect(target).toMatch(/[/\\]k1[/\\]backups[/\\]arbeit-\d{4}-.*Z\.bin$/)
		expect(restore(readFileSync(target!))).toEqual({ a: 'alt' })
		expect(existsSync(join(dataDir, 'k1', 'arbeit.bin'))).toBe(false)
	})

	it('nimmt den übergebenen Stand aus dem Speicher statt der Datei', async () => {
		await persistence.store('k1/arbeit@2', docWith({ a: 'datei' }))
		const memory = Y.encodeStateAsUpdate(docWith({ a: 'speicher' }))
		const target = await persistence.archive('k1/arbeit@2', memory)
		expect(target).toMatch(/arbeit@2-.*\.bin$/)
		expect(restore(readFileSync(target!))).toEqual({ a: 'speicher' })
		expect(existsSync(join(dataDir, 'k1', 'arbeit@2.bin'))).toBe(false)
	})

	it('liefert null, wenn es nichts zu archivieren gibt, und überschreibt keine Archive', async () => {
		expect(await persistence.archive('k1/arbeit@5')).toBeNull()
		const a = await persistence.archive('k1/arbeit@5', Y.encodeStateAsUpdate(docWith({ n: '1' })))
		const b = await persistence.archive('k1/arbeit@5', Y.encodeStateAsUpdate(docWith({ n: '2' })))
		expect(a).not.toBe(b)
		expect(readdirSync(join(dataDir, 'k1', 'backups'))).toHaveLength(2)
	})
})
