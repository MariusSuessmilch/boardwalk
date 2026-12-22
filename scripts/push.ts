/**
 * scripts/push.ts: uploads a built course to a running server and publishes it.
 *
 *   BOARDWALK_API_KEY=bw_... npm run push -- --course <id> --server <url> [--dir <built course folder>]
 *                                           [--name <display name>] [--activate] [--rollback]
 *
 * The key (scopes `read` and `content:write`) comes from the environment only, never from an argument, and is never
 * printed. `--dir` defaults to `public/board-content/<id>`; the staff trainer guide is taken from
 * `server/board-content/<id>/leitfaden.json` when it exists. The command creates the course when the server does not
 * have it as an uploaded course, uploads only the files whose hash differs, deletes draft files that are not in the
 * folder, publishes, and prints the version, the preview address and any frames that disappear. On a finding it prints
 * file, line, rule and what is wrong, and exits with 1 without publishing. `--rollback` makes the version before the
 * current one current. Only the HTTP API is used, so it works against any installation.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { courseIdOf, readBuiltCourse, retarget, sha256 } from './push-lib.js'

export interface PushOptions {
	course: string
	server: string
	dir?: string
	name?: string
	activate: boolean
	rollback: boolean
	key: string
	/** Where `public/board-content/<id>` and `server/board-content/<id>` are looked up (default: the working directory) */
	cwd?: string
}

interface Finding {
	rule: string
	file?: string
	line?: number
	detail: string
}
interface CourseInfo {
	id: string
	source: string
	current: string | null
	versions: { stand: string; at: string }[]
}

class PushError extends Error {}

/** A course id as the server accepts it: lower case letters, digits, single hyphens, at most 40 characters. */
export const COURSE_ID = /^(?=.{1,40}$)[a-z0-9]+(?:-[a-z0-9]+)*$/
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Plain http only to this machine: the key travels in a header, over http anyone on the way reads it. */
function checkServerAddress(server: string): void {
	let url: URL
	try {
		url = new URL(server)
	} catch {
		throw new PushError(`"${server}" is not a server address (use https://<host>).`)
	}
	if (url.protocol === 'https:') return
	if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return
	throw new PushError(
		`Refusing ${url.protocol}//${url.host}: the API key is sent with every request, so the server must be reached over https (plain http is accepted only for localhost, 127.0.0.1 and [::1]).`,
	)
}

