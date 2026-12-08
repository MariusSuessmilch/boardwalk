// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	bestimmeZiel,
	brauchtKursBoardListe,
	boardModul,
	gemerktesModul,
	GEMERKTES_MODUL_KEY,
	gueltigesModul,
	kursIndexAusDatei,
	ladeKursBoards,
	ladeKursIndex,
	ladeManifest,
	ladeStandManifest,
	ladeZielManifest,
	leitfadenUrl,
	manifestUrl,
	manifestUrlVomServer,
	merkeModul,
	setzeKursIndex,
	standardModul,
	wurzelOrdnerModul,
	standManifestUrl,
	type KursBoardEintrag,
} from './modul'

const AAE = 'second'
const BOARDS = [
	{ modul: 'primary', name: 'Primary' },
	{ modul: AAE, name: 'Second' },
]

describe('Modul-Auswahl', () => {
	it('Manifest- und Leitfaden-URL folgen dem Modul', () => {
		expect(manifestUrl('second')).toBe('/board-content/second/manifest.json')
		expect(manifestUrl(standardModul())).toBe('/board-content/primary/manifest.json')
		expect(leitfadenUrl('second')).toBe('/board/leitfaden/second')
	})

	it('das Modul kommt aus dem Nutzer; ohne Angabe gilt primary', () => {
		expect(boardModul({ modul: 'second' }, '', false)).toBe('second')
		expect(boardModul({}, '', false)).toBe('primary')
		expect(boardModul({ modul: '../geheim' }, '', false)).toBe('primary')
	})

	it('?modul= wählt nur im Dev-Server ohne Anmeldung', () => {
		const suche = '?dev=1&modul=second'
		expect(boardModul(null, suche, true)).toBe('second')
		expect(boardModul(null, suche, false)).toBe('primary')
		// angemeldet zählt der Nutzer, nicht die Adresse
		expect(boardModul({ modul: 'primary' }, suche, true)).toBe('primary')
		expect(boardModul(null, '?dev=1', true)).toBe('primary')
	})

	it('Staff: ?modul= aus der Boardliste, sonst die gemerkte Wahl, sonst das eigene Modul', () => {
		const trainer = { modul: 'primary', boards: BOARDS }
		expect(boardModul(trainer, `?modul=${AAE}`, false)).toBe(AAE)
		expect(boardModul(trainer, '', false, AAE)).toBe(AAE)
		// Adresse vor gemerkter Wahl
		expect(boardModul(trainer, '?modul=primary', false, AAE)).toBe('primary')
		expect(boardModul(trainer, '', false)).toBe('primary')
		expect(boardModul({ modul: AAE, boards: BOARDS }, '', false)).toBe(AAE)
		// nur Module aus der Boardliste
		expect(boardModul(trainer, '?modul=gibt-es-nicht', false, '../x')).toBe('primary')
		expect(boardModul(trainer, '?modul=gibt-es-nicht', false, AAE)).toBe(AAE)
	})

	it('Teilnehmer: immer das eigene Modul, ?modul= und gemerkte Wahl zählen nicht', () => {
		expect(boardModul({ modul: 'primary' }, `?modul=${AAE}`, false, AAE)).toBe('primary')
		expect(boardModul({ modul: AAE }, '?modul=primary', true, 'primary')).toBe(AAE)
		expect(boardModul({ modul: AAE, boards: [] }, '?modul=primary', false)).toBe(AAE)
	})

	it('Modulnamen aus der Adresse: nur Ordnernamen', () => {
		expect(gueltigesModul('second')).toBe('second')
		for (const boese of ['', '../x', 'A/B', 'a b', 'x'.repeat(41), null, undefined]) {
			expect(gueltigesModul(boese)).toBe('primary')
		}
	})
})

