import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import request from 'supertest'
import express, { type Express } from 'express'

let TMP: string
let app: Express
let authMod: typeof import('../../server/auth.js')

const SECRET = 'a'.repeat(64)

beforeAll(async () => {
	TMP = mkdtempSync(join(tmpdir(), 'auth-it-'))
	process.env.AUTH_DATA_DIR = TMP
	process.env.AUTH_SECRET = SECRET

	// Dynamic imports: auth.ts captures DATA_DIR at module load, so env must be set first.
	authMod = await import('../../server/auth.js')
	const { authRouter } = await import('../../server/auth-routes.js')

	app = express()
	app.use(express.json())
	app.use('/auth', authRouter)
})

afterAll(() => {
	rmSync(TMP, { recursive: true, force: true })
})

beforeEach(() => {
	// Reset user store between tests (fresh users.json in the shared tmp dir).
	writeFileSync(
		join(TMP, 'users.json'),
		JSON.stringify({ users: {}, serverSecret: '' }, null, 2),
		'utf-8',
	)
})

function extractSessionCookie(setCookie: string | string[] | undefined): string {
	const header = Array.isArray(setCookie) ? setCookie[0] : setCookie
	expect(header).toBeDefined()
	expect(header).toMatch(/^session=/)
	return header as string
}

