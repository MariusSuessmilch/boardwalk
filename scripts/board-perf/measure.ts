/**
 * Perf-Messung des eigenen Boards (Route /neu, Spec-Erfolgskriterien 3–4).
 *
 *   npx tsx scripts/board-perf/measure.ts [--port 5373] [--headed] [--zyklen 3] [--frames N] [--screenshots] [--notes N] [--modul <course id>]
 *
 * Startet bei Bedarf den Vite-Dev-Server (Port 5373, --strictPort; nicht 5173) und öffnet /neu?dev=1 in Chromium
 * (1440 × 900, Retina wie ein MacBook Air). Misst:
 *   a) Speicher: Summe RSS der Renderer-Prozesse (macOS ps) und Performance.getMetrics (JSHeapUsedSize, Nodes),
 *      jeweils nach erzwungener Garbage Collection – in der Übersicht, nach dem Durchklicken aller Frames und nach
 *      jedem Hin-und-zurück-Zyklus (Leck-Check).
 *   b) fps per rAF-Zähler während skriptiertem Pan und Zoom, in Übersicht und Nahansicht.
 *   c) Zeit bis scharf: vom Eintritt des Ziel-Frames ins Bild (bzw. vom Sprung) bis das HTML im Shadow Root
 *      gerendert ist und document.fonts.ready erfüllt ist.
 * Ausgabe: Tabelle auf stdout, JSON nach reports/board-perf/<ISO>.json (Screenshots daneben).
 *
 * --notes N: legt vor den Messungen N Notes mit kurzem Text an, gleichmäßig verteilt auf die ersten 20 Frames
 * (über den Dev-Handgriff; lokal ohne Sync, mit --cookie im Raum des Nutzers), z. B. --notes 300 für das
 * Etappe-3-Szenario.
 * --modul: Modul im Dev-Modus (Standard demo, das mitgelieferte Beispiel; mit --cookie das Modul des Nutzers).
 * --nur-fps: nur Speicher der Startansicht und die fps-Zeilen (Übersichten, Nahansicht), ohne Navigation und
 * Zyklen, z. B. für --notes 3000 ohne Sync.
 *
 * Angemeldet mit Sync (z. B. Produktions-Build): --cookie SESSION-TOKEN [--url http://localhost:5493] öffnet /neu
 * ohne ?dev=1 und misst erst, wenn die Verbindung steht. Für einen Produktions-Build mit Handgriff siehe
 * vite-prod-messung.config.ts; mit --url startet measure.ts keinen eigenen Server.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type CDPSession, type Page } from 'playwright'
import { MIN_ZOOM } from '../../src/board/core/camera'
import { LOD_HTML_UP } from '../../src/board/react/constants'

interface Args {
	port: number
	headed: boolean
	zyklen: number
	frames: number | undefined
	screenshots: boolean
	url?: string
	cookie?: string
	notes: number
	/** Nur Speicher der Startansicht und fps (Übersichten, Nahansicht); ohne Navigation und Zyklen */
	nurFps: boolean
	/** Modul im Dev-Modus (?modul=); mit --cookie gilt das Modul des Nutzers */
	modul: string
}

function parseArgs(argv: string[]): Args {
	const args: Args = {
		port: 5373,
		headed: false,
		zyklen: 3,
		frames: undefined,
		screenshots: false,
		notes: 0,
		nurFps: false,
		modul: 'demo',
	}
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--headed') args.headed = true
		else if (a === '--zyklen') args.zyklen = Number(argv[++i])
		else if (a === '--frames') args.frames = Number(argv[++i])
		else if (a === '--screenshots') args.screenshots = true
		else if (a === '--url') args.url = argv[++i]
		else if (a === '--cookie') args.cookie = argv[++i]
		else if (a === '--notes') args.notes = Number(argv[++i])
		else if (a === '--nur-fps') args.nurFps = true
		else if (a === '--modul') args.modul = argv[++i]
		else throw new Error(`Unbekanntes Argument ${a}`)
	}
	return args
}

