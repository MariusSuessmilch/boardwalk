import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	gastToken,
	kursBoardAnlegen,
	setupAuth,
	TEST_SECRET,
	TEST_USERS,
	type AuthFixture,
} from './helpers.js'

let fx: AuthFixture
let board: typeof import('../auth.js')

beforeAll(async () => {
	fx = await setupAuth()
	board = await import('../auth.js')
})

afterAll(() => fx.cleanup())

function denyReason(fn: () => unknown): string | undefined {
	try {
		fn()
	} catch (err) {
		return (err as { reason?: string }).reason
	}
	return undefined
}

describe('authorizeBoardAccess', () => {
	it('Teilnehmer: kurs nur lesend, arbeit schreibend', () => {
		const kurs = board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k1/kurs')
		const arbeit = board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k1/arbeit@0')
		expect(kurs.readOnly).toBe(true)
		expect(arbeit.readOnly).toBe(false)
	})

	it.each(['trainer', 'freelancer'] as const)('%s: kurs und arbeit schreibend', (key) => {
		expect(board.authorizeBoardAccess(fx.tokens[key], 'k1/kurs').readOnly).toBe(false)
		expect(board.authorizeBoardAccess(fx.tokens[key], 'k1/arbeit@0').readOnly).toBe(false)
	})

	it('weist fremde Räume ab, auch für Trainer', () => {
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k2/arbeit@0'))).toBe(
			'foreign-room',
		)
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.trainer, 'k2/kurs'))).toBe(
			'foreign-room',
		)
	})

	it('Teilnehmer nur im Board ihres Moduls (Primary ohne Angabe), auch im eigenen Raum', () => {
		const AAE = 'second'
		expect(
			denyReason(() => board.authorizeBoardAccess(fx.tokens.teilnehmer, `k1/${AAE}/arbeit@0`)),
		).toBe('foreign-module')
		expect(
			denyReason(() => board.authorizeBoardAccess(fx.tokens.teilnehmer, `k1/${AAE}/kurs`)),
		).toBe('foreign-module')
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.aae, 'k1/arbeit@0'))).toBe(
			'foreign-module',
		)
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.aae, 'k1/kurs'))).toBe(
			'foreign-module',
		)
		const eigenes = board.authorizeBoardAccess(fx.tokens.aae, `k1/${AAE}/arbeit@0`)
		expect(eigenes.readOnly).toBe(false)
		expect(eigenes.ref).toMatchObject({ courseId: 'k1', modul: AAE, kind: 'arbeit' })
		expect(eigenes.context.modul).toBe(AAE)
		expect(board.authorizeBoardAccess(fx.tokens.aae, `k1/${AAE}/kurs`).readOnly).toBe(true)
		// fremder Raum bleibt fremder Raum, auch im eigenen Modul
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.aae, `k2/${AAE}/kurs`))).toBe(
			'foreign-room',
		)
	})

	it.each(['trainer', 'freelancer'] as const)(
		'%s: jedes Modul im eigenen Raum, schreibend; fremde Räume nicht',
		(key) => {
			for (const name of ['k1/kurs', 'k1/arbeit@0', 'k1/second/kurs']) {
				expect(board.authorizeBoardAccess(fx.tokens[key], name).readOnly).toBe(false)
			}
			expect(board.authorizeBoardAccess(fx.tokens[key], 'k1/second/arbeit@2').context.modul).toBe(
				'second',
			)
			expect(denyReason(() => board.authorizeBoardAccess(fx.tokens[key], 'k2/second/kurs'))).toBe(
				'foreign-room',
			)
		},
	)

	it('weist ungültige und leere Tokens ab', () => {
		expect(denyReason(() => board.authorizeBoardAccess('kaputt.token', 'k1/arbeit@0'))).toBe(
			'invalid-token',
		)
		expect(denyReason(() => board.authorizeBoardAccess('', 'k1/arbeit@0'))).toBe('invalid-token')
	})

	it('weist ungültige Dokumentnamen ab', () => {
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.trainer, 'k1/sonstwas'))).toBe(
			'invalid-document',
		)
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.trainer, '../k1/kurs'))).toBe(
			'invalid-document',
		)
		expect(denyReason(() => board.authorizeBoardAccess(fx.tokens.trainer, 'k1/arbeit'))).toBe(
			'invalid-document',
		)
	})

	it('weist gültige Tokens gelöschter Nutzer ab', () => {
		const file = join(fx.authDir, 'users.json')
		const original = readFileSync(file, 'utf-8')
		const store = JSON.parse(original)
		delete store.users[TEST_USERS.teilnehmer.email]
		writeFileSync(file, JSON.stringify(store), 'utf-8')
		try {
			expect(
				denyReason(() => board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k1/arbeit@0')),
			).toBe('unknown-user')
		} finally {
			writeFileSync(file, original, 'utf-8')
		}
	})

	it('Token in Gast-Form ohne Kurs-Board: unknown-user, auch wenn users.json die Adresse kennt', async () => {
		const auth = await import('../../auth.js')
		const gast = 'gast/k1/1/0123456789abcdef'
		const file = join(fx.authDir, 'users.json')
		const original = readFileSync(file, 'utf-8')
		const store = JSON.parse(original)
		store.users[gast] = {
			email: gast,
			name: 'G',
			role: 'trainer',
			courseId: 'k1',
			inviteToken: 'y',
			createdAt: '',
		}
		writeFileSync(file, JSON.stringify(store), 'utf-8')
		try {
			for (const role of ['teilnehmer', 'trainer'] as const) {
				const token = auth.createSessionToken(gast, role, 'G')
				expect(denyReason(() => board.authorizeBoardAccess(token, 'k1/arbeit@0'))).toBe(
					'unknown-user',
				)
			}
		} finally {
			writeFileSync(file, original, 'utf-8')
		}
	})

	it('weist Tokens nach beendeten Sitzungen ab (sessionVersion)', async () => {
		const file = join(fx.authDir, 'users.json')
		const original = readFileSync(file, 'utf-8')
		const auth = await import('../../auth.js')
		try {
			auth.endSessions(TEST_USERS.teilnehmer.email)
			expect(
				denyReason(() => board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k1/arbeit@0')),
			).toBe('invalid-token')
			const neu = auth.createSessionToken(
				TEST_USERS.teilnehmer.email,
				TEST_USERS.teilnehmer.role,
				TEST_USERS.teilnehmer.name,
			)
			expect(board.authorizeBoardAccess(neu, 'k1/arbeit@0').readOnly).toBe(false)
		} finally {
			writeFileSync(file, original, 'utf-8')
		}
	})

	it('Kontext: { userId, name, role, courseId, modul } ohne E-Mail', () => {
		const { context } = board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k1/arbeit@0')
		const expectedId = createHmac('sha256', TEST_SECRET)
			.update(TEST_USERS.teilnehmer.email)
			.digest('hex')
			.slice(0, 16)
		expect(context).toEqual({
			userId: expectedId,
			name: TEST_USERS.teilnehmer.name,
			role: 'teilnehmer',
			courseId: 'k1',
			modul: 'primary',
		})
		expect(JSON.stringify(context)).not.toContain('@')
	})
})

