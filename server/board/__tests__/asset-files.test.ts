/**
 * Dateimuster der Ablage (asset-files.ts): alle Arten aus datei-arten.ts, keine Verwechslung js/json, htm/html.
 */

import { describe, expect, it } from 'vitest'
import { SPEICHER_ENDUNGEN } from '../datei-arten.js'
import { ASSET_FILE_PATTERN, ASSET_FILE_SOURCE, referencedAssetFiles } from '../asset-files.js'

const hex = (c: string) => c.repeat(64)

describe('ASSET_FILE_PATTERN', () => {
	it('nimmt jede Speicherendung an', () => {
		for (const e of SPEICHER_ENDUNGEN)
			expect(ASSET_FILE_PATTERN.test(`${hex('a')}.${e}`), e).toBe(true)
	})
	it('lehnt jpeg, fremde Endungen, Großbuchstaben und kurze Hashes ab', () => {
		expect(ASSET_FILE_PATTERN.test(`${hex('a')}.jpeg`)).toBe(false)
		expect(ASSET_FILE_PATTERN.test(`${hex('a')}.exe`)).toBe(false)
		expect(ASSET_FILE_PATTERN.test(`${hex('a')}.PNG`)).toBe(false)
		expect(ASSET_FILE_PATTERN.test(`${'a'.repeat(63)}.png`)).toBe(false)
		expect(ASSET_FILE_PATTERN.test(`${hex('a')}.png.tmp`)).toBe(false)
	})
})

describe('referencedAssetFiles', () => {
	const text = (datei: string) => `{"src":"/board/assets/k1/${datei}"}`
	it('findet die längere Endung, nicht die kürzere (json/js, html/htm)', () => {
		expect(referencedAssetFiles(text(`${hex('a')}.json`), 'k1')).toEqual(
			new Set([`${hex('a')}.json`]),
		)
		expect(referencedAssetFiles(text(`${hex('a')}.html`), 'k1')).toEqual(
			new Set([`${hex('a')}.html`]),
		)
		expect(referencedAssetFiles(text(`${hex('a')}.js`), 'k1')).toEqual(new Set([`${hex('a')}.js`]))
		expect(referencedAssetFiles(text(`${hex('a')}.htm`), 'k1')).toEqual(
			new Set([`${hex('a')}.htm`]),
		)
	})
	it('findet Dateien aller Arten, auch mehrere', () => {
		const alle = ['mp4', 'webm', 'mov', 'docx', 'xlsx', 'pptx', 'csv', 'yaml', 'yml', 'svg'].map(
			(e, i) => `${String(i).repeat(64)}.${e}`,
		)
		const json = alle.map((d) => text(d)).join('')
		expect(referencedAssetFiles(json, 'k1')).toEqual(new Set(alle))
	})
	it('ignoriert fremde Räume und unbekannte Endungen', () => {
		expect(referencedAssetFiles(`/board/assets/k2/${hex('a')}.png`, 'k1').size).toBe(0)
		expect(referencedAssetFiles(text(`${hex('a')}.exe`), 'k1').size).toBe(0)
		expect(referencedAssetFiles(text(`${hex('a')}.jsx`), 'k1').size).toBe(0)
	})
})

describe('ASSET_FILE_SOURCE', () => {
	it('hat die längste Endung zuerst und eine Wortgrenze', () => {
		expect(ASSET_FILE_SOURCE).toContain('(?![A-Za-z0-9])')
		expect(ASSET_FILE_SOURCE.indexOf('json')).toBeLessThan(ASSET_FILE_SOURCE.indexOf('|js|'))
	})
})
