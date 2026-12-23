/**
 * npm start: the whole board with accounts, in one process on one port, for a person who is not a programmer.
 *
 *   npm start                                            trainer link and the group links of all course boards
 *   npm start -- --name "Anna"                           name of the trainer (first start only)
 *   npm start -- --course <id> --group "<name>"          also creates the board of this group, if there is none yet
 *   npm start -- --share                                 also reachable from outside this network, through a tunnel
 *   npm start -- --port <port>                           another port than 8400
 *   npm start -- --background                            prints the links and ends, Boardwalk keeps running (for agents)
 *   npm start -- --stop                                  saves everything and stops the running Boardwalk
 *
 * When Boardwalk is already running, the command uses it: it creates the board, brings changed slides to the boards,
 * prints the links and ends. While it runs, it notices every new import (scripts/board-content/import.ts): a new course
 * can be used at once, and the boards of a changed course show the new slides, with the same link and all notes.
 *
 * It builds the app when the source changed, starts the server (server/sync.ts, which then serves the app and the
 * slides too, server/web.ts), makes sure there is a trainer, and prints the links in plain words. Group links carry an
 * address that other people can reach: that of this computer in the local network, or that of the tunnel. All data is
 * in server/data/. Ctrl+C saves the boards and stops.
 *
 * For a server that is always on, see docs/self-hosting.md.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { Resolver, resolve4, resolveNs } from 'node:dns/promises'
import {
	closeSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	watchFile,
	writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const ROOT = resolve(import.meta.dirname, '..')
const WEB_DIR = join(ROOT, 'node_modules', '.cache', 'boardwalk-web')
const DEFAULT_PORT = 8400
const TRAINER_EMAIL = 'trainer@boardwalk.local'
const DATA_DIR = resolve(process.env.AUTH_DATA_DIR ?? join(ROOT, 'server', 'data'))
/** Which process runs Boardwalk (`{ pid, port }`), for `--stop` */
const RUNNING_FILE = join(DATA_DIR, 'running.json')
/** Output of a Boardwalk in the background. It holds the links, so it lies with the other secrets. */
const LOG_FILE = join(DATA_DIR, 'boardwalk.log')
/** Last line of the output once everything is ready */
const READY = 'When your agent changes the slides, the boards show them by themselves.'

/** Ends with a message for a person, without a stack trace. */
function stop(message: string): never {
	console.error(`\n${message}\n`)
	process.exit(1)
}

/** The address of this computer in the local network, or null. Connecting a UDP socket sends nothing. */
export function networkAddress(): Promise<string | null> {
	return new Promise((done) => {
		const socket = createSocket('udp4')
		const finish = (address: string | null) => {
			socket.close()
			done(address)
		}
		socket.once('error', () => finish(null))
		socket.connect(9, '192.0.2.1', () => {
			const { address } = socket.address()
			finish(address === '0.0.0.0' || address.startsWith('127.') ? null : address)
		})
	})
}

function portIsFree(port: number): Promise<boolean> {
	return new Promise((done) => {
		const probe = createServer()
		probe.once('error', () => done(false))
		probe.listen(port, '0.0.0.0', () => probe.close(() => done(true)))
	})
}

/** Fingerprint of everything the built app depends on (names, sizes, times). */
function sourceFingerprint(): string {
	const hash = createHash('sha256')
	const add = (path: string) => {
		const info = statSync(path)
		if (info.isDirectory()) {
			for (const name of readdirSync(path).sort()) if (name !== 'data') add(join(path, name))
		} else hash.update(`${path}:${info.size}:${info.mtimeMs}\n`)
	}
	for (const part of ['src', 'server', 'index.html', 'vite.config.ts', 'package-lock.json']) {
		add(join(ROOT, part))
	}
	hash.update(process.env.BOARD_LANGUAGE ?? '')
	return hash.digest('hex')
}

async function buildWhenChanged(): Promise<void> {
	const stamp = join(WEB_DIR, '.fingerprint')
	const fingerprint = sourceFingerprint()
	if (existsSync(stamp) && readFileSync(stamp, 'utf8') === fingerprint) return
	console.log('Preparing the board. This takes a few seconds the first time.')
	if (process.env.BOARD_LANGUAGE) process.env.VITE_BOARD_LANGUAGE = process.env.BOARD_LANGUAGE
	const { build } = await import('vite')
	await build({
		root: ROOT,
		logLevel: 'error',
		// public/ is served from its folder (server/web.ts), so a new course needs no new build
		build: {
			outDir: WEB_DIR,
			emptyOutDir: true,
			copyPublicDir: false,
			reportCompressedSize: false,
		},
	})
	writeFileSync(stamp, fingerprint)
}