describe('ladeManifest', () => {
	const manifest = { version: 1, modul: 'second', frames: [] }

	it('lädt das Manifest des Moduls', async () => {
		const fetchFn = vi.fn(async () => new Response(JSON.stringify(manifest)))
		await expect(ladeManifest('second', fetchFn)).resolves.toEqual(manifest)
		expect(fetchFn).toHaveBeenCalledWith('/board-content/second/manifest.json')
	})

	it('fehlendes Manifest (404) gibt eine verständliche Meldung', async () => {
		const fetchFn = vi.fn(async () => new Response('nicht da', { status: 404 }))
		await expect(ladeManifest('second', fetchFn)).rejects.toThrow(
			/Für den Kurs „second“ liegt noch kein Board-Inhalt vor/,
		)
	})

	it('liefert der Server statt der Datei die Startseite (SPA-Fallback), gilt es als fehlend', async () => {
		const fetchFn = vi.fn(async () => new Response('<!doctype html><html></html>'))
		await expect(ladeManifest('second', fetchFn)).rejects.toThrow(
			/liegt noch kein Board-Inhalt vor/,
		)
	})

	it('Netzfehler: eigene Meldung', async () => {
		const fetchFn = vi.fn(async () => {
			throw new TypeError('Failed to fetch')
		})
		await expect(ladeManifest('primary', fetchFn)).rejects.toThrow(/keine Verbindung/)
	})
})

describe('Modul merken', () => {
	afterEach(() => {
		vi.restoreAllMocks()
		localStorage.clear()
	})

	it('merkt die Wahl im localStorage', () => {
		expect(gemerktesModul()).toBeNull()
		merkeModul(AAE)
		expect(localStorage.getItem(GEMERKTES_MODUL_KEY)).toBe(AAE)
		expect(gemerktesModul()).toBe(AAE)
	})

	it('ohne Speicher (privates Fenster, gesperrt): kein Fehler, nichts gemerkt', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new DOMException('gesperrt', 'SecurityError')
		})
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('voll', 'QuotaExceededError')
		})
		expect(() => merkeModul(AAE)).not.toThrow()
		expect(gemerktesModul()).toBeNull()
	})
})