const ROOT = resolve(import.meta.dirname, '../..')
const OUT_DIR = join(ROOT, 'reports/board-perf')
const VIEWPORT = { width: 1440, height: 900 }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function reachable(url: string): Promise<boolean> {
	try {
		const res = await fetch(url)
		return res.ok
	} catch {
		return false
	}
}

/** Dev-Server auf `port` sicherstellen; gibt den gestarteten Prozess zurück (oder null, wenn er schon lief). */
async function ensureServer(port: number): Promise<ChildProcess | null> {
	const url = `http://localhost:${port}/neu`
	if (await reachable(url)) return null
	const vite = spawn(
		join(ROOT, 'node_modules/.bin/vite'),
		['--port', String(port), '--strictPort', '--bypass-lock'],
		{
			cwd: ROOT,
			stdio: ['ignore', 'pipe', 'pipe'],
		},
	)
	let log = ''
	vite.stdout?.on('data', (d) => (log += d))
	vite.stderr?.on('data', (d) => (log += d))
	for (let i = 0; i < 100; i++) {
		if (await reachable(url)) return vite
		if (vite.exitCode !== null) throw new Error(`Vite beendet:\n${log}`)
		await sleep(200)
	}
	vite.kill()
	throw new Error(`Vite auf Port ${port} nicht erreichbar:\n${log}`)
}

interface Proc {
	pid: number
	ppid: number
	rssKb: number
	command: string
}

/** RSS (MB) der Renderer- und GPU-Prozesse unterhalb des Browser-Prozesses. */
function processMemory(browserPid: number): {
	rendererMb: number
	rendererMaxMb: number
	rendererMaxPid: number
	gpuMb: number
	renderer: number
} {
	const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' })
	const procs: Proc[] = out
		.split('\n')
		.map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
		.filter((m): m is RegExpExecArray => m !== null)
		.map((m) => ({ pid: +m[1], ppid: +m[2], rssKb: +m[3], command: m[4] }))
	const tree = new Set([browserPid])
	let grew = true
	while (grew) {
		grew = false
		for (const p of procs) {
			if (!tree.has(p.pid) && tree.has(p.ppid)) {
				tree.add(p.pid)
				grew = true
			}
		}
	}
	const mine = procs.filter((p) => tree.has(p.pid))
	const sum = (list: Proc[]) => Math.round(list.reduce((s, p) => s + p.rssKb, 0) / 1024)
	const renderers = mine.filter((p) => p.command.includes('--type=renderer'))
	return {
		rendererMb: sum(renderers),
		rendererMaxMb: Math.round(Math.max(0, ...renderers.map((p) => p.rssKb)) / 1024),
		rendererMaxPid: renderers.reduce((a, b) => (b.rssKb > a.rssKb ? b : a), renderers[0])?.pid ?? 0,
		gpuMb: sum(mine.filter((p) => p.command.includes('--type=gpu-process'))),
		renderer: renderers.length,
	}
}

/**
 * Physical footprint des Prozesses (macOS `vmmap`, wie die Spalte „Speicher“ der Aktivitätsanzeige): nur privater,
 * beschriebener und komprimierter Speicher, ohne residente Code-Seiten des Frameworks, die den RSS stark streuen
 * lassen. Dazu je Regionstyp beschriebener plus ausgelagerter Speicher (MB, ab 1 MB), z. B. „Memory Tag 253“
 * (PartitionAlloc samt malloc), „Memory Tag 252“ (Oilpan), „Memory Tag 255“ (V8).
 */
