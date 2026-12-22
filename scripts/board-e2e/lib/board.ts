/**
 * Helper for the browser suites (scripts/board-e2e/*.ts): a throw-away stack on the test courses.
 *
 * It starts the sync server and the Vite dev server on the ports of the suite, with a fresh temporary data directory
 * and the test content root `tests/content/built/` (courses `sample` and `sample-wide`, passed to both servers as
 * `BOARD_CONTENT_DIR`, see server/board/content-dir.ts). The suite then
 *
 *   1. creates staff accounts and their sessions (`createStaff`),
 *   2. creates a course board of a course through the real route (`createCourseBoard`),
 *   3. joins as a guest through the real group link (`joinAsGuest`),
 *   4. opens the board in a browser context as staff or as guest (`openBoard`),
 *   5. stops everything (`stopStack`).
 *
 * Example (a whole suite skeleton):
 *
 *   const stack = await startStack({ port: 5831, syncPort: 3431 })
 *   const browser = await chromium.launch()
 *   try {
 *     const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')
 *     const board = await createCourseBoard(stack, trainer, { course: 'sample' })
 *     const guest = await joinAsGuest(stack, board, 'Gina Guest')
 *     const t = await openBoard(browser, stack, trainer, { board: board.id })
 *     const g = await openBoard(browser, stack, guest)
 *     // ... checks on t.page and g.page, t.errors and g.errors hold console and page errors
 *   } finally {
 *     await browser.close()
 *     await stopStack(stack)
 *   }
 *
 * Nothing here changes what the engine does: the staff session comes from the real invite route, the guest session from
 * the real group link route, the board from `POST /board/kurs-boards`. The only forged thing is the account record of
 * the staff user, which `server/auth.ts` (`createUser`) writes into the temporary `users.json`, as the CLI does.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Browser, BrowserContext, Page } from 'playwright'

const ROOT = resolve(import.meta.dirname, '../../..')

/** The built test courses: `<dir>/public/board-content/` and `<dir>/server/board-content/`. */
export const TEST_CONTENT_DIR = join(ROOT, 'tests', 'content', 'built')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface StackOptions {
	/** Port of the Vite dev server (never 5173). */
	port: number
	/** Port of the sync server. */
	syncPort: number
	/** Content root for both servers; default `TEST_CONTENT_DIR`. `null`: the repository's own content. */
	contentDir?: string | null
	/** Makes the dev server reachable under the address of this computer in the network (default: only this computer) */
	network?: boolean
	/** Extra environment for the Vite dev server, for example `{ VITE_BOARD_PRAESENTIEREN: '1' }`. */
	viteEnv?: Record<string, string>
}

export interface Stack {
	/** `http://localhost:<port>`: what the browser opens. */
	base: string
	/** `http://localhost:<syncPort>`: the sync server itself (HTTP calls of the suite go here). */
	syncUrl: string
	/** Temporary directory that holds `auth/` (`AUTH_DATA_DIR`) and `server/data/board/` (the sync server's cwd). */
	tempDir: string
	/** Content root in use (`null`: the repository's own). */
	contentDir: string | null
	/** Processes started by `startStack`, stopped by `stopStack`. */
	readonly processes: ChildProcess[]
}

/** A signed-in account: the `session` cookie value (unencoded) and what the suite needs to name it. */
export interface Account {
	name: string
	role: 'trainer' | 'freelancer' | 'guest'
	/** Session token as the server put it into the cookie. */
	token: string
}

export interface CourseBoard {
	/** Board id (`k-<date>-<course>-<hex>`); staff opens it with `?board=<id>`. */
	id: string
	/** Course id of the board's only course. */
	course: string
	/** Full name as listed in the interface. */
	name: string
	/** Version of the frozen slide set (`<course>@<hex>`), needed for the print address. */
	stand: string
	/** Group link token (a secret: never print it). */
	linkToken: string
	/** `<base>/g/<token>`: the group link page. */
	linkUrl: string
}

async function reachable(url: string): Promise<boolean> {
	try {
		return (await fetch(url)).status < 500
	} catch {
		return false
	}
}

function spawnLogged(cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd: string) {
	const proc = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
	let log = ''
	proc.stdout?.on('data', (d) => (log += d))
	proc.stderr?.on('data', (d) => (log += d))
	return { proc, log: () => log.slice(-4000) }
}

async function waitReachable(url: string, proc: ChildProcess, log: () => string) {
	for (let i = 0; i < 150; i++) {
		if (await reachable(url)) return
		if (proc.exitCode !== null) throw new Error(`Process ended:\n${log()}`)
		await sleep(200)
	}
	throw new Error(`${url} not reachable:\n${log()}`)
}

