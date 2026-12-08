import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gruppenVon, modulKonfig, type ModulKonfig } from '../../scripts/board-content/module'

const ROOT = resolve(__dirname, '../..')

const TABELLE: Record<string, ModulKonfig> = {
	alt: {
		name: 'alt',
		order: 2,
		seitenname: 'Alt',
		ordner: 'module/alt/kursboard',
		gruppen: ['a', 'b'],
		leitfaden: 'adapter',
	},
}

describe('Kurse des Content-Imports', () => {
	let tmp: string

	function boardJson(ordner: string, inhalt: object): void {
		mkdirSync(join(tmp, ordner), { recursive: true })
		writeFileSync(join(tmp, ordner, 'board.json'), JSON.stringify(inhalt))
	}

	beforeAll(() => {
		tmp = mkdtempSync(join(tmpdir(), 'modul-test-'))
		boardJson('content-quellen/neu', { name: 'Neu', order: 4, guide: 'staff' })
		boardJson('content-quellen/still', { name: 'Still', order: 5, guide: 'none', rootFolder: true })
		boardJson('content-quellen/alt', { name: 'Alt (board.json)' })
		boardJson('content-quellen/halb', { name: 'Halb' })
		boardJson('woanders/kurs', { name: 'Anderswo', order: 9, guide: 'public', default: true })
	})
	afterAll(() => rmSync(tmp, { recursive: true, force: true }))

	it('ein Kurs ohne Code: content-quellen/<name>/board.json mit name, order und guide genügt', () => {
		expect(modulKonfig('neu', [tmp])).toEqual({
			name: 'neu',
			order: 4,
			seitenname: 'Neu',
			ordner: 'content-quellen/neu',
			standardQuelle: 'repo',
			leitfaden: 'notizen',
		})
		expect(modulKonfig('still', [tmp])).toMatchObject({ leitfaden: 'keiner', rootFolder: true })
	})

	it('die Quelle steht vor dem Repo in den Wurzeln', () => {
		expect(modulKonfig('neu', [join(tmp, 'leer'), tmp]).seitenname).toBe('Neu')
	})

	it('--ordner: die board.json liegt unter <wurzel>/<ordner>/', () => {
		expect(modulKonfig('anders', [tmp], {}, 'woanders/kurs')).toEqual({
			name: 'anders',
			order: 9,
			seitenname: 'Anderswo',
			ordner: 'woanders/kurs',
			standardQuelle: 'repo',
			leitfaden: 'notizen',
			default: true,
		})
	})

	it('ohne Tabelleneintrag sind name, order und guide Pflicht', () => {
		expect(() => modulKonfig('halb', [tmp])).toThrow(/fehlen order, guide/)
	})

	it('ein Tabelleneintrag eines Adapters ist die Grundlage, board.json überschreibt', () => {
		expect(modulKonfig('alt', [], TABELLE)).toBe(TABELLE.alt)
		expect(modulKonfig('alt', [tmp], TABELLE)).toEqual({
			...TABELLE.alt,
			seitenname: 'Alt (board.json)',
			ordner: 'module/alt/kursboard',
			standardQuelle: 'repo',
		})
	})

	it('unbekannte Kurse sind ein Fehler, der die Tabelle der Adapter nennt', () => {
		expect(() => modulKonfig('gibt-es-nicht')).toThrow(
			/content-quellen\/gibt-es-nicht\/board\.json noch ein Eintrag in einer Adapter-Tabelle/,
		)
		expect(() => modulKonfig('gibt-es-nicht', [], TABELLE)).toThrow(/dort: alt/)
	})

	it('demo: kommt allein aus content-quellen/demo/board.json, Leitfaden aus Trainer-Notizen und öffentlich', () => {
		expect(modulKonfig('demo', [ROOT])).toEqual({
			name: 'demo',
			order: 6,
			seitenname: 'Boardwalk demo',
			ordner: 'content-quellen/demo',
			standardQuelle: 'repo',
			leitfaden: 'notizen',
		})
	})

	it('Gruppen kommen aus board.json, sonst aus der Konfiguration; fehlen beide, ist das ein Fehler', () => {
		expect(gruppenVon(TABELLE.alt, {})).toEqual(['a', 'b'])
		expect(gruppenVon(TABELLE.alt, { gruppen: ['c'] })).toEqual(['c'])
		const ohne = modulKonfig('neu', [tmp])
		expect(gruppenVon(ohne, { gruppen: ['x', 'y'] })).toEqual(['x', 'y'])
		expect(() => gruppenVon(ohne, {})).toThrow(/gruppen/)
	})
})