describe('Board-Ziel', () => {
	const STAND = 'trail@0123456789ab'
	const ID = 'k-2026-11-19-trail-3f9a1c'
	const FREMD = 'k-2026-11-19-primary-aaaaaa'
	const kursBoard = {
		id: ID,
		name: '2026-11-19 Trail Mara Gruppe 3',
		stand: STAND,
	}
	const liste: KursBoardEintrag[] = [
		{ id: ID, modul: 'trail', name: kursBoard.name, stand: STAND },
		{ id: FREMD, modul: 'primary', name: 'Fremd', stand: 'primary@ffffffffffff' },
	]
	const gast = { role: 'teilnehmer', courseId: ID, modul: 'trail', gast: true, kursBoard }
	const trainer = { role: 'trainer', courseId: '001', modul: 'primary', boards: BOARDS }
	const freelancer = { ...trainer, role: 'freelancer' }

	it('Gast: sein Kurs-Board mit eingefrorenem Manifest', () => {
		expect(bestimmeZiel(gast, '', false)).toEqual({
			ziel: {
				art: 'kurs-board',
				raum: ID,
				modul: 'trail',
				manifestUrl: `/board/inhalt/${STAND}/manifest.json`,
				name: kursBoard.name,
				stand: STAND,
			},
		})
	})

	it('Gast bleibt auf seinem Board: ?board=, ?vorlage=, ?modul= und gemerkte Wahl zählen nicht', () => {
		const such = `?board=${FREMD}&vorlage=primary&modul=primary&stand=x`
		const ergebnis = bestimmeZiel(gast, such, false, 'primary', liste)
		expect(ergebnis).toMatchObject({ ziel: { art: 'kurs-board', raum: ID, modul: 'trail' } })
		expect(brauchtKursBoardListe(gast, such)).toBe(false)
	})

	it('eingeladener Teilnehmer mit kursBoard: dasselbe, Modul aus dem Stand wenn user.modul fehlt', () => {
		const t = { role: 'teilnehmer', courseId: ID, kursBoard }
		expect(bestimmeZiel(t, '', false)).toMatchObject({
			ziel: { art: 'kurs-board', raum: ID, modul: 'trail' },
		})
	})

	it('ungültiger Stand oder ungültige ID in der Anmeldung: Fehler', () => {
		for (const kb of [
			{ ...kursBoard, stand: 'trail@XYZ' },
			{ ...kursBoard, stand: '../x@0123456789ab' },
			{ ...kursBoard, id: '../x' },
		]) {
			expect(bestimmeZiel({ ...gast, kursBoard: kb }, '', false)).toHaveProperty('fehler')
		}
	})

	it('Staff mit ?board=: Modul, Stand und Name aus der Liste', () => {
		expect(brauchtKursBoardListe(trainer, `?board=${ID}`)).toBe(true)
		expect(brauchtKursBoardListe(trainer, '?modul=primary')).toBe(false)
		expect(brauchtKursBoardListe(null, `?board=${ID}`)).toBe(false)
		// ?modul= und gemerkte Wahl zählen im Kurs-Board nicht
		expect(bestimmeZiel(trainer, `?board=${ID}&modul=primary`, false, 'primary', liste)).toEqual({
			ziel: {
				art: 'kurs-board',
				raum: ID,
				modul: 'trail',
				manifestUrl: `/board/inhalt/${STAND}/manifest.json`,
				name: kursBoard.name,
				stand: STAND,
			},
		})
		expect(bestimmeZiel(freelancer, `?board=${FREMD}`, false, null, liste)).toMatchObject({
			ziel: { art: 'kurs-board', raum: FREMD, modul: 'primary' },
		})
	})

	it('Staff mit unbekannter, ungültiger oder nicht geladener ?board=: Fehler, kein Rückfall auf den eigenen Raum', () => {
		for (const such of [
			`?board=k-2026-01-01-trail-000000`,
			'?board=../x',
			'?board=001',
			'?board=',
		]) {
			expect(bestimmeZiel(trainer, such, false, null, liste)).toHaveProperty('fehler')
		}
		expect(bestimmeZiel(trainer, `?board=${ID}`, false, null, null)).toHaveProperty('fehler')
		expect(bestimmeZiel(trainer, `?board=${ID}`, false, null, [])).toHaveProperty('fehler')
	})

	it('Liste mit ungültigem Stand: Fehler', () => {
		const kaputt = [{ ...liste[0], stand: 'trail@zzz' }]
		expect(bestimmeZiel(trainer, `?board=${ID}`, false, null, kaputt)).toHaveProperty('fehler')
	})

	it('Staff mit ?vorlage=: Raum vorlage, aktuelles Manifest; Freelancer nur lesend', () => {
		expect(bestimmeZiel(trainer, `?vorlage=${AAE}`, false, 'primary')).toEqual({
			ziel: {
				art: 'vorlage',
				raum: 'vorlage',
				modul: AAE,
				manifestUrl: `/board-content/${AAE}/manifest.json`,
			},
		})
		const f = bestimmeZiel(freelancer, `?vorlage=${AAE}`, false)
		expect(f).toMatchObject({ ziel: { art: 'vorlage', nurLesen: true } })
		expect(bestimmeZiel(trainer, `?vorlage=${AAE}`, false)).not.toHaveProperty('ziel.nurLesen')
	})

	it('?vorlage= mit unbekanntem Modul oder Modul außerhalb der Boardliste: Fehler', () => {
		for (const such of ['?vorlage=gibt-es-nicht', '?vorlage=../x', '?vorlage=trail', '?vorlage=']) {
			expect(bestimmeZiel(trainer, such, false)).toHaveProperty('fehler')
		}
	})

	it('?vorlage= und ?board= zählen nur für Staff', () => {
		const t = { role: 'teilnehmer', courseId: '010', modul: 'primary' }
		expect(bestimmeZiel(t, `?vorlage=primary&board=${ID}`, false)).toMatchObject({
			ziel: { art: 'raum', raum: '010', modul: 'primary' },
		})
		expect(bestimmeZiel(null, `?vorlage=primary&board=${ID}`, true)).toMatchObject({
			ziel: { art: 'raum', modul: 'primary' },
		})
	})

	it('Staff ohne Angabe (Start): Vorlage des gemerkten Moduls, sonst des eigenen, sonst des ersten', () => {
		expect(bestimmeZiel(trainer, '', false)).toEqual({
			ziel: {
				art: 'vorlage',
				raum: 'vorlage',
				modul: 'primary',
				manifestUrl: '/board-content/primary/manifest.json',
				start: true,
			},
		})
		expect(bestimmeZiel(trainer, '', false, AAE)).toMatchObject({
			ziel: { art: 'vorlage', modul: AAE, start: true },
		})
		// gemerktes Modul ohne Vorlage zählt nicht; eigenes Modul ohne Vorlage: das erste der Liste
		expect(bestimmeZiel(trainer, '?x=1', false, 'trail')).toMatchObject({
			ziel: { art: 'vorlage', modul: 'primary' },
		})
		expect(bestimmeZiel({ ...trainer, modul: 'trail' }, '', false)).toMatchObject({
			ziel: { art: 'vorlage', modul: BOARDS[0].modul, start: true },
		})
		expect(bestimmeZiel(freelancer, '', false)).toMatchObject({
			ziel: { art: 'vorlage', nurLesen: true, start: true },
		})
		// gezielt geöffnete Vorlage ist kein Start
		expect(bestimmeZiel(trainer, `?vorlage=${AAE}`, false)).not.toHaveProperty('ziel.start')
		// Staff ohne Boardliste: wie bisher der eigene Raum
		expect(bestimmeZiel({ ...trainer, boards: [] }, '', false)).toMatchObject({
			ziel: { art: 'raum', raum: '001', modul: 'primary' },
		})
	})

	it('das Board des eigenen Raums: Staff nur über ?modul=, Teilnehmer mit Konto immer', () => {
		expect(bestimmeZiel(trainer, `?modul=${AAE}`, false, 'primary')).toEqual({
			ziel: {
				art: 'raum',
				raum: '001',
				modul: AAE,
				manifestUrl: `/board-content/${AAE}/manifest.json`,
			},
		})
		// ?modul= außerhalb der Boardliste: der eigene Raum mit der gemerkten Wahl bzw. dem eigenen Modul
		expect(bestimmeZiel(trainer, '?modul=trail', false, AAE)).toMatchObject({
			ziel: { art: 'raum', raum: '001', modul: AAE },
		})
		expect(
			bestimmeZiel({ role: 'teilnehmer', courseId: '010', modul: AAE }, '?modul=primary', false),
		).toMatchObject({
			ziel: { art: 'raum', raum: '010', modul: AAE },
		})
		expect(bestimmeZiel(null, `?dev=1&modul=${AAE}`, true)).toMatchObject({
			ziel: { art: 'raum', modul: AAE },
		})
	})
})