async function stopProcess(proc: ChildProcess) {
	if (proc.exitCode !== null) return
	proc.kill('SIGTERM')
	for (let i = 0; i < 50 && proc.exitCode === null; i++) await sleep(100)
	if (proc.exitCode === null) proc.kill('SIGKILL')
}

/**
 * Starts the sync server and the Vite dev server on the given ports, both on the test content root and a fresh
 * temporary data directory. Throws when one of the ports is already served (it never reuses a foreign server). Sets
 * `AUTH_DATA_DIR` and `AUTH_SECRET` in this process, so `createStaff` can import `server/auth.ts` afterwards.
 *
 * Example: `const stack = await startStack({ port: 5831, syncPort: 3431 })`
 */
export async function startStack(options: StackOptions): Promise<Stack> {
	const { port, syncPort, viteEnv = {} } = options
	const contentDir = options.contentDir === undefined ? TEST_CONTENT_DIR : options.contentDir
	const base = `http://localhost:${port}`
	const syncUrl = `http://localhost:${syncPort}`
	for (const url of [`${syncUrl}/auth/status`, `${base}/`]) {
		if (await reachable(url)) throw new Error(`${url} is already served: choose other ports`)
	}
	const tempDir = mkdtempSync(join(tmpdir(), 'board-e2e-'))
	const authDir = join(tempDir, 'auth')
	mkdirSync(authDir, { recursive: true })
	const secret = randomBytes(32).toString('hex')
	process.env.AUTH_DATA_DIR = authDir
	process.env.AUTH_SECRET = secret
	const env: NodeJS.ProcessEnv = {
		...process.env,
		AUTH_DATA_DIR: authDir,
		AUTH_SECRET: secret,
		// The suites look for the German interface texts; a caller may set another language
		BOARD_LANGUAGE: process.env.BOARD_LANGUAGE ?? 'de',
		VITE_BOARD_LANGUAGE: process.env.BOARD_LANGUAGE ?? 'de',
		...(contentDir ? { BOARD_CONTENT_DIR: contentDir } : {}),
	}
	if (!contentDir) delete env.BOARD_CONTENT_DIR
	const stack: Stack = { base, syncUrl, tempDir, contentDir, processes: [] }
	try {
		// cwd = temp directory: the sync server keeps the boards in <cwd>/server/data/board
		const sync = spawnLogged(
			join(ROOT, 'node_modules/.bin/tsx'),
			[join(ROOT, 'server/sync.ts')],
			{ ...env, SYNC_PORT: String(syncPort), TSX_TSCONFIG_PATH: join(ROOT, 'tsconfig.json') },
			tempDir,
		)
		stack.processes.push(sync.proc)
		await waitReachable(`${syncUrl}/auth/status`, sync.proc, sync.log)
		const vite = spawnLogged(
			join(ROOT, 'node_modules/.bin/vite'),
			[
				'--port',
				String(port),
				'--strictPort',
				'--bypass-lock',
				...(options.network ? ['--host'] : []),
			],
			{ ...env, ...viteEnv, SYNC_PORT: String(syncPort) },
			ROOT,
		)
		stack.processes.push(vite.proc)
		await waitReachable(`${base}/`, vite.proc, vite.log)
	} catch (error) {
		await stopStack(stack)
		throw error
	}
	console.log(
		`Stack: sync ${stack.processes[0].pid}, vite ${stack.processes[1].pid}, ${base}/, content ${contentDir ?? 'repository'}`,
	)
	return stack
}

/** Stops the processes `startStack` started (only those) and removes the temporary directory. Safe to call twice. */
export async function stopStack(stack: Stack): Promise<void> {
	for (const proc of stack.processes.splice(0).reverse()) await stopProcess(proc)
	rmSync(stack.tempDir, { recursive: true, force: true })
}

/**
 * Creates a staff account (trainer or freelancer) in the temporary `users.json` and signs it in through the real
 * invite route (`GET /auth/invite?token=...`), returning the session the server put into the cookie.
 *
 * Example: `const trainer = await createStaff(stack, 'trainer', 'Tina Trainer')`
 */
export async function createStaff(
	stack: Stack,
	role: 'trainer' | 'freelancer',
	name: string,
): Promise<Account> {
	// server/auth.ts reads AUTH_DATA_DIR when it loads, which startStack has set
	const auth = await import('../../../server/auth.js')
	const email = `${role}-${randomBytes(4).toString('hex')}@e2e.local`
	const { inviteToken } = auth.createUser(email, name, role, 'e2e')
	// The route accepts only a top-level navigation, so the request says it is one, as a browser does. fetch (undici)
	// sets Sec-Fetch-Mode itself, hence node:http.
	const token = await new Promise<string | null>((done, fail) => {
		const url = new URL(`${stack.syncUrl}/auth/invite?token=${encodeURIComponent(inviteToken)}`)
		get(url, { headers: { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } }, (res) => {
			res.resume()
			const cookie = (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('session='))
			const value = cookie?.split(';')[0].slice('session='.length)
			done(value ? decodeURIComponent(value) : null)
		}).on('error', fail)
	})
	if (!token) throw new Error(`Invite of ${role} gave no session cookie`)
	return { name, role, token }
}

