/**
 * Public trainer guide of a course: where the import puts it (pack vs. server), the manifest entry, and the error for
 * a course that declares a public guide without having one. The committed demo import is checked at the end.
 */
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	leitfadenFeld,
	legeLeitfadenAb,
	OEFFENTLICH_DATEI,
	oeffentlichFehler,
} from '../../scripts/board-content/leitfaden-oeffentlich'
import type { BoardContentManifest, LeitfadenDatei } from '../../src/board/content/types'

const ROOT = resolve(__dirname, '../..')

function ordner() {
	const wurzel = mkdtempSync(join(tmpdir(), 'lf-oeffentlich-'))
	const ausgabe = join(wurzel, 'public', 'board-content', 'kurs')
	const serverDatei = join(wurzel, 'server', 'board-content', 'kurs', 'leitfaden.json')
	mkdirSync(ausgabe, { recursive: true })
	return { ausgabe, serverDatei }
}

describe('legeLeitfadenAb', () => {
	it('public guide: file in the pack, nothing under server/', () => {
		const { ausgabe, serverDatei } = ordner()
		const ziel = legeLeitfadenAb({ ausgabe, serverDatei, oeffentlich: true, text: '{"a":1}' })
		expect(ziel).toBe(join(ausgabe, OEFFENTLICH_DATEI))
		expect(readFileSync(ziel, 'utf8')).toBe('{"a":1}')
		expect(existsSync(serverDatei)).toBe(false)
	})

	it('public guide removes a leftover server file (one source, no drift)', () => {
		const { ausgabe, serverDatei } = ordner()
		legeLeitfadenAb({ ausgabe, serverDatei, oeffentlich: false, text: 'alt' })
		expect(existsSync(serverDatei)).toBe(true)
		legeLeitfadenAb({ ausgabe, serverDatei, oeffentlich: true, text: 'neu' })
		expect(existsSync(serverDatei)).toBe(false)
	})

	it('staff-only guide: file under server/, nothing under public/', () => {
		const { ausgabe, serverDatei } = ordner()
		writeFileSync(join(ausgabe, OEFFENTLICH_DATEI), 'stale')
		const ziel = legeLeitfadenAb({ ausgabe, serverDatei, oeffentlich: false, text: '{"b":2}' })
		expect(ziel).toBe(serverDatei)
		expect(readFileSync(serverDatei, 'utf8')).toBe('{"b":2}')
		expect(existsSync(join(ausgabe, OEFFENTLICH_DATEI))).toBe(false)
	})
})

describe('manifest entry and flag check', () => {
	it('names the file of the pack', () => {
		expect(leitfadenFeld('demo')).toEqual({
			oeffentlich: true,
			url: '/board-content/demo/leitfaden-oeffentlich.json',
		})
	})

	it('flag without a guide is an error with a clear message', () => {
		const fehler = oeffentlichFehler('intro', 'keiner', true)
		expect(fehler).toContain('intro')
		expect(fehler).toContain('leitfadenOeffentlich')
		expect(fehler).toContain('no trainer guide')
	})

	it('no error without the flag or with a guide', () => {
		expect(oeffentlichFehler('intro', 'keiner', false)).toBeNull()
		expect(oeffentlichFehler('demo', 'notizen', true)).toBeNull()
		expect(oeffentlichFehler('kurs', 'adapter', true)).toBeNull()
	})
})

describe('committed imports', () => {
	const pack = (modul: string) => join(ROOT, 'public', 'board-content', modul)

	it('demo: guide in the pack and in the manifest, not under server/', () => {
		const manifest = JSON.parse(
			readFileSync(join(pack('demo'), 'manifest.json'), 'utf8'),
		) as BoardContentManifest
		expect(manifest.leitfaden).toEqual(leitfadenFeld('demo'))
		const datei = JSON.parse(
			readFileSync(join(pack('demo'), OEFFENTLICH_DATEI), 'utf8'),
		) as LeitfadenDatei
		expect(datei.modul).toBe('demo')
		expect(datei.folien).toHaveLength(manifest.frames.length)
		expect(existsSync(join(ROOT, 'server', 'board-content', 'demo', 'leitfaden.json'))).toBe(false)
	})
})

describe('a staff-only guide never lies under public/', () => {
	it('only the leitfaden-oeffentlich.json of a course that declares its guide public is allowed there', () => {
		const files = (folder: string) =>
			readdirSync(resolve(ROOT, folder), { recursive: true, encoding: 'utf8' })
		const allowed = readdirSync(resolve(ROOT, 'public/board-content'))
			.filter((course) => {
				const path = resolve(ROOT, 'public/board-content', course, 'manifest.json')
				return (
					existsSync(path) &&
					(JSON.parse(readFileSync(path, 'utf8')) as BoardContentManifest).leitfaden?.oeffentlich
				)
			})
			.map((course) => `board-content/${course}/${OEFFENTLICH_DATEI}`)
		expect(files('public').filter((f) => /leitfaden/i.test(f) && !allowed.includes(f))).toEqual([])
	})
})
