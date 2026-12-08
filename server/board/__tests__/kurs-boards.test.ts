/**
 * Metadaten der Kurs-Boards (kurs-boards.ts): Name, ID, Link-Token, Eingaben, Laden und Speichern; dazu der
 * Gast-Zweig von kontoAusSitzung (server/auth.ts), der Raum und Link-Version aus der signierten Gast-Form nimmt.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { setupAuth, type AuthFixture } from './helpers.js'

let fx: AuthFixture
let kb: typeof import('../kurs-boards.js')
let auth: typeof import('../../auth.js')
let rooms: typeof import('../rooms.js')
let module_: typeof import('../module.js')

beforeAll(async () => {
	fx = await setupAuth()
	kb = await import('../kurs-boards.js')
	auth = await import('../../auth.js')
	rooms = await import('../rooms.js')
	module_ = await import('../module.js')
})
afterAll(() => fx.cleanup())

const eingabe = (id: string) => ({
	id,
	modul: 'trail' as const,
	datum: '2026-11-19',
	trainer: 'Mara',
	gruppe: '3',
	stand: 'trail@3f2a9c1b7e4d',
	erstelltVon: { email: 'tina@example.com', name: 'Tina Trainer' },
})

describe('Name, ID und Link-Token', () => {
	it('Name nach dem Standardmuster: Datum, Modulname, Trainer, Gruppe', () => {
		expect(
			kb.kursBoardName({ datum: '2026-11-19', modul: 'trail', trainer: 'Mara', gruppe: '3' }),
		).toBe('2026-11-19 Trail Mara Gruppe 3')
		expect(
			kb.kursBoardName({
				datum: '2027-01-05',
				modul: 'second',
				trainer: 'Tina',
				gruppe: 'A',
			}),
		).toBe('2027-01-05 Second Tina Gruppe A')
	})

	it('ID k-<datum>-<modul>-<6 Hex>: gültiger Raum, Kurs-Board-Raum, reserviert', async () => {
		const ids = new Set<string>()
		const alle = (await import('../courses.js')).courses().courses.map((c) => c.id)
		for (const modul of alle) {
			const id = kb.neueKursBoardId('2026-11-19', modul)
			expect(id).toMatch(new RegExp(`^k-2026-11-19-${modul}-[0-9a-f]{6}$`))
			expect(kb.KURS_BOARD_ID.test(id)).toBe(true)
			expect(rooms.isValidCourseId(id)).toBe(true)
			expect(module_.istKursBoardRaum(id)).toBe(true)
			expect(module_.istReservierterRaum(id)).toBe(true)
			ids.add(id)
		}
		expect(ids.size).toBe(alle.length)
		for (const kaputt of [
			'k-2026-11-19-trail-3f9a1',
			'k-2026-11-19-Trail-3f9a1c',
			'k1',
			'k-../x',
		]) {
			expect(kb.KURS_BOARD_ID.test(kaputt), kaputt).toBe(false)
		}
	})

	it('Link-Token: 24 Byte Zufall als base64url (32 Zeichen), jedes Mal neu', () => {
		const a = kb.neuesLinkToken()
		const b = kb.neuesLinkToken()
		expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/)
		expect(Buffer.from(a, 'base64url')).toHaveLength(24)
		expect(a).not.toBe(b)
		expect(kb.LINK_TOKEN.test(a)).toBe(true)
	})
})

describe('Eingaben (Trainer, Gruppe, Gastname, Datum)', () => {
	it('getrimmt, 1 bis 40 Zeichen (Codepunkte)', () => {
		expect(kb.textFeld('  Mara  ')).toBe('Mara')
		expect(kb.textFeld('Jürgen Groß')).toBe('Jürgen Groß')
		expect(kb.textFeld('x'.repeat(40))).toBe('x'.repeat(40))
		expect(kb.textFeld('😀'.repeat(40))).toBe('😀'.repeat(40))
		for (const leer of ['', '   ', ' ']) expect(kb.textFeld(leer), JSON.stringify(leer)).toBeNull()
		expect(kb.textFeld('x'.repeat(41))).toBeNull()
		expect(kb.textFeld('😀'.repeat(41))).toBeNull()
	})

	it('keine Steuer- und Formatzeichen (Zeilenumbruch, Tab, NUL, Richtungswechsel, Nullbreite)', () => {
		for (const s of ['a\nb', 'a\tb', 'a\u0000b', 'a‮b', 'a​b', 'a b', 'a\u007fb']) {
			expect(kb.textFeld(s), JSON.stringify(s)).toBeNull()
		}
	})

	it('nur Zeichenketten', () => {
		for (const w of [undefined, null, 3, ['Mara'], { name: 'x' }])
			expect(kb.textFeld(w)).toBeNull()
	})

	it('Datum YYYY-MM-DD als echtes Kalenderdatum', () => {
		for (const d of ['2026-11-19', '2028-02-29', '2026-01-01'])
			expect(kb.gueltigesDatum(d), d).toBe(true)
		for (const d of [
			'2026-02-30',
			'2027-02-29',
			'2026-13-01',
			'2026-00-10',
			'26-11-19',
			' 2026-11-19',
			'2026-11-19T00:00',
			20261119,
		]) {
			expect(kb.gueltigesDatum(d), String(d)).toBe(false)
		}
	})
})

describe('KursBoardStore', () => {
	it('anlegen schreibt kurs-boards.json atomar; ein neuer Store liest dasselbe', () => {
		const datei = join(fx.authDir, 'eins.json')
		const store = new kb.KursBoardStore(datei)
		const board = store.anlegen(eingabe('k-2026-11-19-trail-aaaaaa'))
		expect(board).toMatchObject({
			id: 'k-2026-11-19-trail-aaaaaa',
			modul: 'trail',
			name: '2026-11-19 Trail Mara Gruppe 3',
			stand: 'trail@3f2a9c1b7e4d',
			erstelltVon: { email: 'tina@example.com', name: 'Tina Trainer' },
			link: { version: 1, erneuertAm: null },
		})
		expect(board.link.token).toMatch(kb.LINK_TOKEN)
		expect(Date.parse(board.erstelltAm)).not.toBeNaN()
		const json = JSON.parse(readFileSync(datei, 'utf-8'))
		expect(json.version).toBe(1)
		expect(json.boards[board.id]).toEqual(board)
		expect(readdirSync(fx.authDir).filter((f) => f.includes('.tmp'))).toEqual([])
		expect(new kb.KursBoardStore(datei).get(board.id)).toEqual(board)
		expect(store.alle()).toEqual([board])
	})

	it('liefert Kopien: Änderungen am Ergebnis ändern den Speicher nicht', () => {
		const store = new kb.KursBoardStore(join(fx.authDir, 'kopien.json'))
		const board = store.anlegen(eingabe('k-2026-11-19-trail-bbbbbb'))
		board.link.version = 99
		store.get(board.id)!.link.token = 'x'
		expect(store.get(board.id)!.link.version).toBe(1)
		expect(store.perToken(board.link.token)?.id).toBe(board.id)
	})

	it('dieselbe ID zweimal: Fehler; unbekannte ID: null', () => {
		const store = new kb.KursBoardStore(join(fx.authDir, 'doppelt.json'))
		store.anlegen(eingabe('k-2026-11-19-trail-cccccc'))
		expect(() => store.anlegen(eingabe('k-2026-11-19-trail-cccccc'))).toThrow()
		expect(store.get('k-2026-11-19-trail-ffffff')).toBeNull()
		expect(store.linkErneuern('k-2026-11-19-trail-ffffff')).toBeNull()
	})

	it('perToken: nur das exakte Token; unbekannt, zu kurz oder anders geformt null', () => {
		const store = new kb.KursBoardStore(join(fx.authDir, 'token.json'))
		const a = store.anlegen(eingabe('k-2026-11-19-trail-dddddd'))
		const b = store.anlegen(eingabe('k-2026-11-19-trail-eeeeee'))
		expect(store.perToken(a.link.token)?.id).toBe(a.id)
		expect(store.perToken(b.link.token)?.id).toBe(b.id)
		for (const t of [
			'',
			a.link.token.slice(1),
			a.link.token + 'A',
			a.link.token.toUpperCase(),
			'../' + a.link.token,
			kb.neuesLinkToken(),
		]) {
			if (t === a.link.token) continue
			expect(store.perToken(t), t).toBeNull()
		}
	})

	it('linkErneuern: neues Token, Version + 1, Zeitpunkt; das alte Token greift nicht mehr', () => {
		const store = new kb.KursBoardStore(join(fx.authDir, 'erneuern.json'))
		const alt = store.anlegen(eingabe('k-2026-11-19-trail-abcdef'))
		const neu = store.linkErneuern(alt.id)!
		expect(neu.link.version).toBe(2)
		expect(neu.link.token).not.toBe(alt.link.token)
		expect(neu.link.token).toMatch(kb.LINK_TOKEN)
		expect(Date.parse(neu.link.erneuertAm!)).not.toBeNaN()
		expect(store.perToken(alt.link.token)).toBeNull()
		expect(store.perToken(neu.link.token)?.id).toBe(alt.id)
		expect(new kb.KursBoardStore(join(fx.authDir, 'erneuern.json')).get(alt.id)!.link.version).toBe(
			2,
		)
	})

	it('kaputte Datei: Fehler beim Lesen, sie wird nie überschrieben', () => {
		const datei = join(fx.authDir, 'kaputt.json')
		writeFileSync(datei, '{ "version": 1, "boards": { kaputt')
		const store = new kb.KursBoardStore(datei)
		expect(() => store.get('k-2026-11-19-trail-aaaaaa')).toThrow(/kurs-boards|kaputt\.json/)
		expect(() => store.anlegen(eingabe('k-2026-11-19-trail-aaaaaa'))).toThrow()
		expect(readFileSync(datei, 'utf-8')).toBe('{ "version": 1, "boards": { kaputt')
	})

	it('ohne Datei: leer, und erst anlegen schreibt eine', () => {
		const datei = join(fx.authDir, 'neu', 'kurs-boards.json')
		const store = new kb.KursBoardStore(datei)
		expect(store.alle()).toEqual([])
		expect(existsSync(datei)).toBe(false)
		store.anlegen(eingabe('k-2026-11-19-trail-123456'))
		expect(existsSync(datei)).toBe(true)
	})

	it('der Standard-Store liegt neben users.json (AUTH_DATA_DIR)', () => {
		const board = kb.kursBoards().anlegen(eingabe('k-2026-11-19-trail-a1b2c3'))
		const json = JSON.parse(readFileSync(join(fx.authDir, 'kurs-boards.json'), 'utf-8'))
		expect(json.boards[board.id].link.token).toBe(board.link.token)
	})
})

describe('kontoAusSitzung für Gäste', () => {
	it('Raum und Modul aus dem Kurs-Board, nur solange die Link-Version stimmt', () => {
		const board = kb.kursBoards().anlegen({
			...eingabe('k-2026-11-19-trail-0a0b0c'),
			modul: 'trail',
		})
		const email = `gast/${board.id}/1/0123456789abcdef`
		expect(auth.kontoAusSitzung({ email, name: 'Gina Gast', role: 'teilnehmer' })).toEqual({
			email,
			name: 'Gina Gast',
			role: 'teilnehmer',
			courseId: board.id,
			modul: 'trail',
			gast: true,
		})
		kb.kursBoards().linkErneuern(board.id)
		expect(auth.kontoAusSitzung({ email, name: 'Gina Gast', role: 'teilnehmer' })).toBeNull()
		const neu = `gast/${board.id}/2/0123456789abcdef`
		expect(auth.kontoAusSitzung({ email: neu, name: 'Gina', role: 'teilnehmer' })?.courseId).toBe(
			board.id,
		)
	})

	it('null bei anderer Rolle als teilnehmer, unbekanntem Board und kaputter Form', () => {
		const board = kb.kursBoards().anlegen(eingabe('k-2026-11-19-trail-0d0e0f'))
		const gut = `gast/${board.id}/1/0123456789abcdef`
		expect(auth.kontoAusSitzung({ email: gut, name: 'G', role: 'trainer' })).toBeNull()
		expect(auth.kontoAusSitzung({ email: gut, name: 'G', role: 'freelancer' })).toBeNull()
		for (const email of [
			`gast/k-2026-11-19-trail-ffffff/1/0123456789abcdef`,
			`gast/${board.id}/0/0123456789abcdef`,
			`gast/${board.id}/01/0123456789abcdef`,
			`gast/${board.id}/1/0123456789abcde`,
			`gast/${board.id}/1/0123456789abcdef/x`,
			`Gast/${board.id}/1/0123456789abcdef`,
			`gast/${board.id}/1`,
			`gast/../${board.id}/1/0123456789abcdef`,
			'gast/001/1/0123456789abcdef',
		]) {
			expect(auth.kontoAusSitzung({ email, name: 'G', role: 'teilnehmer' }), email).toBeNull()
		}
	})
})

describe('Name nach dem Muster der Installation (BOARD_NAME_PATTERN)', () => {
	afterEach(() => {
		delete process.env.BOARD_NAME_PATTERN
	})

	it('folgt dem Muster aus der Umgebung; der gespeicherte Name ändert sich später nicht', () => {
		process.env.BOARD_NAME_PATTERN = '{date} Workshop {course} {trainer} Gruppe {group}'
		const name = kb.kursBoardName({
			datum: '2026-11-19',
			modul: 'trail',
			trainer: 'Tina',
			gruppe: '1',
		})
		expect(name).toBe('2026-11-19 Workshop Trail Tina Gruppe 1')
		delete process.env.BOARD_NAME_PATTERN
		expect(name).toBe('2026-11-19 Workshop Trail Tina Gruppe 1')
	})
})