function footprint(pid: number): { mb: number; regionen: Record<string, number> } {
	let out = ''
	try {
		out = execFileSync('vmmap', ['--summary', String(pid)], {
			encoding: 'utf8',
			maxBuffer: 64 << 20,
			stdio: ['ignore', 'pipe', 'ignore'],
		})
	} catch {
		return { mb: 0, regionen: {} }
	}
	const mb = (v: string) => {
		const m = /^([\d.]+)([KMG]?)$/.exec(v)
		return m ? +m[1] * ({ K: 1 / 1024, M: 1, G: 1024, '': 1 / 1048576 }[m[2]] ?? 0) : 0
	}
	const round = (v: number) => Math.round(v * 10) / 10
	const total = /Physical footprint:\s+(\S+)/.exec(out)
	const regionen: Record<string, number> = {}
	let table = false
	for (const line of out.split('\n')) {
		if (line.startsWith('REGION TYPE')) table = true
		else if (table && line.startsWith('TOTAL')) break
		else if (table && !line.startsWith('===')) {
			// Spalten: virtuell, resident, beschrieben, ausgelagert, …
			const m = /^(.+?)\s{2,}(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(line)
			const dirty = m ? mb(m[4]) + mb(m[5]) : 0
			if (m && dirty >= 1) regionen[m[1].trim()] = round(dirty)
		}
	}
	return { mb: total ? round(mb(total[1])) : 0, regionen }
}

interface Memory {
	label: string
	/** RSS des größten Renderers (= Tab) */
	tabRssMb: number
	/** Physical footprint des Tabs (vmmap); streut deutlich weniger als der RSS */
	tabFootprintMb: number
	/** Beschriebener Speicher des Tabs je Regionstyp (vmmap) */
	tabRegionenMb: Record<string, number>
	/** Summe aller Renderer */
	rendererRssMb: number
	gpuRssMb: number
	rendererProcesses: number
	jsHeapMb: number
	nodes: number
	/** Eingehängte Frames (sichtbare plus Keep-alive) */
	frames: number
	/** Davon sichtbar (nicht `display: none`) */
	visibleFrames: number
	htmlFrames: number
}

async function memory(
	label: string,
	page: Page,
	cdp: CDPSession,
	browserPid: number,
): Promise<Memory> {
	await cdp.send('HeapProfiler.collectGarbage')
	await sleep(800)
	const { metrics } = await cdp.send('Performance.getMetrics')
	const metric = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0
	const proc = processMemory(browserPid)
	const tab = footprint(proc.rendererMaxPid)
	const dom = await page.evaluate(() => ({
		frames: document.querySelectorAll('.board-frame').length,
		visibleFrames: [...document.querySelectorAll<HTMLElement>('.board-frame')].filter(
			(f) => f.style.display !== 'none',
		).length,
		htmlFrames: document.querySelectorAll('.board-frame[data-lod="html"]').length,
	}))
	return {
		label,
		tabRssMb: proc.rendererMaxMb,
		tabFootprintMb: tab.mb,
		tabRegionenMb: tab.regionen,
		rendererRssMb: proc.rendererMb,
		gpuRssMb: proc.gpuMb,
		rendererProcesses: proc.renderer,
		jsHeapMb: Math.round((metric('JSHeapUsedSize') / 1024 / 1024) * 10) / 10,
		nodes: metric('Nodes'),
		...dom,
	}
}

interface Fps {
	label: string
	fps: number
	p95FrameMs: number
	longFrames: number
	frames: number
}

/** Skriptiertes Pan oder Zoom pro Bild für `ms` Millisekunden; zählt rAF-Bilder. */
async function fps(label: string, page: Page, kind: 'pan' | 'zoom', ms = 3000): Promise<Fps> {
	const r = await page.evaluate(
		async ({ kind, ms, minZoom }) => {
			type Cam = { x: number; y: number; z: number }
			const board = (
				window as unknown as {
					__board: {
						controller: { camera: Cam; viewport: { w: number; h: number }; set(c: Cam): void }
					}
				}
			).__board
			const c = board.controller
			const start = { ...c.camera }
			const { w, h } = c.viewport
			const times: number[] = []
			await new Promise<void>((done) => {
				const t0 = performance.now()
				const step = (now: number) => {
					times.push(now)
					const t = (now - t0) / ms
					if (t >= 1) return done()
					const phase = Math.sin(t * Math.PI * 2)
					if (kind === 'pan') {
						// hin und zurück, bis zu 1,5 Bildbreiten
						const dx = (phase * 1.5 * w) / start.z
						const dy = (Math.sin(t * Math.PI * 4) * 0.3 * h) / start.z
						c.set({ x: start.x + dx, y: start.y + dy, z: start.z })
					} else {
						// um die Bildmitte, Faktor bis e^±0,9 (nicht unter die Zoom-Grenze der App)
						const z = Math.min(8, Math.max(minZoom, start.z * Math.exp(0.9 * phase)))
						const px = start.x + w / 2 / start.z
						const py = start.y + h / 2 / start.z
						c.set({ x: px - w / 2 / z, y: py - h / 2 / z, z })
					}
					requestAnimationFrame(step)
				}
				requestAnimationFrame(step)
			})
			c.set(start)
			return times
		},
		{ kind, ms, minZoom: MIN_ZOOM },
	)
	const deltas = r.slice(1).map((t, i) => t - r[i])
	const sorted = [...deltas].sort((a, b) => a - b)
	const total = r[r.length - 1] - r[0]
	return {
		label,
		fps: Math.round((deltas.length / total) * 1000 * 10) / 10,
		p95FrameMs: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 10) / 10,
		longFrames: deltas.filter((d) => d > 25).length,
		frames: deltas.length,
	}
}