/**
 * Opens a Cloudflare quick tunnel to this port and returns its public address. It needs no account; the address is new
 * at every start and works until the process ends. Cloudflare means it for tests, not for permanent use.
 */
function openTunnel(port: number): Promise<{ url: string; process: ChildProcess }> {
	// An own, empty configuration: a config file of the user would turn the quick tunnel off
	const config = join(mkdtempSync(join(tmpdir(), 'boardwalk-')), 'tunnel.yml')
	writeFileSync(config, '')
	const child = spawn(
		'cloudflared',
		['tunnel', '--config', config, '--no-autoupdate', '--url', `http://localhost:${port}`],
		{ stdio: ['ignore', 'ignore', 'pipe'] },
	)
	return new Promise((done, fail) => {
		let log = ''
		const timer = setTimeout(() => {
			child.kill()
			fail(new Error(`The tunnel did not start within 40 seconds.\n${log.slice(-1500)}`))
		}, 40_000)
		child.once('error', () => {
			clearTimeout(timer)
			fail(
				new Error(
					'Sharing outside this network needs the free program "cloudflared" by Cloudflare. It is not installed.\n' +
						'  Mac:      brew install cloudflared\n' +
						'  Others:   https://developers.cloudflare.com/tunnel/downloads/\n' +
						'Install it and start again. Without --share the board works in the local network.',
				),
			)
		})
		child.once('exit', (code) => {
			clearTimeout(timer)
			fail(new Error(`The tunnel ended (code ${code}).\n${log.slice(-1500)}`))
		})
		child.stderr.on('data', (chunk: Buffer) => {
			log += chunk.toString()
			const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(log)?.[0]
			// the address is printed before the connection stands
			if (!url || !/Registered tunnel connection/i.test(log)) return
			clearTimeout(timer)
			done({ url, process: child })
		})
	})
}

/**
 * Waits until the new address of the tunnel is known. A computer that asks for it too early is told that it does not
 * exist and remembers this for minutes, so this asks the name servers of the tunnel directly, which nobody caches.
 */
async function addressIsKnown(url: string): Promise<void> {
	const { hostname } = new URL(url)
	const end = Date.now() + 30_000
	const names = await resolveNs(hostname.split('.').slice(-2).join('.')).catch(() => [])
	const servers = (await Promise.all(names.map((name) => resolve4(name).catch(() => [])))).flat()
	// Without an answer from outside there is nothing to ask: the usual time has to do
	if (servers.length === 0) {
		await wait(10_000)
		return
	}
	const resolver = new Resolver({ timeout: 2000, tries: 1 })
	resolver.setServers(servers)
	while (Date.now() < end) {
		if (await resolver.resolve4(hostname).catch(() => null)) return
		await wait(500)
	}
}

interface BoardInfo {
	id: string
	name: string
	modul: string
	gruppe: string
	link: { token: string }
}