describe('auth router (integration)', () => {
	it('GET /auth/status returns unauthenticated when no cookie or bearer', async () => {
		const res = await request(app).get('/auth/status')
		expect(res.status).toBe(200)
		expect(res.body).toEqual({ authenticated: false })
	})

	it('GET /auth/invite without token returns 400', async () => {
		const res = await request(app).get('/auth/invite')
		expect(res.status).toBe(400)
		expect(res.body).toEqual({ error: 'Ungültiger Einladungslink' })
	})

	it('GET /auth/invite with unknown token returns 400', async () => {
		const res = await request(app).get('/auth/invite?token=deadbeefdeadbeefdeadbeefdeadbeef')
		expect(res.status).toBe(400)
	})

	it('invite flow: valid token → Set-Cookie → /auth/status authenticated', async () => {
		const { inviteToken } = authMod.createUser('trainer@example.com', 'Mara', 'trainer')

		const inviteRes = await request(app).get(`/auth/invite?token=${inviteToken}`)
		expect(inviteRes.status).toBe(302)
		expect(inviteRes.headers['location']).toBe('/')
		const cookie = extractSessionCookie(inviteRes.headers['set-cookie'])

		const statusRes = await request(app).get('/auth/status').set('Cookie', cookie)
		expect(statusRes.status).toBe(200)
		expect(statusRes.body.authenticated).toBe(true)
		expect(statusRes.body.user).toMatchObject({
			email: 'trainer@example.com',
			name: 'Mara',
			role: 'trainer',
		})
	})

	it('GET /auth/invite setzt den Cookie nur bei Top-Level-Navigation (Login-CSRF per <img>/fetch/iframe)', async () => {
		const { inviteToken } = authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		const invite = (headers: Record<string, string>) =>
			request(app).get(`/auth/invite?token=${inviteToken}`).set(headers)

		for (const [dest, mode] of [
			['image', 'no-cors'], // <img src="…/auth/invite?token=…"> auf einer fremden Seite
			['empty', 'cors'], // fetch()
			['empty', 'no-cors'],
			['iframe', 'navigate'],
			['script', 'no-cors'],
		]) {
			const res = await invite({ 'Sec-Fetch-Dest': dest, 'Sec-Fetch-Mode': mode })
			expect(res.status, `${dest}/${mode}`).toBe(403)
			expect(res.headers['set-cookie'], `${dest}/${mode}`).toBeUndefined()
		}
		// Nur eines der beiden Merkmale gesetzt, das andere passt nicht
		expect((await invite({ 'Sec-Fetch-Mode': 'no-cors' })).status).toBe(403)
		expect((await invite({ 'Sec-Fetch-Dest': 'image' })).status).toBe(403)

		// Klick auf den Link (Browser) bzw. Aufruf ohne Fetch-Metadaten (ältere Browser, curl)
		const click = await invite({
			'Sec-Fetch-Dest': 'document',
			'Sec-Fetch-Mode': 'navigate',
			'Sec-Fetch-Site': 'cross-site',
		})
		expect(click.status).toBe(302)
		extractSessionCookie(click.headers['set-cookie'])
		expect((await invite({})).status).toBe(302)
	})

	it('GET /auth/invite leitet per next=/neu aufs neue Board, fremde Ziele nicht (kein Open Redirect)', async () => {
		const { inviteToken } = authMod.createUser('ben@example.com', 'Ben', 'teilnehmer')
		const ziel = async (next: string) =>
			(await request(app).get(`/auth/invite?token=${inviteToken}&next=${encodeURIComponent(next)}`))
				.headers['location']
		expect(await ziel('/neu')).toBe('/neu')
		expect(await ziel('/')).toBe('/')
		expect(await ziel('/?board=k-2026-12-22-demo-0a1b2c')).toBe('/?board=k-2026-12-22-demo-0a1b2c')
		for (const fremd of [
			'/?board=k-1&next=//evil.example',
			'/?board=//evil.example',
			'https://evil.example',
			'//evil.example',
			'/neu/../admin',
			'/auth/users',
			'neu',
		]) {
			expect(await ziel(fremd)).toBe('/')
		}
	})

	it('GET /auth/me with Bearer token returns the user payload', async () => {
		authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		const token = authMod.createSessionToken('anna@example.com', 'teilnehmer', 'Anna')

		const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${token}`)
		expect(res.status).toBe(200)
		expect(res.body).toEqual({
			email: 'anna@example.com',
			name: 'Anna',
			role: 'teilnehmer',
			modul: 'primary',
		})
	})

	it('GET /auth/me with garbage bearer token returns 401', async () => {
		const res = await request(app).get('/auth/me').set('Authorization', 'Bearer garbage.token')
		expect(res.status).toBe(401)
	})

	it('GET /auth/users unauthenticated returns 401', async () => {
		const res = await request(app).get('/auth/users')
		expect(res.status).toBe(401)
	})

	it('GET /auth/users as teilnehmer returns 403', async () => {
		authMod.createUser('bob@example.com', 'Bob', 'teilnehmer')
		const token = authMod.createSessionToken('bob@example.com', 'teilnehmer', 'Bob')
		const res = await request(app).get('/auth/users').set('Authorization', `Bearer ${token}`)
		expect(res.status).toBe(403)
	})

	it('GET /auth/users as trainer returns users without inviteToken field', async () => {
		authMod.createUser('trainer@example.com', 'T', 'trainer')
		authMod.createUser('anna@example.com', 'Anna', 'teilnehmer')
		const token = authMod.createSessionToken('trainer@example.com', 'trainer', 'T')

		const res = await request(app).get('/auth/users').set('Authorization', `Bearer ${token}`)
		expect(res.status).toBe(200)
		expect(Array.isArray(res.body.users)).toBe(true)
		expect(res.body.users).toHaveLength(2)
		for (const u of res.body.users) {
			expect(u.inviteToken).toBeUndefined()
			expect(u.email).toBeDefined()
			expect(u.role).toBeDefined()
		}
	})

	it('POST /auth/users as teilnehmer returns 403', async () => {
		authMod.createUser('bob@example.com', 'Bob', 'teilnehmer')
		const token = authMod.createSessionToken('bob@example.com', 'teilnehmer', 'Bob')
		const res = await request(app)
			.post('/auth/users')
			.set('Authorization', `Bearer ${token}`)
			.send({ email: 'new@example.com', name: 'New', role: 'teilnehmer' })
		expect(res.status).toBe(403)
	})

	it('POST /auth/users as trainer creates user and returns inviteUrl', async () => {
		authMod.createUser('trainer@example.com', 'T', 'trainer')
		const token = authMod.createSessionToken('trainer@example.com', 'trainer', 'T')

		const res = await request(app)
			.post('/auth/users')
			.set('Authorization', `Bearer ${token}`)
			.send({ email: 'new@example.com', name: 'New', role: 'teilnehmer' })
		expect(res.status).toBe(201)
		expect(res.body.user.email).toBe('new@example.com')
		expect(res.body.user.role).toBe('teilnehmer')
		expect(res.body.user.inviteToken).toBeUndefined()
		expect(res.body.inviteUrl).toMatch(/^\/auth\/invite\?token=[a-f0-9]{32}$/)

		// Returned invite actually works end-to-end
		const inviteToken = res.body.inviteUrl.split('token=')[1]
		const inviteRes = await request(app).get(`/auth/invite?token=${inviteToken}`)
		expect(inviteRes.status).toBe(302)
	})

	it('POST /auth/users with missing fields returns 400', async () => {
		authMod.createUser('trainer@example.com', 'T', 'trainer')
		const token = authMod.createSessionToken('trainer@example.com', 'trainer', 'T')
		const res = await request(app)
			.post('/auth/users')
			.set('Authorization', `Bearer ${token}`)
			.send({ email: 'x@y.z' })
		expect(res.status).toBe(400)
	})

	it('expired session token → /auth/status unauthenticated', async () => {
		const raw = `${encodeURIComponent('x@y.z')}:${encodeURIComponent('trainer')}:${encodeURIComponent('X')}:${Date.now() - 1000}`
		const payload = Buffer.from(raw, 'utf-8').toString('base64url')
		const sig = createHmac('sha256', SECRET).update(payload).digest('base64url')
		const token = `${payload}.${sig}`

		const res = await request(app).get('/auth/status').set('Cookie', `session=${token}`)
		expect(res.status).toBe(200)
		expect(res.body).toEqual({ authenticated: false })
	})

	it('DELETE /auth/users/:email as trainer removes the user', async () => {
		authMod.createUser('trainer@example.com', 'T', 'trainer')
		authMod.createUser('doomed@example.com', 'D', 'teilnehmer')
		const token = authMod.createSessionToken('trainer@example.com', 'trainer', 'T')

		const del = await request(app)
			.delete('/auth/users/doomed%40example.com')
			.set('Authorization', `Bearer ${token}`)
		expect(del.status).toBe(200)
		expect(del.body.success).toBe(true)

		const list = await request(app).get('/auth/users').set('Authorization', `Bearer ${token}`)
		expect(list.body.users.map((u: { email: string }) => u.email)).not.toContain(
			'doomed@example.com',
		)
	})
})

describe('Gast-Form und reservierte Räume (Kurs-Boards)', () => {
	const GAST = 'gast/k-2026-11-19-trail-3f9a1c/1/0123456789abcdef'

	function trainerToken() {
		authMod.createUser('trainer@example.com', 'T', 'trainer')
		return authMod.createSessionToken('trainer@example.com', 'trainer', 'T')
	}
	const post = (token: string, body: Record<string, unknown>) =>
		request(app).post('/auth/users').set('Authorization', `Bearer ${token}`).send(body)
	const patch = (token: string, email: string, body: Record<string, unknown>) =>
		request(app)
			.patch(`/auth/users/${encodeURIComponent(email)}`)
			.set('Authorization', `Bearer ${token}`)
			.send(body)

	it('POST /auth/users lehnt die Gast-Form `gast/…` ab (auch in anderer Schreibweise)', async () => {
		const token = trainerToken()
		for (const email of [GAST, 'gast/x', 'Gast/k-1/1/abc', 'GAST/a']) {
			const res = await post(token, { email, name: 'G', role: 'teilnehmer' })
			expect(res.status, email).toBe(400)
			expect(res.body.error, email).toMatch(/gast\//)
			expect(authMod.getUser(email), email).toBeNull()
		}
		// eine Adresse, die gast nur enthält, ist erlaubt
		expect(
			(await post(token, { email: 'gast@example.com', name: 'G', role: 'teilnehmer' })).status,
		).toBe(201)
	})

	it('POST und PATCH /auth/users lehnen die Räume `vorlage` und `k-…` ab', async () => {
		const token = trainerToken()
		for (const courseId of ['vorlage', 'Vorlage', 'k-2026-11-19-trail-3f9a1c', 'K-1']) {
			const res = await post(token, {
				email: 'a@example.com',
				name: 'A',
				role: 'teilnehmer',
				courseId,
			})
			expect(res.status, courseId).toBe(400)
			expect(res.body.error, courseId).toMatch(/reserviert/)
			expect(authMod.getUser('a@example.com'), courseId).toBeNull()
		}
		expect(
			(await post(token, { email: 'a@example.com', name: 'A', role: 'teilnehmer', courseId: 'k1' }))
				.status,
		).toBe(201)
		for (const courseId of ['vorlage', 'k-abc']) {
			const res = await patch(token, 'a@example.com', { courseId })
			expect(res.status, courseId).toBe(400)
			expect(authMod.getUser('a@example.com')!.courseId, courseId).toBe('k1')
		}
	})

	it('createUser und setKurs lehnen Gast-Form und reservierte Räume selbst ab (CLI nutzt sie direkt)', () => {
		expect(() => authMod.createUser(GAST, 'G', 'teilnehmer')).toThrow(/gast\//)
		expect(() => authMod.createUser('b@example.com', 'B', 'trainer', 'vorlage')).toThrow(
			/reserviert/,
		)
		expect(() => authMod.createUser('b@example.com', 'B', 'trainer', 'k-1')).toThrow(/reserviert/)
		authMod.createUser('b@example.com', 'B', 'trainer', '001')
		expect(() => authMod.setKurs('b@example.com', { courseId: 'k-1' })).toThrow(/reserviert/)
		expect(authMod.getUser('b@example.com')!.courseId).toBe('001')
	})

	it('ein signiertes Token in Gast-Form ohne Kurs-Board gilt als nicht angemeldet (auch wenn users.json den Namen kennt)', async () => {
		const token = authMod.createSessionToken(GAST, 'teilnehmer', 'Gast')
		// von Hand in users.json eingetragen: zählt nicht, Gäste kommen nie aus users.json
		const store = authMod.loadUsers()
		store.users[GAST] = {
			email: GAST,
			name: 'Gast',
			role: 'trainer',
			courseId: 'k1',
			inviteToken: 'x'.repeat(32),
			createdAt: '2026-11-19T00:00:00Z',
		}
		authMod.saveUsers(store)
		const trainerAlsGast = authMod.createSessionToken(GAST, 'trainer', 'Gast')
		for (const t of [token, trainerAlsGast]) {
			expect(
				(await request(app).get('/auth/status').set('Authorization', `Bearer ${t}`)).body,
			).toEqual({
				authenticated: false,
			})
			expect((await request(app).get('/auth/me').set('Authorization', `Bearer ${t}`)).status).toBe(
				401,
			)
			expect(
				(await request(app).get('/auth/users').set('Authorization', `Bearer ${t}`)).status,
			).toBe(401)
		}
		expect(authMod.kontoAusSitzung({ email: GAST, name: 'Gast', role: 'trainer' })).toBeNull()
	})

	it('kontoAusSitzung: gewöhnliche Nutzer aus users.json (Rolle, Raum, Modul live), Gelöschte null', () => {
		authMod.createUser('c@example.com', 'Carla', 'teilnehmer', '001', 'trail')
		expect(
			authMod.kontoAusSitzung({ email: 'c@example.com', name: 'Alt', role: 'trainer' }),
		).toEqual({
			email: 'c@example.com',
			name: 'Carla',
			role: 'teilnehmer',
			courseId: '001',
			modul: 'trail',
		})
		expect(
			authMod.kontoAusSitzung({ email: 'weg@example.com', name: 'W', role: 'trainer' }),
		).toBeNull()
	})
})

describe('Kursmodule (Modul je Nutzer, Board = Raum × Modul)', () => {
	const AAE = 'second'

	function trainerToken() {
		authMod.createUser('trainer@example.com', 'T', 'trainer')
		return authMod.createSessionToken('trainer@example.com', 'trainer', 'T')
	}
	const post = (token: string, body: Record<string, unknown>) =>
		request(app).post('/auth/users').set('Authorization', `Bearer ${token}`).send(body)
	const patch = (token: string, email: string, body: Record<string, unknown>) =>
		request(app)
			.patch(`/auth/users/${encodeURIComponent(email)}`)
			.set('Authorization', `Bearer ${token}`)
			.send(body)
	const status = (token: string) =>
		request(app).get('/auth/status').set('Authorization', `Bearer ${token}`)

	it('Nutzer ohne modul gelten als primary (Status, Liste, userModul)', async () => {
		const token = trainerToken()
		authMod.createUser('alt@example.com', 'Alt', 'teilnehmer', '001')
		// Altbestand: das Feld fehlt in users.json
		expect(authMod.getUser('alt@example.com')).not.toHaveProperty('modul')
		expect(authMod.userModul(authMod.getUser('alt@example.com')!)).toBe('primary')

		const altToken = authMod.createSessionToken('alt@example.com', 'teilnehmer', 'Alt')
		expect((await status(altToken)).body.user).toMatchObject({
			courseId: '001',
			modul: 'primary',
		})

		const list = await request(app).get('/auth/users').set('Authorization', `Bearer ${token}`)
		const alt = list.body.users.find((u: { email: string }) => u.email === 'alt@example.com')
		expect(alt.modul).toBe('primary')
	})

	it('POST legt Nutzer mit modul an; /auth/status und /auth/me liefern es', async () => {
		const token = trainerToken()
		const res = await post(token, {
			email: 'aae@example.com',
			name: 'Eva',
			role: 'teilnehmer',
			courseId: '010',
			modul: AAE,
		})
		expect(res.status).toBe(201)
		expect(res.body.user.modul).toBe(AAE)

		const eva = authMod.createSessionToken('aae@example.com', 'teilnehmer', 'Eva')
		expect((await status(eva)).body.user).toMatchObject({ courseId: '010', modul: AAE })
		const me = await request(app).get('/auth/me').set('Authorization', `Bearer ${eva}`)
		expect(me.body.modul).toBe(AAE)
	})

	it('POST mit unbekanntem Modul: 400', async () => {
		const res = await post(trainerToken(), {
			email: 'x@example.com',
			name: 'X',
			role: 'teilnehmer',
			modul: 'gibt-es-nicht',
		})
		expect(res.status).toBe(400)
		expect(res.body.error).toMatch(/Ungültiges Modul/)
	})

	it('ein Raum kann Nutzer verschiedener Module haben (keine Raumregel, kein 409)', async () => {
		const token = trainerToken()
		await post(token, { email: 'a@example.com', name: 'A', role: 'teilnehmer', courseId: '001' })
		const aae = await post(token, {
			email: 'b@example.com',
			name: 'B',
			role: 'teilnehmer',
			courseId: '001',
			modul: AAE,
		})
		expect(aae.status).toBe(201)
		expect(authMod.userModul(authMod.getUser('b@example.com')!)).toBe(AAE)
		expect(authMod.userModul(authMod.getUser('a@example.com')!)).toBe('primary')
	})

	it('POST ohne modul ist primary, auch in einem Raum mit AAE-Teilnehmern', async () => {
		const token = trainerToken()
		await post(token, {
			email: 'e@example.com',
			name: 'E',
			role: 'teilnehmer',
			courseId: '040',
			modul: AAE,
		})
		const res = await post(token, {
			email: 'f@example.com',
			name: 'F',
			role: 'teilnehmer',
			courseId: '040',
		})
		expect(res.status).toBe(201)
		expect(res.body.user.modul).toBe('primary')
		// ohne gespeichertes Feld (wie Altkonten)
		expect(authMod.getUser('f@example.com')).not.toHaveProperty('modul')
	})

	it('PATCH: Modul und Raum unabhängig von den anderen Nutzern des Raums', async () => {
		const token = trainerToken()
		await post(token, { email: 'a@example.com', name: 'A', role: 'teilnehmer', courseId: '030' })
		await post(token, {
			email: 'e@example.com',
			name: 'E',
			role: 'teilnehmer',
			courseId: '031',
			modul: AAE,
		})

		// A zieht in den Raum von E und bleibt Primary
		expect((await patch(token, 'a@example.com', { courseId: '031' })).status).toBe(200)
		expect(authMod.getUser('a@example.com')!.courseId).toBe('031')
		expect(authMod.userModul(authMod.getUser('a@example.com')!)).toBe('primary')
		// E wechselt auf Primary, A auf AAE
		expect((await patch(token, 'e@example.com', { modul: 'primary' })).status).toBe(200)
		expect((await patch(token, 'a@example.com', { modul: AAE })).status).toBe(200)
		expect(authMod.userModul(authMod.getUser('e@example.com')!)).toBe('primary')
		expect(authMod.userModul(authMod.getUser('a@example.com')!)).toBe(AAE)

		expect((await patch(token, 'a@example.com', { modul: 'quatsch' })).status).toBe(400)
		expect((await patch(token, 'niemand@example.com', { modul: AAE })).status).toBe(404)
	})

	it('/auth/status: Boardliste nur für Staff (Rolle aus users.json)', async () => {
		const boards = [
			{ modul: 'intro', name: 'Intro' },
			{ modul: 'primary', name: 'Primary' },
			{ modul: AAE, name: 'Second' },
			{ modul: 'trail', name: 'Trail' },
			{ modul: 'lab', name: 'Lab' },
			{ modul: 'demo', name: 'Boardwalk demo' },
		]
		authMod.createUser('tr@example.com', 'Tr', 'trainer', '001')
		authMod.createUser('fl@example.com', 'Fl', 'freelancer', '001', AAE)
		authMod.createUser('tn@example.com', 'Tn', 'teilnehmer', '001', AAE)
		const tr = authMod.createSessionToken('tr@example.com', 'trainer', 'Tr')
		const fl = authMod.createSessionToken('fl@example.com', 'freelancer', 'Fl')
		const tn = authMod.createSessionToken('tn@example.com', 'teilnehmer', 'Tn')

		expect((await status(tr)).body.user).toMatchObject({ modul: 'primary', boards })
		expect((await status(fl)).body.user).toMatchObject({ modul: AAE, boards })
		const teil = (await status(tn)).body.user
		expect(teil.modul).toBe(AAE)
		expect(teil).not.toHaveProperty('boards')

		// herabgestuft: das Token sagt noch trainer, users.json nicht mehr → keine Boardliste
		authMod.setRole('tr@example.com', 'teilnehmer')
		expect((await status(tr)).body.user).not.toHaveProperty('boards')
	})
})

describe('Gruppenlink (/auth/gruppe/:token)', () => {
	let kurs: typeof import('../../server/board/kurs-boards.js')
	let routes: typeof import('../../server/auth-routes.js')
	let board: import('../../server/board/kurs-boards.js').KursBoard
	let n = 0

	const ROOM = 'k-2026-11-19-trail-abc123'
	const eigeneSeite = { 'Sec-Fetch-Site': 'same-origin' }

	beforeAll(async () => {
		kurs = await import('../../server/board/kurs-boards.js')
		routes = await import('../../server/auth-routes.js')
		board = kurs.kursBoards().anlegen({
			id: ROOM,
			modul: 'trail',
			datum: '2026-11-19',
			trainer: 'Tina',
			gruppe: '1',
			stand: 'trail@000000000000',
			erstelltVon: { email: 'tr@example.com', name: 'Tr' },
		})
	})

	/** Frischer Router mit eigenem Limit; je Test eigene IP, damit nichts vom Nachbartest zählt. */
	function neueApp(gruppenLimit?: { max?: number; fensterMs?: number; maxEintraege?: number }) {
		const a = express()
		a.use(express.json())
		a.use('/auth', routes.createAuthRouter({ gruppenLimit }))
		return a
	}
	const ip = () => `10.0.0.${++n}`
	const beitreten = (
		a: Express,
		name: unknown = 'Gina',
		headers: Record<string, string> = eigeneSeite,
	) =>
		request(a)
			.post(`/auth/gruppe/${board.link.token}`)
			.set({ 'X-Real-IP': ip(), ...headers })
			.send({ name })

	it('GET: bekanntes Token liefert Board-Name und Modul, ohne Sitzung nicht angemeldet', async () => {
		const res = await request(neueApp()).get(`/auth/gruppe/${board.link.token}`)
		expect(res.status).toBe(200)
		expect(res.body).toEqual({
			board: { name: board.name, modul: 'trail' },
			angemeldet: false,
			staff: false,
		})
		expect(JSON.stringify(res.body)).not.toContain(board.link.token)
	})

	it('GET und POST: unbekanntes und falsch geformtes Token geben dieselbe 404', async () => {
		const a = neueApp()
		const falsch = [
			'x',
			'a'.repeat(31),
			'a'.repeat(33),
			'a'.repeat(32),
			`${'a'.repeat(31)}!`,
			'..%2F..',
		]
		const antworten = []
		for (const t of falsch) {
			antworten.push(await request(a).get(`/auth/gruppe/${t}`))
			antworten.push(
				await request(a).post(`/auth/gruppe/${t}`).set(eigeneSeite).send({ name: 'Gina' }),
			)
		}
		for (const r of antworten) {
			expect(r.status).toBe(404)
			expect(r.body).toEqual(antworten[0].body)
			expect(r.headers['set-cookie']).toBeUndefined()
		}
	})

	it('POST: setzt das Sitzungs-Cookie wie /invite, Gast-Form mit Raum und Version', async () => {
		const res = await beitreten(neueApp(), '  Gina Gast  ')
		expect(res.status).toBe(200)
		expect(res.body).toEqual({ ok: true })
		const cookie = extractSessionCookie(res.headers['set-cookie'])
		expect(cookie).toContain('SameSite=Lax')
		expect(cookie).toContain('Path=/')
		expect(cookie).toContain(`Max-Age=${30 * 24 * 60 * 60}`)
		expect(cookie).not.toContain('Secure')

		const token = decodeURIComponent(/^session=([^;]+)/.exec(cookie)![1])
		const payload = authMod.validateSessionToken(token)!
		expect(payload.email).toMatch(new RegExp(`^gast/${ROOM}/1/[0-9a-f]{16}$`))
		expect(payload.role).toBe('teilnehmer')
		expect(payload.name).toBe('Gina Gast')
		// nichts gespeichert
		expect(authMod.listUsers()).toEqual([])

		const secure = await beitreten(neueApp(), 'Gina', {
			...eigeneSeite,
			'X-Forwarded-Proto': 'https',
		})
		expect(secure.headers['set-cookie']?.[0]).toContain('Secure')
	})

	it('POST: Name leer, nur Leerzeichen, zu lang, mit Steuerzeichen oder kein Text gibt 400 ohne Cookie', async () => {
		const a = neueApp()
		for (const name of [
			'',
			'   ',
			'x'.repeat(41),
			'Gi\nna',
			'Gi\u0000na',
			'Gi\u202Ena',
			42,
			null,
			['a'],
		]) {
			const res = await beitreten(a, name)
			expect(res.status, JSON.stringify(name)).toBe(400)
			expect(res.headers['set-cookie']).toBeUndefined()
		}
		// kein Name im Rumpf
		const ohne = await request(a).post(`/auth/gruppe/${board.link.token}`).set(eigeneSeite).send({})
		expect(ohne.status).toBe(400)
		expect((await beitreten(a, 'x'.repeat(40))).status).toBe(200)
	})

	it('POST: nur von der eigenen Seite (Sec-Fetch-Site, sonst Origin)', async () => {
		const a = neueApp()
		for (const site of ['cross-site', 'same-site', 'none']) {
			const res = await beitreten(a, 'Gina', { 'Sec-Fetch-Site': site })
			expect(res.status, site).toBe(403)
			expect(res.headers['set-cookie']).toBeUndefined()
		}
		// Sec-Fetch-Site hat Vorrang vor Origin
		expect(
			(await beitreten(a, 'Gina', { 'Sec-Fetch-Site': 'cross-site', Origin: 'http://127.0.0.1' }))
				.status,
		).toBe(403)
		// ohne Sec-Fetch-Site: Origin gegen den Host
		const host = { Host: 'board.example' }
		expect((await beitreten(a, 'Gina', { ...host, Origin: 'https://evil.example' })).status).toBe(
			403,
		)
		expect((await beitreten(a, 'Gina', { ...host, Origin: 'kein url' })).status).toBe(403)
		expect((await beitreten(a, 'Gina', { ...host, Origin: 'https://board.example' })).status).toBe(
			200,
		)
		// weder noch (curl): wie bei /invite erlaubt
		expect((await beitreten(a, 'Gina', {})).status).toBe(200)
		// 403 vor 404: kein Hinweis, ob das Token stimmt
		const fremd = await request(a)
			.post(`/auth/gruppe/${'a'.repeat(32)}`)
			.set('Sec-Fetch-Site', 'cross-site')
			.send({ name: 'G' })
		expect(fremd.status).toBe(403)
	})

	it('POST mit Staff-Sitzung: 409, kein Cookie-Wechsel; GET meldet staff und angemeldet', async () => {
		const a = neueApp()
		for (const rolle of ['trainer', 'freelancer'] as const) {
			authMod.createUser(`${rolle}@example.com`, rolle, rolle)
			const t = authMod.createSessionToken(`${rolle}@example.com`, rolle, rolle)
			const post = await beitreten(a).set('Cookie', `session=${t}`)
			expect(post.status).toBe(409)
			expect(post.headers['set-cookie']).toBeUndefined()
			const get = await request(a)
				.get(`/auth/gruppe/${board.link.token}`)
				.set('Authorization', `Bearer ${t}`)
			expect(get.body).toMatchObject({ angemeldet: true, staff: true })
			// nur Staff erfährt den Raum (Knopf „Board öffnen“ der Beitrittsseite)
			expect(get.body.board.id).toBe(board.id)
		}
		// Teilnehmer mit Einladung ist kein Staff: Beitritt erlaubt, aber nicht „angemeldet“
		authMod.createUser('tn@example.com', 'Tn', 'teilnehmer')
		const tn = authMod.createSessionToken('tn@example.com', 'teilnehmer', 'Tn')
		expect((await beitreten(a).set('Cookie', `session=${tn}`)).status).toBe(200)
		const get = await request(a)
			.get(`/auth/gruppe/${board.link.token}`)
			.set('Cookie', `session=${tn}`)
		expect(get.body).toMatchObject({ angemeldet: false, staff: false })
		expect(get.body.board.id).toBeUndefined()
		// Staff, dessen Konto gelöscht wurde, gilt nicht mehr als Staff
		authMod.removeUser('trainer@example.com')
		const alt = authMod.createSessionToken('trainer@example.com', 'trainer', 'trainer')
		expect((await beitreten(a).set('Cookie', `session=${alt}`)).status).toBe(200)
	})

	it('Gast: GET angemeldet nur für dieses Board; erneut beitreten gibt neue Kennung; /status ohne E-Mail', async () => {
		const a = neueApp()
		const erst = extractSessionCookie((await beitreten(a, 'Gina')).headers['set-cookie'])
		const get = await request(a).get(`/auth/gruppe/${board.link.token}`).set('Cookie', erst)
		expect(get.body).toEqual({
			board: { name: board.name, modul: 'trail' },
			angemeldet: true,
			staff: false,
		})

		// anderes Board: nicht angemeldet
		const anderes = kurs.kursBoards().anlegen({
			id: 'k-2026-11-19-trail-def456',
			modul: 'trail',
			datum: '2026-11-19',
			trainer: 'Tina',
			gruppe: '2',
			stand: 'trail@000000000000',
			erstelltVon: { email: 'tr@example.com', name: 'Tr' },
		})
		const get2 = await request(a).get(`/auth/gruppe/${anderes.link.token}`).set('Cookie', erst)
		expect(get2.body.angemeldet).toBe(false)

		// erneut beitreten (neuer Name, neue Kennung), auch mit der alten Sitzung
		const neu = await beitreten(a, 'Gerd').set('Cookie', erst)
		expect(neu.status).toBe(200)
		const neuCookie = extractSessionCookie(neu.headers['set-cookie'])
		const mail = (c: string) =>
			authMod.validateSessionToken(decodeURIComponent(/^session=([^;]+)/.exec(c)![1]))!.email
		expect(mail(neuCookie)).not.toBe(mail(erst))

		const st = await request(a).get('/auth/status').set('Cookie', neuCookie)
		expect(st.body.authenticated).toBe(true)
		expect(st.body.user).toEqual({
			name: 'Gerd',
			role: 'teilnehmer',
			courseId: ROOM,
			modul: 'trail',
			gast: true,
			kursBoard: { id: ROOM, name: board.name, stand: board.stand },
		})
		expect(JSON.stringify(st.body)).not.toContain('gast/')
		expect(JSON.stringify(st.body)).not.toContain(board.link.token)
	})

	it('/status: eingeladener Teilnehmer eines Kurs-Boards bekommt kursBoard, gewöhnlicher nicht', async () => {
		// POST/PATCH /auth/users und createUser lehnen `k-…` ab: der Nutzer wird direkt in users.json geschrieben
		const store = authMod.loadUsers()
		const nutzer = (email: string, courseId: string) => ({
			email,
			name: 'Tina Teil',
			role: 'teilnehmer' as const,
			courseId,
			modul: 'trail' as const,
			inviteToken: 'x'.repeat(32),
			createdAt: '2026-11-19T00:00:00Z',
		})
		store.users['kurs@example.com'] = nutzer('kurs@example.com', ROOM)
		store.users['normal@example.com'] = nutzer('normal@example.com', '001')
		authMod.saveUsers(store)
		const status = (email: string) =>
			request(neueApp())
				.get('/auth/status')
				.set(
					'Authorization',
					`Bearer ${authMod.createSessionToken(email, 'teilnehmer', 'Tina Teil')}`,
				)

		const kurs1 = (await status('kurs@example.com')).body.user
		expect(kurs1).toEqual({
			email: 'kurs@example.com',
			name: 'Tina Teil',
			role: 'teilnehmer',
			courseId: ROOM,
			modul: 'trail',
			manifestUrl: '/board-content/trail/manifest.json',
			kursBoard: { id: ROOM, name: board.name, stand: board.stand },
		})
		expect(JSON.stringify(kurs1)).not.toContain(board.link.token)

		const normal = (await status('normal@example.com')).body.user
		expect(normal).toEqual({
			email: 'normal@example.com',
			name: 'Tina Teil',
			role: 'teilnehmer',
			courseId: '001',
			modul: 'trail',
			manifestUrl: '/board-content/trail/manifest.json',
		})
		expect(normal).not.toHaveProperty('kursBoard')
	})

	it('Gast: /me ohne E-Mail, Nutzerverwaltung gesperrt, kein 500', async () => {
		const a = neueApp()
		const cookie = extractSessionCookie((await beitreten(a, 'Gina')).headers['set-cookie'])
		const me = await request(a).get('/auth/me').set('Cookie', cookie)
		expect(me.status).toBe(200)
		expect(me.body).toEqual({ name: 'Gina', role: 'teilnehmer', modul: 'trail', gast: true })

		for (const [methode, pfad] of [
			['get', '/auth/users'],
			['post', '/auth/users'],
			['patch', '/auth/users/x'],
			['delete', '/auth/users/x'],
		] as const) {
			const res = await request(a)[methode](pfad).set('Cookie', cookie).send({})
			expect(res.status, `${methode} ${pfad}`).toBe(403)
		}
	})

	it('nach „Link erneuern“ ist die alte Gast-Sitzung abgemeldet, der alte Link tot', async () => {
		const eigenes = kurs.kursBoards().anlegen({
			id: 'k-2026-11-19-trail-777777',
			modul: 'trail',
			datum: '2026-11-19',
			trainer: 'Tina',
			gruppe: '3',
			stand: 'trail@000000000000',
			erstelltVon: { email: 'tr@example.com', name: 'Tr' },
		})
		const a = neueApp()
		const beitritt = await request(a)
			.post(`/auth/gruppe/${eigenes.link.token}`)
			.set({ ...eigeneSeite, 'X-Real-IP': ip() })
			.send({ name: 'Gina' })
		const cookie = extractSessionCookie(beitritt.headers['set-cookie'])
		expect((await request(a).get('/auth/status').set('Cookie', cookie)).body.authenticated).toBe(
			true,
		)

		const neu = kurs.kursBoards().linkErneuern(eigenes.id)!
		expect(neu.link.version).toBe(2)
		expect((await request(a).get('/auth/status').set('Cookie', cookie)).body).toEqual({
			authenticated: false,
		})
		expect((await request(a).get('/auth/me').set('Cookie', cookie)).status).toBe(401)
		expect((await request(a).get(`/auth/gruppe/${eigenes.link.token}`)).status).toBe(404)

		// über den neuen Link wieder drin, mit Version 2
		const wieder = await request(a)
			.post(`/auth/gruppe/${neu.link.token}`)
			.set({ ...eigeneSeite, 'X-Real-IP': ip() })
			.send({ name: 'Gina' })
		const c2 = extractSessionCookie(wieder.headers['set-cookie'])
		expect((await request(a).get('/auth/status').set('Cookie', c2)).body.authenticated).toBe(true)
	})

	it('Rate-Limit je IP: 429 mit Retry-After, andere IP unberührt, Fenster läuft ab, Obergrenze der Einträge', async () => {
		const a = neueApp({ max: 3, fensterMs: 200 })
		const get = (adresse: string) =>
			request(a).get(`/auth/gruppe/${board.link.token}`).set('X-Real-IP', adresse)
		for (let i = 0; i < 3; i++) expect((await get('9.9.9.9')).status).toBe(200)
		const zuViel = await get('9.9.9.9')
		expect(zuViel.status).toBe(429)
		expect(Number(zuViel.headers['retry-after'])).toBeGreaterThanOrEqual(1)
		// POST zählt mit demselben Zähler
		expect((await beitreten(a, 'Gina', eigeneSeite).set('X-Real-IP', '9.9.9.9')).status).toBe(429)
		// X-Real-IP, nicht die Verbindung: andere Adresse hat eigenes Konto
		expect((await get('8.8.8.8')).status).toBe(200)
		// 404 zählt ebenfalls (Token-Raten)
		for (let i = 0; i < 3; i++)
			await request(a)
				.get(`/auth/gruppe/${'b'.repeat(32)}`)
				.set('X-Real-IP', '7.7.7.7')
		expect(
			(
				await request(a)
					.get(`/auth/gruppe/${'b'.repeat(32)}`)
					.set('X-Real-IP', '7.7.7.7')
			).status,
		).toBe(429)
		// andere Routen unter /auth sind nicht begrenzt
		for (let i = 0; i < 6; i++)
			expect((await request(a).get('/auth/status').set('X-Real-IP', '9.9.9.9')).status).toBe(200)
		// Fenster abgelaufen
		await new Promise((r) => setTimeout(r, 250))
		expect((await get('9.9.9.9')).status).toBe(200)

		// Obergrenze: mit 2 Einträgen verdrängt eine dritte IP die älteste; deren Zähler beginnt neu
		const klein = neueApp({ max: 1, fensterMs: 60_000, maxEintraege: 2 })
		const g = (adresse: string) =>
			request(klein).get(`/auth/gruppe/${board.link.token}`).set('X-Real-IP', adresse)
		expect((await g('1.1.1.1')).status).toBe(200)
		expect((await g('1.1.1.1')).status).toBe(429)
		await g('2.2.2.2')
		await g('3.3.3.3') // verdrängt 1.1.1.1
		expect((await g('1.1.1.1')).status).toBe(200)
	})

	it('Rate-Limit ohne X-Real-IP: Adresse der Verbindung', async () => {
		const a = neueApp({ max: 1 })
		expect((await request(a).get(`/auth/gruppe/${board.link.token}`)).status).toBe(200)
		expect((await request(a).get(`/auth/gruppe/${board.link.token}`)).status).toBe(429)
	})
})