interface Sharp {
	index: number
	id: string
	/** Navigation → scharf */
	totalMs: number
	/** Eintritt ins Bild in Detailgröße (im Bild und ≥ LOD_HTML_UP breit) → scharf */
	enterMs: number
	/** Ende der Kamerafahrt → scharf (0, wenn schon vorher scharf) */
	afterArriveMs: number
}

/** Navigiert zu Frame `index` und misst, wann er scharf ist. */
async function navigate(page: Page, index: number, animate: boolean): Promise<Sharp> {
	return page.evaluate(
		async ({ index, animate, lodWidth }) => {
			const board = (
				window as unknown as {
					__board: {
						frameIds: string[]
						goTo(i: number, animate?: boolean): Promise<void>
					}
				}
			).__board
			const id = board.frameIds[index]
			const selector = `[data-frame-id="${CSS.escape(id)}"]`
			const t0 = performance.now()
			let tArrive = -1
			let tEnter = -1
			const arrived = board.goTo(index, animate).then(() => (tArrive = performance.now()))
			const inView = () => {
				const el = document.querySelector<HTMLElement>(selector)
				if (!el) return false
				const r = el.getBoundingClientRect()
				const visible = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight
				return visible && r.width >= lodWidth
			}
			await new Promise<void>((done) => {
				const poll = () => {
					if (tEnter < 0 && inView()) tEnter = performance.now()
					if (document.querySelector(`${selector}[data-ready="1"]`)) return done()
					requestAnimationFrame(poll)
				}
				poll()
			})
			await document.fonts.ready
			const tSharp = performance.now()
			await arrived
			return {
				index,
				id,
				totalMs: Math.round(tSharp - t0),
				enterMs: Math.round(tSharp - (tEnter < 0 ? t0 : tEnter)),
				afterArriveMs: Math.max(0, Math.round(tSharp - tArrive)),
			}
		},
		{ index, animate, lodWidth: LOD_HTML_UP },
	)
}

type BoxLike = { x: number; y: number; w: number; h: number }

async function showAll(page: Page): Promise<void> {
	await page.evaluate(() =>
		(window as unknown as { __board: { showAll(a?: boolean): Promise<void> } }).__board.showAll(
			false,
		),
	)
	await settle(page)
}

