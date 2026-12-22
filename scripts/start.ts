/**
 * npm start: the whole board with accounts, in one process on one port, for a person who is not a programmer.
 *
 *   npm start                                            trainer link and the group links of all course boards
 *   npm start -- --name "Anna"                           name of the trainer (first start only)
 *   npm start -- --course <id> --group "<name>"          also creates the board of this group, if there is none yet
 *   npm start -- --share                                 also reachable from outside this network, through a tunnel
 *   npm start -- --port <port>                           another port than 8400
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
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	statSync,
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

interface BoardInfo {
	name: string
	modul: string
	gruppe: string
	link: { token: string }
}

async function main() {
	const { values } = parseArgs({
		options: {
			name: { type: 'string' },
			course: { type: 'string' },
			group: { type: 'string' },
			share: { type: 'boolean', default: false },
			port: { type: 'string', default: String(process.env.PORT ?? DEFAULT_PORT) },
		},
	})
	if (values.group && !values.course) stop('Please also name the course: --course <id>')
	const port = Number(values.port)
	if (!Number.isInteger(port) || port < 1 || port > 65535) stop(`Not a port: ${values.port}`)
	if (!(await portIsFree(port))) {
		stop(
			`Port ${port} is in use. If Boardwalk is already running in another window, stop it there first (Ctrl+C).\n` +
				`Otherwise choose another port: npm start -- --port ${port + 1}`,
		)
	}

	await buildWhenChanged()

	process.chdir(ROOT)
	process.env.BOARD_WEB_DIR = WEB_DIR
	process.env.SYNC_PORT = String(port)
	process.env.LOG_LEVEL ??= 'warn'

	const { courses } = await import('../server/board/courses.js')
	await import('../server/sync.js')
	const auth = await import('../server/auth.js')
	const local = `http://localhost:${port}`
	for (let i = 0; !(await fetch(`${local}/healthz`).catch(() => null))?.ok; i++) {
		if (i > 100) stop('The board did not start.')
		await new Promise((r) => setTimeout(r, 100))
	}

	const known = courses().courses.map((c) => c.id)
	if (values.course && !known.includes(values.course)) {
		stop(`There is no course "${values.course}". Courses here: ${known.join(', ')}`)
	}

	// The trainer: the first one there is, else a new one. An invite link that ran out is replaced.
	let trainer = auth.listUsers().find((u) => u.role === 'trainer')
	trainer ??= auth.createUser(TRAINER_EMAIL, values.name?.trim() || 'Trainer', 'trainer').user
	if (trainer.inviteExpiresAt && Date.parse(trainer.inviteExpiresAt) < Date.now()) {
		trainer = auth.reissueInvite(trainer.email) ?? trainer
	}

	// Where other people reach the board. The server puts it into the group links (BASE_URL).
	const address = await networkAddress()
	let shared = address ? `http://${address}:${port}` : null
	if (values.share) {
		console.log('Opening the tunnel …')
		try {
			const tunnel = await openTunnel(port)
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

	const headers = {
		'Content-Type': 'application/json',
		Authorization: `Bearer ${auth.createSessionToken(trainer.email, trainer.role, trainer.name)}`,
	}
	const listBoards = async () => {
		const res = await fetch(`${local}/board/kurs-boards`, { headers })
		return ((await res.json()) as { boards: BoardInfo[] }).boards
	}
	let boards = await listBoards()
	if (values.course) {
		const group = values.group?.trim() || '1'
		if (!boards.some((b) => b.modul === values.course && b.gruppe === group)) {
			const now = new Date()
			const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
				.map((n) => String(n).padStart(2, '0'))
				.join('-')
			const res = await fetch(`${local}/board/kurs-boards`, {
				method: 'POST',
				headers,
				body: JSON.stringify({
					modul: values.course,
					datum: today,
					trainer: trainer.name,
					gruppe: group,
				}),
			})
			if (!res.ok) stop(`The board could not be created: ${await res.text()}`)
			boards = await listBoards()
		}
	}

	const reach = values.share
		? 'Anyone with a group link can join, from anywhere, as long as this window stays open.\nThe address is new at every start, so send the link again after a restart.'
		: shared
			? 'People in the same network (for example the same Wi-Fi) can join, as long as this window stays open.\nFor people elsewhere, start with: npm start -- --share'
			: 'This computer is in no network, so only this computer reaches the board.'
	const lines = [
		'',
		'Boardwalk is running.',
		'',
		`Your link as the trainer (keep it to yourself):`,
		`  ${local}/auth/invite?token=${trainer.inviteToken}`,
		'',
	]
	if (boards.length > 0) {
		lines.push('Links for your groups:')
		for (const board of boards.slice(0, 20)) {
			lines.push(`  ${board.name}`, `  ${shared ?? local}/g/${board.link.token}`)
		}
	} else {
		lines.push('There is no board for a group yet. Create one in the menu, or start with:')
		lines.push(`  npm start -- --course ${known[0] ?? '<id>'} --group "Team"`)
	}
	lines.push('', reach, 'To stop: Ctrl+C. Everything on the boards is saved.', '')
	console.log(lines.join('\n'))
}

main().catch((error: unknown) =>
	stop(`Boardwalk could not start: ${(error as Error).stack ?? error}`),
)