/** Requests of the trainer to the running server. */
function client(local: string, token: string) {
	const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
	const post = (path: string, body: unknown = {}) =>
		fetch(`${local}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
	return {
		/** All boards and the address others reach them at, or null when this server does not know the trainer. */
		async list(): Promise<{ boards: BoardInfo[]; adresse: string } | null> {
			const res = await fetch(`${local}/board/kurs-boards`, { headers }).catch(() => null)
			if (!res?.ok) return null
			return (await res.json()) as { boards: BoardInfo[]; adresse: string }
		},
		async create(course: string, group: string, trainer: string): Promise<void> {
			const now = new Date()
			const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
				.map((n) => String(n).padStart(2, '0'))
				.join('-')
			const body = { modul: course, datum: today, trainer, gruppe: group }
			let res = await post('/board/kurs-boards', body)
			// A running board needs a moment to notice a course that was imported just now
			for (let i = 0; !res.ok && i < 3; i++) {
				await wait(1000)
				res = await post('/board/kurs-boards', body)
			}
			if (!res.ok) stop(`The board could not be created: ${await res.text()}`)
		},
		/** Brings the current slides to every board; returns the names of the boards that changed. */
		async updateSlides(boards: readonly BoardInfo[]): Promise<string[]> {
			const changed: string[] = []
			for (const board of boards) {
				const res = await post(`/board/kurs-boards/${board.id}/slides`)
				if (!res.ok)
					console.error(`The slides of "${board.name}" were not updated: ${await res.text()}`)
				else if (((await res.json()) as { updated: boolean }).updated) changed.push(board.name)
			}
			return changed
		},
	}
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

const answers = async (port: number) =>
	(await fetch(`http://localhost:${port}/healthz`).catch(() => null))?.ok ?? false

/** Stops the running Boardwalk. The server saves all boards before it ends (server/sync.ts). */
async function stopRunning(): Promise<void> {
	const running = existsSync(RUNNING_FILE)
		? (JSON.parse(readFileSync(RUNNING_FILE, 'utf8')) as { pid: number; port: number })
		: null
	if (!running || !(await answers(running.port))) return console.log('Boardwalk is not running.')
	process.kill(running.pid, 'SIGINT')
	for (let i = 0; i < 150; i++) {
		if (await portIsFree(running.port)) {
			return console.log('Boardwalk has stopped. Everything on the boards is saved.')
		}
		await wait(100)
	}
	stop('Boardwalk did not stop within 15 seconds.')
}

/** Starts this command again as a process of its own, waits until the links are there, prints them and ends. */
async function startInBackground(args: string[]): Promise<void> {
	mkdirSync(DATA_DIR, { recursive: true })
	const log = openSync(LOG_FILE, 'w', 0o600)
	const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...args], {
		cwd: ROOT,
		detached: true,
		stdio: ['ignore', log, log],
		env: { ...process.env, BOARDWALK_BACKGROUND: '1' },
	})
	closeSync(log)
	let ended = false
	child.once('exit', () => (ended = true))
	child.once('error', () => (ended = true))
	for (;;) {
		const output = readFileSync(LOG_FILE, 'utf8')
		if (output.includes(READY) || ended) {
			console.log(output)
			process.exit(ended ? 1 : 0)
		}
		await wait(200)
	}
}