/**
 * Kamera direkt setzen, ohne Zoom-Grenze (MIN_ZOOM 0,1 erlaubt keine Gesamtübersicht des Boards in
 * Miro-Koordinaten). Nur für die Messung „was wäre, wenn“.
 */
async function fitUnclamped(page: Page, box: BoxLike): Promise<number> {
	const z = await page.evaluate((box) => {
		type Cam = { x: number; y: number; z: number }
		const c = (
			window as unknown as {
				__board: { controller: { viewport: { w: number; h: number }; set(c: Cam): void } }
			}
		).__board.controller
		const pad = 72
		const { w, h } = c.viewport
		const z = Math.min((w - 2 * pad) / box.w, (h - 2 * pad) / box.h)
		c.set({ x: box.x + box.w / 2 - w / 2 / z, y: box.y + box.h / 2 - h / 2 / z, z })
		return z
	}, box)
	await settle(page)
	return z
}

/** Kamera auf die Mitte von `box` mit festem Zoom `z` (ohne Zoom-Grenze). */
async function lookAt(page: Page, box: BoxLike, z: number): Promise<void> {
	await page.evaluate(
		({ box, z }) => {
			type Cam = { x: number; y: number; z: number }
			const c = (
				window as unknown as {
					__board: { controller: { viewport: { w: number; h: number }; set(c: Cam): void } }
				}
			).__board.controller
			const { w, h } = c.viewport
			c.set({ x: box.x + box.w / 2 - w / 2 / z, y: box.y + box.h / 2 - h / 2 / z, z })
		},
		{ box, z },
	)
	await settle(page)
}

/** Aktueller Zoom der App-Kamera. */
async function currentZoom(page: Page): Promise<number> {
	return page.evaluate(
		() =>
			(window as unknown as { __board: { controller: { camera: { z: number } } } }).__board
				.controller.camera.z,
	)
}

/**
 * Culling/LOD abwarten und alle Bilder im Bild laden lassen. Mit `loading="lazy"` laden Bilder absichtlich nicht,
 * solange sie nicht gerendert sind (`display: none`, etwa das große Vorschaubild eines versteckten Keep-alive-Frames
 * oder eines Frames auf `thumb-s`) oder außerhalb des Viewports liegen (Frames im Cull-Rand; Chromium fordert sie
 * erst beim Eintritt an); sie bleiben `complete === false`, auf sie wird nicht gewartet.
 */
async function settle(page: Page): Promise<void> {
	await page.waitForTimeout(400)
	await page.waitForFunction(() =>
		[...document.images].every((i) => {
			if (i.complete) return true
			const r = i.getBoundingClientRect()
			const rendered = r.width > 0 && r.height > 0
			const inView = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight
			return !rendered || (i.loading === 'lazy' && !inView)
		}),
	)
}

/** Reihenfolge mit großen Sprüngen (Schrittweite teilerfremd zu n), damit das Ziel nie schon geladen ist. */
function farOrder(n: number): number[] {
	let step = Math.max(1, Math.floor(n / 4) + 1)
	const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
	while (gcd(step, n) !== 1) step++
	return Array.from({ length: n }, (_, i) => (i * step) % n)
}

function stats(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b)
	const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
	return {
		n: sorted.length,
		median: at(0.5),
		p95: at(0.95),
		max: sorted[sorted.length - 1],
		over300: values.filter((v) => v >= 300).length,
	}
}