function sessionFromResponse(res: Response): string | null {
	const cookie = res.headers.getSetCookie().find((c) => c.startsWith('session='))
	const value = cookie?.split(';')[0].slice('session='.length)
	return value ? decodeURIComponent(value) : null
}

/**
 * Creates a course board of `course` from the template through the real route `POST /board/kurs-boards` (freezes the
 * slide set, copies the template). The date is today, the group "1", the trainer name the account's name.
 *
 * Example: `const board = await createCourseBoard(stack, trainer, { course: 'sample' })`
 */
export async function createCourseBoard(
	stack: Stack,
	staff: Account,
	options: { course: string; group?: string; date?: string },
): Promise<CourseBoard> {
	const res = await fetch(`${stack.syncUrl}/board/kurs-boards`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
		body: JSON.stringify({
			modul: options.course,
			datum: options.date ?? new Date().toISOString().slice(0, 10),
			trainer: staff.name,
			gruppe: options.group ?? '1',
		}),
	})
	if (res.status !== 201) {
		throw new Error(
			`Creating a course board of ${options.course} failed: ${res.status} ${await res.text()}`,
		)
	}
	const body = (await res.json()) as {
		board: { id: string; name: string; stand: string }
		link: { token: string }
	}
	return {
		id: body.board.id,
		course: options.course,
		name: body.board.name,
		stand: body.board.stand,
		linkToken: body.link.token,
		linkUrl: `${stack.base}/g/${body.link.token}`,
	}
}

/**
 * Joins a course board as a guest through the real group link route (`POST /auth/gruppe/<token>` with a name) and
 * returns the guest session the server put into the cookie.
 *
 * Example: `const guest = await joinAsGuest(stack, board, 'Gina Guest')`
 */
export async function joinAsGuest(
	stack: Stack,
	board: CourseBoard,
	name: string,
): Promise<Account> {
	const res = await fetch(`${stack.syncUrl}/auth/gruppe/${encodeURIComponent(board.linkToken)}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ name }),
	})
	const token = res.ok ? sessionFromResponse(res) : null
	if (!token) throw new Error(`Joining ${board.id} as a guest failed: ${res.status}`)
	return { name, role: 'guest', token }
}

/** A page of the suite with the errors the browser logged for it. */
export interface OpenBoard {
	context: BrowserContext
	page: Page
	/** Page errors and console errors, prefixed with `who`. Expected errors are the suite's to filter. */
	errors: string[]
}

export interface OpenOptions {
	/** Staff only: the course board to open (`?board=<id>`). */
	board?: string
	/** Staff only: the template of a course (`?vorlage=<course>`). */
	template?: string
	/** Viewport; default 1440 by 900. */
	viewport?: { width: number; height: number }
	/** Label for error lines; default the account's name. */
	who?: string
}

/**
 * Opens the board in a new browser context signed in as `account` and waits until it is ready and synced. A guest
 * needs no option (the session belongs to one board); staff names the board (`board`) or the template (`template`).
 *
 * Example: `const t = await openBoard(browser, stack, trainer, { board: board.id })`
 */
export async function openBoard(
	browser: Browser,
	stack: Stack,
	account: Account,
	options: OpenOptions = {},
): Promise<OpenBoard> {
	const context = await browser.newContext({
		viewport: options.viewport ?? { width: 1440, height: 900 },
		deviceScaleFactor: 1,
	})
	await context.addInitScript('globalThis.__name = (f) => f')
	await context.addCookies([
		{
			name: 'session',
			value: encodeURIComponent(account.token),
			url: stack.base,
			// like the server: unreadable for scripts of the page
			httpOnly: true,
			sameSite: 'Lax',
		},
	])
	const page = await context.newPage()
	const errors: string[] = []
	const who = options.who ?? account.name
	page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`))
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(`${who}: ${m.text()}`)
	})
	const query = options.board
		? `?board=${encodeURIComponent(options.board)}`
		: options.template
			? `?vorlage=${encodeURIComponent(options.template)}`
			: ''
	await page.goto(`${stack.base}/${query}`)
	await page.waitForFunction(
		() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true,
		undefined,
		{ timeout: 30000 },
	)
	await page.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
	return { context, page, errors }
}

/**
 * Address of the print view of one row of a course board (staff only), with the frozen slide set.
 *
 * Example: `await page.goto(printUrl(stack, board, 'basics'))`
 */
export function printUrl(stack: Stack, board: CourseBoard, group: string): string {
	return `${stack.base}/neu/druck/${board.id}/${group}?modul=${board.course}&stand=${encodeURIComponent(board.stand)}`
}

