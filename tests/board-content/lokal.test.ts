import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
	leseLokalJson,
	lokaleFrames,
	mitLokalen,
	ohneDateien,
} from '../../scripts/board-content/lokal'

const GRUPPEN = ['tag01', 'tag10', 'cowork']

const tmp: string[] = []
afterEach(() => {
	for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

function ordner(folien: Record<string, unknown>): string {
	const dir = mkdtempSync(join(tmpdir(), 'lokal-'))
	tmp.push(dir)
	for (const [name, json] of Object.entries(folien)) {
		mkdirSync(join(dir, name))
		writeFileSync(join(dir, name, 'folie.html'), '<!DOCTYPE html><html><body></body></html>')
		writeFileSync(join(dir, name, 'lokal.json'), JSON.stringify(json))
	}
	return dir
}

const LAGE = { x: 100, y: 200, w: 3200, h: 2400 }

describe('lokaleFrames', () => {
	it('liest die Ordner als Frames wie aus board.json, nach Name sortiert, mit lokal-Kennung', () => {
		const dir = ordner({
			'b-zwei': { titel: ' Zwei ', gruppe: 'tag10', ...LAGE },
			'a-eins': { titel: 'Eins', gruppe: 'tag01', ...LAGE, hinweis: 'nur für Menschen' },
		})
		expect(lokaleFrames(dir, GRUPPEN)).toEqual([
			{
				frame: 'lokal-a-eins',
				titel: 'Eins',
				x: 100,
				y: 200,
				breite: 3200,
				höhe: 2400,
				gruppe: 'tag01',
				folie: 'lokal/a-eins',
				lokal: true,
			},
			expect.objectContaining({ frame: 'lokal-b-zwei', titel: 'Zwei', folie: 'lokal/b-zwei' }),
		])
		expect(lokaleFrames(join(dir, 'gibt-es-nicht'), GRUPPEN)).toEqual([])
	})

	it('lehnt fehlenden Titel, unbekannte Gruppe, ungültige Maße, Ordnernamen und fehlende folie.html ab', () => {
		const pfad = (json: unknown) => {
			const dir = ordner({ x: json })
			return join(dir, 'x', 'lokal.json')
		}
		expect(() => leseLokalJson(pfad({ gruppe: 'tag10', ...LAGE }), GRUPPEN)).toThrow(/titel/)
		expect(() => leseLokalJson(pfad({ titel: 'T', gruppe: 'tag11', ...LAGE }), GRUPPEN)).toThrow(
			/Gruppe „tag11“/,
		)
		expect(() =>
			leseLokalJson(pfad({ titel: 'T', gruppe: 'tag10', ...LAGE, w: 0 }), GRUPPEN),
		).toThrow(/„w“/)
		expect(() =>
			leseLokalJson(pfad({ titel: 'T', gruppe: 'tag10', ...LAGE, y: '5' }), GRUPPEN),
		).toThrow(/„y“/)
		const gross = ordner({ Gross: { titel: 'T', gruppe: 'tag10', ...LAGE } })
		expect(() => lokaleFrames(gross, GRUPPEN)).toThrow(/Ordnername/)
		const ohne = ordner({ leer: { titel: 'T', gruppe: 'tag10', ...LAGE } })
		rmSync(join(ohne, 'leer', 'folie.html'))
		expect(() => lokaleFrames(ohne, GRUPPEN)).toThrow(/ohne folie.html/)
	})
})

describe('mitLokalen', () => {
	const f = (folie: string, lokal = false) => ({
		folie,
		gruppe: folie
			.replace(/^lokal\//, '')
			.split('/')[0]
			.split('-')[0],
		...(lokal ? { lokal: true as const } : {}),
	})

	it('sortiert lokale Folien ans Ende ihrer Gruppe, die Reihenfolge der Quelle bleibt', () => {
		const quelle = [f('tag01/02-b'), f('tag01/01-a'), f('tag10/08-ende'), f('cowork/01-x')]
		const lokale = [f('lokal/tag10-beispiel', true), f('lokal/tag01-test', true)]
		expect(mitLokalen(quelle, lokale, GRUPPEN).map((x) => x.folie)).toEqual([
			'tag01/02-b',
			'tag01/01-a',
			'lokal/tag01-test',
			'tag10/08-ende',
			'lokal/tag10-beispiel',
			'cowork/01-x',
		])
	})

	it('doppelte Slugs sind ein Fehler', () => {
		expect(() => mitLokalen([f('lokal/tag10-a')], [f('lokal/tag10-a', true)], GRUPPEN)).toThrow(
			/doppelt/,
		)
	})
})

describe('ohneDateien', () => {
	it('lässt externe Adressen und #-Verweise durch, Dateien nicht', () => {
		const adressen = ohneDateien('/x/folie.html')
		expect(adressen.url('https://example.com/a.png', '/x')).toBe('https://example.com/a.png')
		expect(adressen.url('#pfeil', '/x')).toBe('#pfeil')
		expect(() => adressen.url('bild.png', '/x')).toThrow(/keine Dateien/)
		expect(() => adressen.url('/fonts-schulung/a.otf', '/x')).toThrow(/keine Dateien/)
	})
})