describe('authorizeBoardAccess mit WebSocket-Token (GET /auth/ws-token)', () => {
	let auth: typeof import('../../auth.js')
	beforeAll(async () => {
		auth = await import('../../auth.js')
	})
	const ws = (key: keyof typeof TEST_USERS) => auth.createWsToken(TEST_USERS[key])

	it('Rolle, Raum und Schreibrecht wie mit dem Session-Token', () => {
		expect(board.authorizeBoardAccess(ws('teilnehmer'), 'k1/kurs').readOnly).toBe(true)
		expect(board.authorizeBoardAccess(ws('teilnehmer'), 'k1/arbeit@0').readOnly).toBe(false)
		expect(board.authorizeBoardAccess(ws('trainer'), 'k1/kurs').readOnly).toBe(false)
		expect(denyReason(() => board.authorizeBoardAccess(ws('teilnehmer'), 'k2/kurs'))).toBe(
			'foreign-room',
		)
		expect(board.authorizeBoardAccess(ws('teilnehmer'), 'k1/arbeit@0').context).toEqual(
			board.authorizeBoardAccess(fx.tokens.teilnehmer, 'k1/arbeit@0').context,
		)
	})

	it('Rolle live aus users.json, nicht von der Ausstellung', () => {
		const file = join(fx.authDir, 'users.json')
		const original = readFileSync(file, 'utf-8')
		try {
			const token = ws('trainer')
			auth.setRole(TEST_USERS.trainer.email, 'teilnehmer')
			const access = board.authorizeBoardAccess(token, 'k1/kurs')
			expect(access.context.role).toBe('teilnehmer')
			expect(access.readOnly).toBe(true)
		} finally {
			writeFileSync(file, original, 'utf-8')
		}
	})

	it('scheitert nach hochgezählter sessionVersion und für gelöschte Nutzer', () => {
		const file = join(fx.authDir, 'users.json')
		const original = readFileSync(file, 'utf-8')
		try {
			const vorher = ws('teilnehmer')
			auth.endSessions(TEST_USERS.teilnehmer.email)
			expect(denyReason(() => board.authorizeBoardAccess(vorher, 'k1/arbeit@0'))).toBe(
				'invalid-token',
			)
			expect(board.authorizeBoardAccess(ws('teilnehmer'), 'k1/arbeit@0').readOnly).toBe(false)
			const neu = ws('teilnehmer')
			auth.removeUser(TEST_USERS.teilnehmer.email)
			expect(denyReason(() => board.authorizeBoardAccess(neu, 'k1/arbeit@0'))).toBe('unknown-user')
		} finally {
			writeFileSync(file, original, 'utf-8')
		}
	})

	it('abgelaufen → invalid-token', () => {
		const token = ws('teilnehmer')
		const now = Date.now()
		const spy = vi.spyOn(Date, 'now').mockReturnValue(now + auth.WS_TOKEN_TTL_MS + 1000)
		try {
			expect(denyReason(() => board.authorizeBoardAccess(token, 'k1/arbeit@0'))).toBe(
				'invalid-token',
			)
		} finally {
			spy.mockRestore()
		}
	})
})