export interface OpenWithOptions extends OpenOptions {
	/** Extra options for the browser context, for example `{ hasTouch: true }` or `{ acceptDownloads: true }`. */
	contextOptions?: NonNullable<Parameters<Browser['newContext']>[0]>
	/** Address to open instead of `stack.base`, for example the machine's network address (no secure context). */
	origin?: string
	/** Permissions to grant for `stack.base`, for example `['clipboard-read', 'clipboard-write']`. */
	permissions?: string[]
	/** Console errors whose text matches are not collected in `errors` (expected 4xx of a rejection check, say). */
	ignoreErrors?: RegExp
}

/**
 * Like `openBoard`, with what some suites need on top: context options (touch, downloads), permissions, another
 * origin, and a filter for expected console errors. `openBoard` itself stays as it is.
 *
 * Example: `const t = await openBoardWith(browser, stack, guest, { contextOptions: { hasTouch: true } })`
 */
export async function openBoardWith(
	browser: Browser,
	stack: Stack,
	account: Account,
	options: OpenWithOptions = {},
): Promise<OpenBoard> {
	const origin = options.origin ?? stack.base
	const context = await browser.newContext({
		viewport: options.viewport ?? { width: 1440, height: 900 },
		deviceScaleFactor: 1,
		...options.contextOptions,
	})
	if (options.permissions)
		await context.grantPermissions(options.permissions, { origin: stack.base })
	await context.addInitScript('globalThis.__name = (f) => f')
	await context.addCookies([
		{
			name: 'session',
			value: encodeURIComponent(account.token),
			url: origin,
			httpOnly: true,
			sameSite: 'Lax',
		},
	])
	const page = await context.newPage()
	const errors: string[] = []
	const who = options.who ?? account.name
	page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`))
	page.on('console', (m) => {
		if (m.type() === 'error' && !options.ignoreErrors?.test(m.text()))
			errors.push(`${who}: ${m.text()}`)
	})
	const query = options.board
		? `?board=${encodeURIComponent(options.board)}`
		: options.template
			? `?vorlage=${encodeURIComponent(options.template)}`
			: ''
	await page.goto(`${origin}/${query}`)
	await page.waitForFunction(
		() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true,
		undefined,
		{ timeout: 30000 },
	)
	await page.waitForSelector('.board-status[data-status="synced"]', { timeout: 15000 })
	return { context, page, errors }
}

/**
 * A browser context signed in as `account`, or without any session when `account` is `null` (for the group link page
 * of a guest who has not joined yet). `touch` makes it a touch device (phone or tablet). Unlike `openBoard` it opens no
 * page: the suite creates its pages and decides what to wait for. Same cookie as `openBoard`.
 *
 * Example: `const ctx = await newBrowserContext(browser, stack, guest, { viewport: { width: 390, height: 844 }, touch: true })`
 */
export async function newBrowserContext(
	browser: Browser,
	stack: Stack,
	account: Account | null,
	options: { viewport?: { width: number; height: number }; touch?: boolean } = {},
): Promise<BrowserContext> {
	const context = await browser.newContext({
		viewport: options.viewport ?? { width: 1440, height: 900 },
		deviceScaleFactor: 1,
		hasTouch: options.touch ?? false,
		isMobile: options.touch ?? false,
	})
	await context.addInitScript('globalThis.__name = (f) => f')
	if (account) {
		await context.addCookies([
			{
				name: 'session',
				value: encodeURIComponent(account.token),
				url: stack.base,
				httpOnly: true,
				sameSite: 'Lax',
			},
		])
	}
	return context
}

/**
 * Restarts the sync server of the stack on the same port, the same data directory, the same secret and the same content
 * root: sessions, accounts, course boards and stored board data survive, open connections break and reconnect. Waits
 * until the new server answers.
 *
 * Example: `await restartSync(stack)`
 */
export async function restartSync(stack: Stack): Promise<void> {
	const old = stack.processes[0]
	if (!old) throw new Error('The stack has no sync server')
	await stopProcess(old)
	const syncPort = new URL(stack.syncUrl).port
	const env: NodeJS.ProcessEnv = {
		...process.env,
		SYNC_PORT: syncPort,
		TSX_TSCONFIG_PATH: join(ROOT, 'tsconfig.json'),
	}
	if (stack.contentDir) env.BOARD_CONTENT_DIR = stack.contentDir
	else delete env.BOARD_CONTENT_DIR
	const sync = spawnLogged(
		join(ROOT, 'node_modules/.bin/tsx'),
		[join(ROOT, 'server/sync.ts')],
		env,
		stack.tempDir,
	)
	stack.processes[0] = sync.proc
	await waitReachable(`${stack.syncUrl}/auth/status`, sync.proc, sync.log)
}