describe('Folienstand', () => {
	it('nur <modul>@<12 Hex>', () => {
		expect(standManifestUrl('trail@0123456789ab')).toBe(
			'/board/inhalt/trail@0123456789ab/manifest.json',
		)
		for (const boese of [
			'trail@0123456789a',
			'trail@0123456789abc',
			'trail@0123456789AB',
			'Trail@0123456789ab',
			'../x@0123456789ab',
			'trail/x@0123456789ab',
			'x'.repeat(41) + '@0123456789ab',
			'',
			null,
			undefined,
		]) {
			expect(standManifestUrl(boese)).toBeNull()
		}
	})

	it('ladeStandManifest: ungültiger Stand wird nicht abgerufen', async () => {
		const fetchFn = vi.fn()
		await expect(ladeStandManifest('../x', fetchFn)).rejects.toThrow(/ungültig/)
		expect(fetchFn).not.toHaveBeenCalled()
	})

	it('ladeZielManifest: Kurs-Board vom Stand, Raum und Vorlage vom aktuellen Modul', async () => {
		const manifest = { version: 1, frames: [] }
		const fetchFn = vi.fn(async () => new Response(JSON.stringify(manifest)))
		const stand = 'trail@0123456789ab'
		await ladeZielManifest(
			{
				art: 'kurs-board',
				raum: 'k-x',
				modul: 'trail',
				manifestUrl: standManifestUrl(stand)!,
				name: 'N',
				stand,
			},
			fetchFn,
		)
		expect(fetchFn).toHaveBeenLastCalledWith(`/board/inhalt/${stand}/manifest.json`)
		await ladeZielManifest(
			{
				art: 'vorlage',
				raum: 'vorlage',
				modul: 'trail',
				manifestUrl: '/board-content/trail/manifest.json',
			},
			fetchFn,
		)
		expect(fetchFn).toHaveBeenLastCalledWith('/board-content/trail/manifest.json')
		const weg = vi.fn(async () => new Response('', { status: 404 }))
		await expect(
			ladeZielManifest(
				{
					art: 'kurs-board',
					raum: 'k-x',
					modul: 'trail',
					manifestUrl: 'x',
					name: 'Gruppe 3',
					stand,
				},
				weg,
			),
		).rejects.toThrow(/Kurs-Board „Gruppe 3“ liegt noch kein Board-Inhalt vor/)
	})
})