export async function push(
	o: PushOptions,
	log: (line: string) => void = console.log,
): Promise<number> {
	const base = o.server.replace(/\/+$/, '')
	const call = async (method: string, path: string, body?: BodyInit | object, raw = false) => {
		const res = await fetch(`${base}/api/v1${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${o.key}`,
				...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}),
				...(raw ? { 'Content-Type': 'application/octet-stream' } : {}),
			},
			body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
		}).catch((error: Error & { cause?: { code?: string } }) => {
			throw new PushError(
				`${base} does not answer (${error.cause?.code ?? error.message}). Check the address and whether the board is running.`,
			)
		})
		const text = await res.text()
		let json: Record<string, unknown> = {}
		try {
			json = JSON.parse(text) as Record<string, unknown>
		} catch {
			/* not JSON */
		}
		return { status: res.status, json }
	}
	const fail = (what: string, r: { status: number; json: Record<string, unknown> }) => {
		if (r.status === 401) {
			return new PushError(
				`${what}: the server does not accept the key in BOARDWALK_API_KEY. It is wrong, expired or revoked. Create a new one on the board: menu, Settings, access keys.`,
			)
		}
		const f = r.json as unknown as Finding
		return new PushError(`${what}: HTTP ${r.status} ${f.rule ?? ''} ${f.detail ?? ''}`.trim())
	}
	const printFinding = (f: Finding) =>
		log(`  ${f.file ?? '?'}${f.line ? `:${f.line}` : ''}  ${f.rule}: ${f.detail}`)

	try {
		checkServerAddress(o.server)
		if (!COURSE_ID.test(o.course)) {
			throw new PushError(
				`"${o.course}" is not a valid course id (lower case letters, digits and single hyphens, at most 40).`,
			)
		}
		const list = await call('GET', '/courses')
		if (list.status !== 200) throw fail('Cannot list the courses of the server', list)
		if ((list.json as { uploads?: boolean }).uploads === false) {
			throw new PushError('This server does not accept uploaded courses (BOARD_UPLOADS=off).')
		}
		const courses = (list.json as { courses: CourseInfo[] }).courses
		const known = courses.find((c) => c.id === o.course && c.source !== 'builtin')

		if (o.rollback) {
			if (!known) throw new PushError(`The server has no uploaded course "${o.course}".`)
			const at = known.versions.findIndex((v) => v.stand === known.current)
			if (at < 1) throw new PushError('There is no version before the current one to go back to.')
			const previous = known.versions[at - 1].stand
			const res = await call('PUT', `/courses/${o.course}/current`, { stand: previous })
			if (res.status !== 200) throw fail('Rollback failed', res)
			log(`Rolled back: ${o.course} now uses ${previous} (was ${known.current}).`)
			return 0
		}

		const cwd = o.cwd ?? process.cwd()
		const dir = resolve(cwd, o.dir ?? join('public', 'board-content', o.course))
		if (!existsSync(join(dir, 'manifest.json'))) {
			throw new PushError(
				`${dir} has no manifest.json: build the course first (the import writes it).`,
			)
		}
		const from = courseIdOf(readBuiltCourse(dir))
		if (!from || !COURSE_ID.test(from)) {
			throw new PushError(
				'manifest.json has no valid course id ("modul" must be a plain course id).',
			)
		}
		// the import writes the staff guide of course X to server/board-content/X/, X being the id the course was built as
		const guides = [o.course, from].map((id) =>
			join(cwd, 'server', 'board-content', id, 'leitfaden.json'),
		)
		const built = readBuiltCourse(dir, guides)
		const files = retarget(built, from, o.course)
		if (from !== o.course)
			log(`The folder holds the course "${from}"; uploading it as "${o.course}".`)

		if (!known) {
			const res = await call('POST', '/courses', { id: o.course, name: o.name ?? o.course })
			if (res.status !== 201) throw fail('Cannot create the course', res)
			log(`Created the course "${o.course}" on the server.`)
		}

		const draft = await call('GET', `/courses/${o.course}/draft`)
		if (draft.status !== 200) throw fail('Cannot read the draft', draft)
		const remote = (draft.json as { files: Record<string, { received: string }> }).files
		const local = new Set(files.map((f) => f.path))
		let sent = 0
		for (const f of files) {
			if (remote[f.path]?.received === sha256(f.bytes)) continue
			const res = await call(
				'PUT',
				`/courses/${o.course}/draft/files/${f.path.split('/').map(encodeURIComponent).join('/')}`,
				f.bytes as unknown as BodyInit,
				true,
			)
			if (res.status !== 200) {
				if (res.status === 422) {
					const findings = (res.json as { findings?: Finding[] }).findings ?? [
						res.json as unknown as Finding,
					]
					log(`The server refused ${f.path}; nothing was published:`)
					findings.forEach(printFinding)
					return 1
				}
				throw fail(`Upload of ${f.path} failed`, res)
			}
			sent++
		}
		let removed = 0
		for (const path of Object.keys(remote)) {
			if (local.has(path)) continue
			const res = await call(
				'DELETE',
				`/courses/${o.course}/draft/files/${path.split('/').map(encodeURIComponent).join('/')}`,
			)
			if (res.status !== 200) throw fail(`Delete of ${path} failed`, res)
			removed++
		}
		log(`Draft: ${sent} file(s) uploaded, ${files.length - sent} unchanged, ${removed} deleted.`)

		const revision = (
			(await call('GET', `/courses/${o.course}/draft`)).json as { revision: number }
		).revision
		const pub = await call('POST', `/courses/${o.course}/publish`, {
			draftRevision: revision,
			activate: o.activate,
		})
		if (pub.status === 422) {
			log('The course was not published. Findings:')
			;(
				(pub.json as { findings?: Finding[] }).findings ?? [pub.json as unknown as Finding]
			).forEach(printFinding)
			return 1
		}
		if (pub.status !== 200) throw fail('Publish failed', pub)
		const r = pub.json as {
			stand: string
			previewUrl: string
			current: boolean
			removedFrames: { id: string; title: string }[]
		}
		log(`Version: ${r.stand}`)
		log(`Preview: ${base}${r.previewUrl}`)
		log(
			r.current
				? 'This version is now current.'
				: 'Not current yet: run again with --activate, or set it in the settings of the board.',
		)
		if (r.removedFrames.length > 0) {
			log(
				'WARNING: these slides are no longer in the course. Notes, hidden-slide marks, quiz runs and text edits attached to them become orphaned:',
			)
			for (const f of r.removedFrames) log(`  ${f.id}  ${f.title}`)
		}
		return 0
	} catch (err) {
		if (err instanceof PushError) {
			log(err.message)
			return 1
		}
		log(`Push failed: ${err instanceof Error ? err.message : String(err)}`)
		return 1
	}
}

function parse(argv: string[]): Omit<PushOptions, 'key'> | string {
	const o: Omit<PushOptions, 'key'> = { course: '', server: '', activate: false, rollback: false }
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		const value = () => argv[++i]
		if (a === '--course') o.course = value() ?? ''
		else if (a === '--server') o.server = value() ?? ''
		else if (a === '--dir') o.dir = value()
		else if (a === '--name') o.name = value()
		else if (a === '--activate') o.activate = true
		else if (a === '--rollback') o.rollback = true
		else return `Unknown argument ${a}`
	}
	if (!o.course || !o.server)
		return 'Usage: BOARDWALK_API_KEY=... npm run push -- --course <id> --server <url> [--dir <folder>] [--name <name>] [--activate] [--rollback]'
	return o
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const key = process.env.BOARDWALK_API_KEY
	const parsed = parse(process.argv.slice(2))
	if (typeof parsed === 'string') {
		console.error(parsed)
		process.exit(2)
	}
	if (!key) {
		console.error('Set BOARDWALK_API_KEY (an API key with the scopes read and content:write).')
		process.exit(2)
	}
	process.exit(await push({ ...parsed, key }))
}