async function main() {
	const { values } = parseArgs({
		options: {
			name: { type: 'string' },
			course: { type: 'string' },
			group: { type: 'string' },
			share: { type: 'boolean', default: false },
			background: { type: 'boolean', default: false },
			stop: { type: 'boolean', default: false },
			port: { type: 'string', default: String(process.env.PORT ?? DEFAULT_PORT) },
		},
	})
	if (values.group && !values.course) stop('Please also name the course: --course <id>')
	const port = Number(values.port)
	if (!Number.isInteger(port) || port < 1 || port > 65535) stop(`Not a port: ${values.port}`)
	process.chdir(ROOT)
	if (values.stop) return stopRunning()
	process.env.LOG_LEVEL ??= 'warn'
	const local = `http://localhost:${port}`
	const running = !(await portIsFree(port))

	if (!running && values.background) {
		return startInBackground(process.argv.slice(2).filter((arg) => arg !== '--background'))
	}

	if (!running) {
		// Guests see the name too. The group comes last: a long name is shortened at its start.
		process.env.BOARD_NAME_PATTERN ||= '{course} · {group}'
		await buildWhenChanged()
		process.env.BOARD_WEB_DIR = WEB_DIR
		process.env.SYNC_PORT = String(port)
		await import('../server/sync.js')
	}
	const { courses, initCourses, COURSE_INDEX_FILE } = await import('../server/board/courses.js')
	const auth = await import('../server/auth.js')
	for (let i = 0; !running && !(await answers(port)); i++) {
		if (i > 100) stop('The board did not start.')
		await wait(100)
	}

	// The trainer: the first one there is, else a new one. An invite link that ran out is replaced.
	let trainer = auth.listUsers().find((u) => u.role === 'trainer')
	if (!running) {
		trainer ??= auth.createUser(TRAINER_EMAIL, values.name?.trim() || 'Trainer', 'trainer').user
		if (trainer.inviteExpiresAt && Date.parse(trainer.inviteExpiresAt) < Date.now()) {
			trainer = auth.reissueInvite(trainer.email) ?? trainer
		}
	}
	const board =
		trainer && client(local, auth.createSessionToken(trainer.email, trainer.role, trainer.name))
	let known = await board?.list()
	if (!trainer || !board || !known) {
		stop(
			`Port ${port} is in use by another program.\n` +
				`Choose another port: npm start -- --port ${port + 1}`,
		)
	}
	if (running && values.share) {
		stop(
			'Boardwalk is already running. To share it outside this network, stop it first: npm start -- --stop\n' +
				'Then start it again with: npm start -- --share',
		)
	}

	const ids = courses().courses.map((c) => c.id)
	if (values.course && !ids.includes(values.course)) {
		stop(`There is no course "${values.course}". Courses here: ${ids.join(', ')}`)
	}

	// Where other people reach the board. The server puts it into the group links (BASE_URL).
	let shared: string | null = known.adresse || null
	if (!running) {
		const address = await networkAddress()
		shared = address ? `http://${address}:${port}` : null
		if (values.share) {
			console.log('Opening the tunnel …')
			try {
				const tunnel = await openTunnel(port)
				await addressIsKnown(tunnel.url)
				shared = tunnel.url
				process.once('exit', () => tunnel.process.kill())
				tunnel.process.once('exit', () =>
					console.error('\nThe tunnel closed. Links from outside no longer work. Start again.'),
				)
			} catch (error) {
				stop((error as Error).message)
			}
		}
		if (shared) process.env.BASE_URL = shared
	}

	const group = values.group?.trim() || 'Team'
	if (values.course) {
		if (!known.boards.some((b) => b.modul === values.course && b.gruppe === group)) {
			await board.create(values.course, group, trainer.name)
			known = (await board.list()) ?? known
		}
	}
	const changed = await board.updateSlides(known.boards)

	const outside = shared?.startsWith('https:') ?? false
	const reach = outside
		? 'Anyone with a group link can join, from anywhere, as long as Boardwalk is running.\nThe address is new at every start, so send the link again after a restart.\n' +
			'Sharing is made for a single workshop: the free tunnel can close at any time, and the board on this computer can\n' +
			'be reached from the internet until you stop it. For a longer course, use a server: docs/self-hosting.md'
		: shared
			? 'People in the same network (for example the same Wi-Fi) can join, as long as Boardwalk is running.\nFor people elsewhere, start with: npm start -- --share'
			: 'This computer is in no network, so only this computer reaches the board.'
	/** The trainer's link; with a board it opens that board, else the start with the list of boards. */
	const trainerLink = (board?: BoardInfo) =>
		`${local}/auth/invite?token=${trainer.inviteToken}` +
		(board ? `&next=${encodeURIComponent(`/?board=${board.id}`)}` : '')
	// With --course only the board of this group, so nobody picks the wrong link
	const shown = values.course
		? known.boards.filter((b) => b.modul === values.course && b.gruppe === group)
		: known.boards.slice(0, 20)
	const lines = ['', running ? 'Boardwalk is already running.' : 'Boardwalk is running.', '']
	for (const b of shown) {
		lines.push(
			b.name,
			'  For the trainer (keep it to yourself):',
			`  ${trainerLink(b)}`,
			'  For the group:',
			`  ${shared ?? local}/g/${b.link.token}`,
			'',
		)
	}
	if (known.boards.length === 0) {
		lines.push(
			'For the trainer (keep it to yourself):',
			`  ${trainerLink()}`,
			'',
			'There is no board for a group yet. Create one in the menu, or with:',
			`  npm start -- --course ${ids[0] ?? '<id>'} --group "Team"`,
			'',
		)
	} else if (shown.length < known.boards.length) {
		lines.push(`Boards of other groups: ☰ → "Course boards …"`, '')
	}
	lines.push(`Ideas and prompts: ${local}/guide/`)
	if (changed.length > 0) lines.push('', `New slides on: ${changed.join(', ')}`)
	lines.push('', reach)
	if (!running) {
		lines.push(
			process.env.BOARDWALK_BACKGROUND
				? 'It runs in the background. To stop: npm start -- --stop. Everything on the boards is saved.'
				: 'Keep this window open. To stop: Ctrl+C. Everything on the boards is saved.',
			READY,
		)
		writeFileSync(RUNNING_FILE, JSON.stringify({ pid: process.pid, port }))
		process.once('exit', () => rmSync(RUNNING_FILE, { force: true }))
	}
	console.log([...lines, ''].join('\n'))
	if (running) return

	// Every import writes the course index last: then the courses and slides are complete.
	const { logger } = await import('../server/logger.js')
	let work = Promise.resolve()
	watchFile(COURSE_INDEX_FILE, { interval: 1000 }, () => {
		work = work.then(async () => {
			const before = new Set(courses().courses.map((c) => c.id))
			for (const course of initCourses(logger).courses) {
				if (!before.has(course.id)) {
					console.log(
						`New course: ${course.name}. Link for a group: npm start -- --course ${course.id} --group "Team"`,
					)
				}
			}
			const names = await board.updateSlides((await board.list())?.boards ?? [])
			if (names.length > 0) console.log(`New slides on: ${names.join(', ')}`)
		})
	})
}

main().catch((error: unknown) =>
	stop(`Boardwalk could not start: ${(error as Error).stack ?? error}`),
)