describe('ladeKursBoards', () => {
	it('liest die Liste und behält nur die nötigen Felder', async () => {
		const fetchFn = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						boards: [
							{
								id: 'k-a',
								modul: 'trail',
								name: 'N',
								stand: 'trail@0123456789ab',
								link: { token: 'x' },
							},
							{ id: 5 },
						],
					}),
				),
		)
		await expect(ladeKursBoards(fetchFn)).resolves.toEqual([
			{ id: 'k-a', modul: 'trail', name: 'N', stand: 'trail@0123456789ab' },
		])
		expect(fetchFn).toHaveBeenCalledWith('/board/kurs-boards', { credentials: 'same-origin' })
	})

	it('Fehler mit Grund: HTTP-Status, Netz, unlesbar', async () => {
		await expect(ladeKursBoards(async () => new Response('', { status: 403 }))).rejects.toThrow(
			/HTTP 403/,
		)
		await expect(
			ladeKursBoards(async () => {
				throw new TypeError('x')
			}),
		).rejects.toThrow(/keine Verbindung/)
		await expect(ladeKursBoards(async () => new Response('<html>'))).rejects.toThrow(/unlesbar/)
		await expect(ladeKursBoards(async () => new Response('{}'))).rejects.toThrow(/unlesbar/)
	})
})

describe('Kursindex im Client', () => {
	it('ohne Index sind Standardkurs und Raumordner-Kurs leer', () => {
		setzeKursIndex({})
		expect(standardModul()).toBe('')
		expect(gueltigesModul(null)).toBe('')
	})

	it('Standardkurs: Eintrag mit default, sonst der erste; rootFolder nur mit Merkmal', () => {
		expect(
			kursIndexAusDatei({
				courses: [
					{ id: 'alpha', name: 'Alpha' },
					{ id: 'beta', name: 'Beta', rootFolder: true, default: true },
				],
			}),
		).toEqual({ rootFolder: 'beta', defaultModul: 'beta' })
		expect(kursIndexAusDatei({ courses: [{ id: 'alpha' }, { id: 'beta' }] })).toEqual({
			rootFolder: null,
			defaultModul: 'alpha',
		})
		expect(kursIndexAusDatei(null)).toEqual({ rootFolder: null, defaultModul: null })
	})

	it('die Vorschau liest /board-content/courses.json, wenn es keinen Server gibt', async () => {
		const fetchFn = vi.fn(async (url: string) =>
			url === '/auth/status'
				? new Response('', { status: 502 })
				: new Response(
						JSON.stringify({ courses: [{ id: 'alpha', default: true, rootFolder: true }] }),
					),
		)
		await ladeKursIndex(fetchFn as unknown as typeof fetch)
		expect(standardModul()).toBe('alpha')
		expect(wurzelOrdnerModul()).toBe('alpha')
	})

	it('ein Status ohne Kursfelder setzt nichts (alter Serverprozess), der Rest bleibt wie er war', async () => {
		setzeKursIndex({ rootFolder: 'alpha', defaultModul: 'alpha' })
		const fetchFn = vi.fn(async (url: string) =>
			url === '/auth/status'
				? new Response(JSON.stringify({ authenticated: true }))
				: new Response('', { status: 401 }),
		)
		await ladeKursIndex(fetchFn as unknown as typeof fetch)
		expect(standardModul()).toBe('alpha')
		expect(wurzelOrdnerModul()).toBe('alpha')
	})

	it('aus der Anmeldung: rootFolder und defaultModul von /auth/status', async () => {
		const fetchFn = vi.fn(
			async () =>
				new Response(
					JSON.stringify({ authenticated: true, rootFolder: null, defaultModul: 'beta' }),
				),
		)
		await ladeKursIndex(fetchFn as unknown as typeof fetch)
		expect(standardModul()).toBe('beta')
		expect(wurzelOrdnerModul()).toBeNull()
		expect(manifestUrl(gueltigesModul('Ungültig'))).toBe('/board-content/beta/manifest.json')
	})
})