describe('boardUserId', () => {
	it('ist stabil, 16 Hex-Zeichen lang und unterscheidet Nutzer', () => {
		const a = board.boardUserId(TEST_USERS.trainer.email)
		expect(a).toMatch(/^[0-9a-f]{16}$/)
		expect(board.boardUserId(TEST_USERS.trainer.email)).toBe(a)
		expect(board.boardUserId(TEST_USERS.teilnehmer.email)).not.toBe(a)
	})
})

describe('Vorlage und Kurs-Boards', () => {
	const K = 'k-2026-11-19-trail-a1a1a1'
	const K2 = 'k-2026-11-19-primary-b2b2b2'
	let gast: string
	let gastK2: string

	beforeAll(async () => {
		await kursBoardAnlegen(K, 'trail')
		await kursBoardAnlegen(K2, 'primary')
		gast = await gastToken(K)
		gastK2 = await gastToken(K2)
	})

	const VORLAGE_DOCS = [
		'vorlage/kurs',
		'vorlage/arbeit@0',
		'vorlage/trail/kurs',
		'vorlage/trail/arbeit@3',
	]

	it('Vorlage: Trainer schreibt, Freelancer lesen (alles), jedes Modul', () => {
		for (const name of VORLAGE_DOCS) {
			expect(board.authorizeBoardAccess(fx.tokens.trainer, name).readOnly, name).toBe(false)
			expect(board.authorizeBoardAccess(fx.tokens.freelancer, name).readOnly, name).toBe(true)
		}
	})

	it('Vorlage: Teilnehmer und Gäste nie', () => {
		for (const name of VORLAGE_DOCS) {
			for (const token of [fx.tokens.teilnehmer, fx.tokens.fremd, fx.tokens.aae, gast]) {
				expect(
					denyReason(() => board.authorizeBoardAccess(token, name)),
					name,
				).toBe('foreign-room')
			}
		}
	})

	it('Kurs-Board: Staff jedes, kurs und arbeit schreibend; nur im Modul des Boards (foreign-module auch für Staff)', () => {
		for (const key of ['trainer', 'freelancer'] as const) {
			expect(board.authorizeBoardAccess(fx.tokens[key], `${K}/trail/kurs`).readOnly).toBe(false)
			expect(board.authorizeBoardAccess(fx.tokens[key], `${K}/trail/arbeit@0`).readOnly).toBe(false)
			expect(board.authorizeBoardAccess(fx.tokens[key], `${K2}/arbeit@0`).readOnly).toBe(false)
			for (const name of [
				`${K}/kurs`,
				`${K}/arbeit@0`,
				`${K}/second/arbeit@0`,
				`${K2}/trail/kurs`,
			]) {
				expect(
					denyReason(() => board.authorizeBoardAccess(fx.tokens[key], name)),
					name,
				).toBe('foreign-module')
			}
		}
	})

	it('Gast: nur sein Board; Kurs-Dokument nur lesend, Arbeitsdokument schreibend', () => {
		const kurs = board.authorizeBoardAccess(gast, `${K}/trail/kurs`)
		const arbeit = board.authorizeBoardAccess(gast, `${K}/trail/arbeit@0`)
		expect(kurs.readOnly).toBe(true)
		expect(arbeit.readOnly).toBe(false)
		expect(arbeit.context).toEqual({
			userId: expect.stringMatching(/^[0-9a-f]{16}$/),
			name: 'Gina Gast',
			role: 'teilnehmer',
			courseId: K,
			modul: 'trail',
			gast: true,
		})
		expect(JSON.stringify(arbeit.context)).not.toMatch(/@|gast\//)
		expect(board.authorizeBoardAccess(gastK2, `${K2}/kurs`).readOnly).toBe(true)
	})

	it('Gast: kein anderes Kurs-Board, kein Raum wie 001 oder k1, kein anderes Modul', () => {
		const verboten: [string, string][] = [
			[`${K2}/kurs`, 'foreign-room'],
			[`${K2}/arbeit@0`, 'foreign-room'],
			['001/kurs', 'foreign-room'],
			['001/arbeit@0', 'foreign-room'],
			['k1/kurs', 'foreign-room'],
			['k1/trail/arbeit@0', 'foreign-room'],
			['k-2026-11-19-trail-ffffff/trail/kurs', 'foreign-room'],
			[`${K}/kurs`, 'foreign-module'],
			[`${K}/arbeit@0`, 'foreign-module'],
			[`${K}/second/kurs`, 'foreign-module'],
		]
		for (const [name, reason] of verboten) {
			expect(
				denyReason(() => board.authorizeBoardAccess(gast, name)),
				name,
			).toBe(reason)
		}
	})

	it('Teilnehmer mit Einladung: kein Kurs-Board, dessen Raum nicht ihre courseId ist; unbekanntes Kurs-Board für niemanden', () => {
		for (const key of ['teilnehmer', 'fremd', 'aae'] as const) {
			expect(
				denyReason(() => board.authorizeBoardAccess(fx.tokens[key], `${K}/trail/arbeit@0`)),
			).toBe('foreign-room')
		}
		for (const key of ['trainer', 'freelancer'] as const) {
			expect(
				denyReason(() =>
					board.authorizeBoardAccess(fx.tokens[key], 'k-2026-11-19-trail-ffffff/trail/kurs'),
				),
			).toBe('foreign-room')
		}
	})

	it('Gast-Token mit vertauschtem Raum oder fremder Signatur: invalid-token', () => {
		const [payload, sig] = gast.split('.')
		const raw = Buffer.from(payload, 'base64url').toString('utf-8')
		const umgebogen = Buffer.from(
			raw.replace(encodeURIComponent(K), encodeURIComponent(K2)),
			'utf-8',
		).toString('base64url')
		expect(umgebogen).not.toBe(payload)
		expect(denyReason(() => board.authorizeBoardAccess(`${umgebogen}.${sig}`, `${K2}/kurs`))).toBe(
			'invalid-token',
		)
		const fremdeSig = createHmac('sha256', 'f'.repeat(64)).update(umgebogen).digest('base64url')
		expect(
			denyReason(() => board.authorizeBoardAccess(`${umgebogen}.${fremdeSig}`, `${K2}/kurs`)),
		).toBe('invalid-token')
	})

	it('nach „Link erneuern“: die alte Gast-Sitzung ist unknown-user, eine mit neuer Version gilt', async () => {
		const K3 = 'k-2026-11-19-trail-c3c3c3'
		await kursBoardAnlegen(K3, 'trail')
		const alt = await gastToken(K3, 1)
		expect(board.authorizeBoardAccess(alt, `${K3}/trail/arbeit@0`).readOnly).toBe(false)
		const { kursBoards } = await import('../kurs-boards.js')
		kursBoards().linkErneuern(K3)
		expect(denyReason(() => board.authorizeBoardAccess(alt, `${K3}/trail/arbeit@0`))).toBe(
			'unknown-user',
		)
		expect(denyReason(() => board.authorizeBoardAccess(alt, `${K3}/trail/kurs`))).toBe(
			'unknown-user',
		)
		const neu = await gastToken(K3, 2)
		expect(board.authorizeBoardAccess(neu, `${K3}/trail/arbeit@0`).readOnly).toBe(false)
	})

	/** WebSocket-Token, wie GET /auth/ws-token es dem Gast ausstellt (Konto aus seinem Sitzungs-Token). */
	async function gastWsToken(sitzung: string): Promise<string> {
		const auth = await import('../../auth.js')
		const konto = auth.kontoAusToken(sitzung)
		expect(konto?.gast).toBe(true)
		return auth.createWsToken(konto!)
	}

	it('Gast mit WebSocket-Token: dieselben Rechte und derselbe Kontext wie mit dem Sitzungs-Token', async () => {
		const ws = await gastWsToken(gast)
		expect(ws.startsWith('ws.')).toBe(true)
		const kurs = board.authorizeBoardAccess(ws, `${K}/trail/kurs`)
		const arbeit = board.authorizeBoardAccess(ws, `${K}/trail/arbeit@0`)
		expect(kurs.readOnly).toBe(true)
		expect(arbeit.readOnly).toBe(false)
		expect(arbeit.context).toEqual(board.authorizeBoardAccess(gast, `${K}/trail/arbeit@0`).context)
		expect(arbeit.context).toMatchObject({ name: 'Gina Gast', gast: true, courseId: K })
		expect(denyReason(() => board.authorizeBoardAccess(ws, `${K2}/kurs`))).toBe('foreign-room')
		expect(denyReason(() => board.authorizeBoardAccess(ws, 'vorlage/kurs'))).toBe('foreign-room')
	})

	it('Gast mit WebSocket-Token: nach „Link erneuern“ unknown-user, auch innerhalb der zwei Minuten', async () => {
		const K4 = 'k-2026-11-19-trail-e5e5e5'
		await kursBoardAnlegen(K4, 'trail')
		const ws = await gastWsToken(await gastToken(K4, 1))
		expect(board.authorizeBoardAccess(ws, `${K4}/trail/arbeit@0`).readOnly).toBe(false)
		const { kursBoards } = await import('../kurs-boards.js')
		kursBoards().linkErneuern(K4)
		expect(denyReason(() => board.authorizeBoardAccess(ws, `${K4}/trail/arbeit@0`))).toBe(
			'unknown-user',
		)
	})

	it('WebSocket-Token in Gast-Form mit Rolle trainer gilt nicht (Gäste sind immer teilnehmer)', async () => {
		const auth = await import('../../auth.js')
		const konto = auth.kontoAusToken(gast)!
		const ws = auth.createWsToken({ ...konto, role: 'trainer' })
		expect(denyReason(() => board.authorizeBoardAccess(ws, `${K}/trail/kurs`))).toBe('unknown-user')
	})
})

describe('raumRecht (gemeinsamer Helfer für Board-Sync und Assets)', () => {
	it('liefert schreiben, lesen oder null je Konto und Raum', async () => {
		const auth = await import('../../auth.js')
		const K = 'k-2026-11-19-trail-d4d4d4'
		await kursBoardAnlegen(K, 'trail')
		const konto = (key: keyof typeof TEST_USERS) =>
			auth.kontoAusSitzung({
				email: TEST_USERS[key].email,
				name: '',
				role: 'teilnehmer',
				sessionVersion: 0,
			})!
		const gast = auth.kontoAusSitzung({
			email: `gast/${K}/1/0123456789abcdef`,
			name: 'G',
			role: 'teilnehmer',
			sessionVersion: 0,
		})!
		const faelle: [ReturnType<typeof konto>, string, string | null][] = [
			[konto('trainer'), 'k1', 'schreiben'],
			[konto('trainer'), 'k2', null],
			[konto('trainer'), 'vorlage', 'schreiben'],
			[konto('trainer'), K, 'schreiben'],
			[konto('freelancer'), 'vorlage', 'lesen'],
			[konto('freelancer'), K, 'schreiben'],
			[konto('teilnehmer'), 'k1', 'schreiben'],
			[konto('teilnehmer'), 'vorlage', null],
			[konto('teilnehmer'), K, null],
			[gast, K, 'schreiben'],
			[gast, 'k1', null],
			[gast, 'vorlage', null],
			[gast, '000', null],
			[konto('trainer'), 'k-2026-11-19-trail-ffffff', null],
		]
		for (const [k, raum, recht] of faelle)
			expect(board.raumRecht(k, raum), `${k.name} ${raum}`).toBe(recht)
	})
})