/** Legt `n` Notes mit kurzem Text an, im Raster auf die ersten `frames` Frames verteilt (Etappe-3-Szenario). */
async function seedNotes(page: Page, n: number, frames: number): Promise<number> {
	return page.evaluate(
		({ n, frames }) => {
			type Shape = { id: string; x: number; y: number; w: number; h: number }
			const board = (
				window as unknown as {
					__board: {
						frameIds: string[]
						editor: {
							frames: Shape[]
							createNote(center: { x: number; y: number }): string | null
							store: { update(id: string, patch: unknown): void }
							selectNone(): void
							history: { clear(): void }
						}
					}
				}
			).__board
			const editor = board.editor
			const perFrame = Math.ceil(n / frames)
			const cols = Math.ceil(Math.sqrt(perFrame))
			let created = 0
			for (let f = 0; f < frames && created < n; f++) {
				const frame = editor.frames.find((fr) => fr.id === board.frameIds[f])!
				for (let k = 0; k < perFrame && created < n; k++) {
					const cx = frame.x + ((k % cols) + 0.5) * (frame.w / cols)
					const cy = frame.y + (Math.floor(k / cols) + 0.5) * (frame.h / cols)
					const id = editor.createNote({ x: cx, y: cy })
					if (!id) continue
					const text = `Note ${created + 1}: Idee aus der Übung`
					editor.store.update(id, {
						props: {
							richText: {
								type: 'doc',
								content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
							},
						},
					})
					created++
				}
			}
			editor.selectNone()
			editor.history.clear()
			return created
		},
		{ n, frames },
	)
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const base = args.url ?? `http://localhost:${args.port}`
	const token = args.cookie
	let user: { courseId: string; role: string; modul?: string } | undefined
	if (token) {
		const status = (await (
			await fetch(new URL('/auth/status', base), {
				headers: { cookie: `session=${encodeURIComponent(token)}` },
			})
		).json()) as {
			authenticated: boolean
			user?: { courseId: string; role: string; modul?: string }
		}
		if (!status.authenticated) throw new Error(`Nicht angemeldet bei ${base} (Token prüfen)`)
		user = status.user
		console.log(`Nutzer: Rolle ${user?.role}, Kurs ${user?.courseId}`)
	}
	const server = args.url ? null : await ensureServer(args.port)
	// Über launchServer, damit die PID des Browser-Prozesses (Wurzel für ps) bekannt ist.
	const browserServer = await chromium.launchServer({ headless: !args.headed, channel: 'chromium' })
	const browserPid = browserServer.process().pid
	if (!browserPid) throw new Error('Browser-Prozess unbekannt')
	const browser = await chromium.connect(browserServer.wsEndpoint())
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	try {
		const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 })
		// tsx (esbuild keepNames) umhüllt benannte Funktionen mit __name(); im Browser gibt es das nicht.
		await context.addInitScript('globalThis.__name = (f) => f')
		if (token) {
			await context.addCookies([{ name: 'session', value: encodeURIComponent(token), url: base }])
		}
		const page = await context.newPage()
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
		page.on('response', (r) => r.status() >= 400 && errors.push(`HTTP ${r.status()} ${r.url()}`))
		const cdp = await context.newCDPSession(page)
		await cdp.send('Performance.enable')

		const url = new URL(token ? '/neu' : `/neu?dev=1&modul=${args.modul}`, base).href
		const tLoad = Date.now()
		await page.goto(url)
		await page.waitForFunction(
			() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready,
		)
		if (token) await page.waitForSelector('.board-status[data-status="synced"]')
		await page.waitForLoadState('networkidle')
		await page.waitForFunction(() => [...document.images].every((i) => i.complete))
		const kaltstartMs = Date.now() - tLoad
		console.log(`Kaltstart: ${kaltstartMs} ms`)
		const frameCount = await page.evaluate(
			() => (window as unknown as { __board: { frameIds: string[] } }).__board.frameIds.length,
		)
		const count = Math.min(frameCount, args.frames ?? frameCount)
		if (args.notes > 0) {
			const created = await seedNotes(page, args.notes, Math.min(20, frameCount))
			console.log(`Notes angelegt: ${created} auf ${Math.min(20, frameCount)} Frames`)
		}
		const mem: Memory[] = []
		const fpsRows: Fps[] = []
		const shot = async (name: string) => {
			if (!args.screenshots) return
			const path = join(OUT_DIR, `${iso}-${name}.png`)
			await page.screenshot({ path })
			console.log(`Screenshot: ${path}`)
		}

		console.log(
			`Board: ${frameCount} Frames, gemessen: ${count}, Modus ${args.headed ? 'headed' : 'headless'}`,
		)
		const modul = token ? (user?.modul ?? 'demo') : args.modul
		const manifest = (await page.evaluate(
			async (m) => (await fetch(`/board-content/${m}/manifest.json`)).json(),
			modul,
		)) as { frames: (BoxLike & { gruppe: string })[] }
		const union = (boxes: BoxLike[]): BoxLike => {
			const x = Math.min(...boxes.map((b) => b.x))
			const y = Math.min(...boxes.map((b) => b.y))
			const r = Math.max(...boxes.map((b) => b.x + b.w))
			const u = Math.max(...boxes.map((b) => b.y + b.h))
			return { x, y, w: r - x, h: u - y }
		}

		// Startansicht der App („Alles zeigen“, durch MIN_ZOOM begrenzt).
		const zStart = await currentZoom(page)
		mem.push(await memory(`Übersicht (Start, z ${zStart.toFixed(4)})`, page, cdp, browserPid))
		await shot('uebersicht')
		fpsRows.push(await fps('Übersicht · Pan', page, 'pan'))
		fpsRows.push(await fps('Übersicht · Zoom', page, 'zoom'))

		// Tag-1-Zeile (dort liegen die Notes aus --notes) bei z 0,15: Notes über der Detailschwelle, also volle
		// DOM-Notes (267 Einheiten → 40 px), die Frames auf dem kleinen Vorschaubild.
		const NOTES_FULL_Z = 0.15
		await lookAt(page, union(manifest.frames.filter((f) => f.gruppe === 'tag01')), NOTES_FULL_Z)
		fpsRows.push(await fps(`Tageszeile Notes voll (z ${NOTES_FULL_Z}) · Pan`, page, 'pan'))
		fpsRows.push(await fps(`Tageszeile Notes voll (z ${NOTES_FULL_Z}) · Zoom`, page, 'zoom'))

		// Was wäre, wenn MIN_ZOOM tiefer läge: wirklich alles im Bild (alle Vorschaubilder).
		const zAll = await fitUnclamped(page, union(manifest.frames))
		mem.push(
			await memory(`Gesamtübersicht (z ${zAll.toFixed(4)}, ungeklemmt)`, page, cdp, browserPid),
		)
		await shot('gesamt-ungeklemmt')
		fpsRows.push(await fps('Gesamtübersicht ungeklemmt · Pan', page, 'pan'))
		fpsRows.push(await fps('Gesamtübersicht ungeklemmt · Zoom', page, 'zoom'))
		const zTag = await fitUnclamped(
			page,
			union(manifest.frames.filter((f) => f.gruppe === 'tag01')),
		)
		await shot('tageszeile-ungeklemmt')
		console.log(`Tageszeile Tag 1: z ${zTag.toFixed(4)} (ungeklemmt)`)

		// Nahansicht: zu einem Frame, scharf abwarten, dann Pan/Zoom.
		const near = Math.min(11, count - 1)
		await navigate(page, near, false)
		await settle(page)
		await shot('folie-nah')
		fpsRows.push(await fps('Nahansicht · Pan', page, 'pan'))
		fpsRows.push(await fps('Nahansicht · Zoom', page, 'zoom'))

		const fromOverview: Sharp[] = []
		const clickThrough: Sharp[] = []
		const far: Sharp[] = []
		const cycles: Sharp[] = []
		if (!args.nurFps) {
			// Aus der Übersicht in eine Folie (Kamerafahrt), Stichprobe jeder 10. Frame (kalt).
			for (let i = 0; i < count; i += 10) {
				await showAll(page)
				fromOverview.push(await navigate(page, i, true))
			}

			// Durchklicken aller Frames mit Kamerafahrt.
			await navigate(page, 0, false)
			for (let i = 1; i < count; i++) clickThrough.push(await navigate(page, i, true))
			mem.push(await memory('nach Durchklicken', page, cdp, browserPid))

			// Weite Sprünge ohne Fahrt: Ziel nie vorher geladen (schlechtester Fall).
			for (const i of farOrder(count)) far.push(await navigate(page, i, false))

			// Leck-Check: Zyklen vor und zurück (Sprünge ohne Fahrt, jeweils bis scharf).
			for (let z = 1; z <= args.zyklen; z++) {
				for (let i = 0; i < count; i++) cycles.push(await navigate(page, i, false))
				for (let i = count - 1; i >= 0; i--) cycles.push(await navigate(page, i, false))
				mem.push(await memory(`nach Zyklus ${z}`, page, cdp, browserPid))
			}
			await showAll(page)
			mem.push(await memory('Übersicht danach', page, cdp, browserPid))
		}

		const sharp = args.nurFps
			? null
			: {
					ausUebersicht: {
						eintrittBisScharfMs: stats(fromOverview.map((s) => s.enterMs)),
						navigationBisScharfMs: stats(fromOverview.map((s) => s.totalMs)),
						nachAnkunftMs: stats(fromOverview.map((s) => s.afterArriveMs)),
					},
					durchklicken: {
						eintrittBisScharfMs: stats(clickThrough.map((s) => s.enterMs)),
						nachAnkunftMs: stats(clickThrough.map((s) => s.afterArriveMs)),
					},
					weiteSpruenge: { sprungBisScharfMs: stats(far.map((s) => s.totalMs)) },
					zyklen: { sprungBisScharfMs: stats(cycles.map((s) => s.totalMs)) },
					langsamste: [...fromOverview, ...clickThrough, ...far, ...cycles]
						.sort((a, b) => b.enterMs - a.enterMs)
						.slice(0, 5)
						.map(({ id, enterMs, totalMs }) => ({ id, enterMs, totalMs })),
				}

		console.log('\nSpeicher (nach GC)')
		console.table(mem.map(({ tabRegionenMb: _, ...m }) => m))
		console.log('\nfps')
		console.table(fpsRows)
		if (sharp) {
			console.log('\nZeit bis scharf (ms)')
			console.table({
				'Übersicht → Folie: Eintritt → scharf': sharp.ausUebersicht.eintrittBisScharfMs,
				'Übersicht → Folie: Navigation → scharf (Fahrt 400 ms)':
					sharp.ausUebersicht.navigationBisScharfMs,
				'Übersicht → Folie: Ankunft → scharf': sharp.ausUebersicht.nachAnkunftMs,
				'Durchklicken: Eintritt → scharf': sharp.durchklicken.eintrittBisScharfMs,
				'Weiter Sprung → scharf': sharp.weiteSpruenge.sprungBisScharfMs,
				'Zyklen (Nachbar-Sprung) → scharf': sharp.zyklen.sprungBisScharfMs,
			})
		}
		if (errors.length)
			console.log(`\nFehler im Browser (${errors.length}):\n${errors.slice(0, 10).join('\n')}`)

		const report = {
			zeit: new Date().toISOString(),
			url,
			nutzer: user ?? null,
			modus: args.headed ? 'headed' : 'headless',
			kaltstartMs,
			viewport: { ...VIEWPORT, deviceScaleFactor: 2 },
			frames: { gesamt: frameCount, gemessen: count },
			zyklen: args.zyklen,
			notes: args.notes,
			speicher: mem,
			fps: fpsRows,
			scharf: sharp,
			fehler: errors,
		}
		const file = join(OUT_DIR, `${iso}.json`)
		writeFileSync(file, JSON.stringify(report, null, 2))
		console.log(`\nBericht: ${file}`)
	} finally {
		await browser.close()
		await browserServer.close()
		server?.kill()
	}
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