describe('Manifest-Adresse vom Server', () => {
	const boards = [
		{
			modul: 'alpha',
			name: 'Alpha',
			manifestUrl: '/board/inhalt/alpha@0123456789ab/manifest.json',
		},
		{ modul: 'beta', name: 'Beta' },
	]

	it('Staff: Vorlage und eigener Raum laden die vom Server genannte Adresse', () => {
		const user = { role: 'trainer', courseId: 'k1', modul: 'beta', boards }
		const vorlage = bestimmeZiel(user, '?vorlage=alpha', false)
		expect('ziel' in vorlage && vorlage.ziel.manifestUrl).toBe(
			'/board/inhalt/alpha@0123456789ab/manifest.json',
		)
		const raum = bestimmeZiel(user, '?modul=alpha', false)
		expect('ziel' in raum && raum.ziel.manifestUrl).toBe(
			'/board/inhalt/alpha@0123456789ab/manifest.json',
		)
	})

	it('ohne Angabe des Servers (Vorschau, alter Server) bleibt es bei /board-content/', () => {
		const user = { role: 'trainer', courseId: 'k1', modul: 'beta', boards }
		const ergebnis = bestimmeZiel(user, '?vorlage=beta', false)
		expect('ziel' in ergebnis && ergebnis.ziel.manifestUrl).toBe(
			'/board-content/beta/manifest.json',
		)
		const lokal = bestimmeZiel(null, '?modul=beta', true)
		expect('ziel' in lokal && lokal.ziel.manifestUrl).toBe('/board-content/beta/manifest.json')
	})

	it('Teilnehmer im Raum: die Adresse des eigenen Kurses aus dem Status', () => {
		const user = {
			role: 'teilnehmer',
			courseId: 'k1',
			modul: 'alpha',
			manifestUrl: '/board/inhalt/alpha@0123456789ab/manifest.json',
		}
		const ergebnis = bestimmeZiel(user, '', false)
		expect('ziel' in ergebnis && ergebnis.ziel.manifestUrl).toBe(
			'/board/inhalt/alpha@0123456789ab/manifest.json',
		)
	})

	it.each([
		['another origin', 'https://evil.example/board-content/alpha/manifest.json'],
		['a scheme-relative address', '//evil.example/board-content/alpha/manifest.json'],
		['a path with ..', '/board-content/../auth/users/manifest.json'],
		['another file', '/board-content/alpha/slides/a.html'],
		['a query', '/board-content/alpha/manifest.json?x=1'],
		['a version with a wrong stand', '/board/inhalt/alpha@xyz/manifest.json'],
		['an api address', '/api/v1/keys'],
		['not a string', 42],
	])('accepts no announcement with %s: the address is built from the course name', (_name, bad) => {
		const user = {
			role: 'trainer',
			courseId: 'k1',
			modul: 'alpha',
			manifestUrl: bad as string,
			boards: [{ modul: 'alpha', name: 'Alpha', manifestUrl: bad as string }],
		}
		expect(manifestUrlVomServer(user, 'alpha')).toBe('/board-content/alpha/manifest.json')
		const ziel = bestimmeZiel(user, '?vorlage=alpha', false)
		expect('ziel' in ziel && ziel.ziel.manifestUrl).toBe('/board-content/alpha/manifest.json')
	})
})
