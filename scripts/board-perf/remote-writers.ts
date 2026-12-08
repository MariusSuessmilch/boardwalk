/**
 * Lastmessung „20 Schreibende“ (Befund M12): viele Shapes auf der Seite, fremde Änderungen im Takt echter
 * Teilnehmender, dazu lokal Mausbewegung und Tippen in einer Note.
 *
 *   ./node_modules/.bin/tsx scripts/board-perf/remote-writers.ts --build vorher=<dir> [--build nachher=<dir>] \
 *     [--shapes 3000,6000] [--drossel 1,4] [--modus 40,0,aus] [--sekunden 8] [--runden 3] [--chromium <pfad>]
 *
 * Je Build startet das Skript `vite preview` auf Port 4466 (`--strictPort`, Produktions-Build aus
 * vite-prod-messung.config.ts mit Mess-Handgriff) und öffnet `/?dev=1` (lokal, ohne Sync-Server). Builds und
 * Runden wechseln sich ab (Runde 2 in umgekehrter Reihenfolge), damit Laständerungen auf dem Rechner beide trifft.
 *
 * Je Szenario (frische Seite):
 *   1. `--shapes` Shapes in einer Transaktion (Herkunft „remote“, wie der Erst-Sync): je 20 Shapes 10 Notes mit
 *      Text, 7 Striche (80 Punkte) und 3 Bild-Platzhalter, verteilt auf die ersten 40 Folien, 5 % frei auf der Seite
 *      über den Folien.
 *   2. Kamera auf Folie 6 (Nahansicht); dort eine eigene Note anlegen und bearbeiten.
 *   3. `--sekunden` lang: 20 Schreibende (je 5 auf Folie 6, 7, 13, 26) tippen in eine Note (Commit alle 300 ms,
 *      3 Zeichen; nach 60 Zeichen neue Note) und zeichnen (alle 200 ms 12 Punkte; nach 2 s neuer Strich), also
 *      rund 167 Updates/s. `--modus 40`: wie der Server (Hocuspocus `flushDelay` 40 ms, BOARD_FLUSH_DELAY_MS) je
 *      Zeitfenster eine Transaktion; `0`: jede Änderung eine eigene Transaktion; `aus`: keine Schreibenden.
 *      Lokal bewegt Playwright die Maus (Auswahl-Werkzeug im Leerlauf: Treffertest je Bewegung) und tippt alle
 *      150 ms ein Zeichen in die eigene Note.
 * `--drossel 4`: CPU-Drosselung per CDP (Emulation.setCPUThrottlingRate) ab Schritt 2.
 *
 * Kennzahlen im Messfenster: Bildzeiten (rAF), Anteil der Bilder über 50 ms, lange Animation-Frames und lange Tasks,
 * Event Timing der Tastatur (Dauer ab 16 ms), Haupt-Thread-Zeit (CDP Performance.getMetrics) und gezählte Arbeit:
 * Transaktionen, Neusortierungen im Store (`getAll` ohne gültige Liste), Durchläufe der Shape-Ebene
 * (`getPageShapes` außerhalb des Treffertests) samt besuchter Shapes, Treffertests und ihre Dauer, Dauer je
 * Fremdänderung (Transaktion bis nach dem React-Commit im Microtask).
 * Ausgabe: Tabelle auf stdout, JSON nach reports/board-perf/<ISO>-schreibende.json.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type CDPSession, type Page } from 'playwright'

const ROOT = resolve(import.meta.dirname, '../..')
const OUT_DIR = join(ROOT, 'reports/board-perf')
const PORT = 4466
const VIEWPORT = { width: 1440, height: 900 }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Args {
	builds: { name: string; dir: string }[]
	shapes: number[]
	drossel: number[]
	modus: string[]
	/** Wo die Schreibenden arbeiten (WRITER_FRAMES) */
	schreibort: string[]
	sekunden: number
	runden: number
	chromium?: string
	schreibende: number
	/** Vor jedem Szenario höchstens 2 min warten, bis die Load-Average (1 min) darunter liegt */
	maxLast: number
}

function parseArgs(argv: string[]): Args {
	const args: Args = {
		builds: [],
		shapes: [3000, 6000],
		drossel: [1, 4],
		modus: ['40', '0', 'aus'],
		schreibort: ['sichtbar'],
		sekunden: 8,
		runden: 3,
		schreibende: 20,
		maxLast: 10,
	}
	const list = (v: string) => v.split(',').map((s) => s.trim())
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--build') {
			const [name, dir] = argv[++i].split('=')
			args.builds.push({ name, dir: resolve(dir) })
		} else if (a === '--shapes') args.shapes = list(argv[++i]).map(Number)
		else if (a === '--drossel') args.drossel = list(argv[++i]).map(Number)
		else if (a === '--modus') args.modus = list(argv[++i])
		else if (a === '--schreibort') args.schreibort = list(argv[++i])
		else if (a === '--sekunden') args.sekunden = Number(argv[++i])
		else if (a === '--runden') args.runden = Number(argv[++i])
		else if (a === '--chromium') args.chromium = argv[++i]
		else if (a === '--schreibende') args.schreibende = Number(argv[++i])
		else if (a === '--max-last') args.maxLast = Number(argv[++i])
		else throw new Error(`Unbekanntes Argument ${a}`)
	}
	if (args.builds.length === 0) throw new Error('Mindestens ein --build name=<dir> angeben')
	return args
}

/** Playwright-Chromium: angegebener Pfad, sonst der erwartete, sonst der neueste im Playwright-Cache. */
function chromiumPath(explicit?: string): string | undefined {
	if (explicit) return explicit
	if (existsSync(chromium.executablePath())) return undefined
	const cache = join(homedir(), 'Library/Caches/ms-playwright')
	const dirs = existsSync(cache)
		? readdirSync(cache)
				.filter((d) => /^chromium-\d+$/.test(d))
				.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
		: []
	for (const d of dirs) {
		const p = join(
			cache,
			d,
			'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
		)
		if (existsSync(p)) return p
	}
	throw new Error('Kein Playwright-Chromium gefunden (--chromium <pfad>)')
}

async function reachable(url: string): Promise<boolean> {
	try {
		return (await fetch(url)).ok
	} catch {
		return false
	}
}

/** `vite preview` für einen Build auf PORT; Sync-Port zeigt ins Leere (Lokalmodus). */
async function startPreview(dir: string): Promise<ChildProcess> {
	if (await reachable(`http://localhost:${PORT}/`)) throw new Error(`Port ${PORT} ist schon belegt`)
	const proc = spawn(
		join(ROOT, 'node_modules/.bin/vite'),
		[
			'preview',
			'--config',
			'scripts/board-perf/vite-prod-messung.config.ts',
			'--outDir',
			dir,
			'--port',
			String(PORT),
			'--strictPort',
		],
		{ cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SYNC_PORT: '4467' } },
	)
	let log = ''
	proc.stdout?.on('data', (d) => (log += d))
	proc.stderr?.on('data', (d) => (log += d))
	for (let i = 0; i < 100; i++) {
		if (await reachable(`http://localhost:${PORT}/`)) return proc
		if (proc.exitCode !== null) throw new Error(`vite preview beendet:\n${log}`)
		await sleep(100)
	}
	proc.kill()
	throw new Error(`vite preview nicht erreichbar:\n${log}`)
}

async function stopPreview(proc: ChildProcess) {
	proc.kill()
	for (let i = 0; i < 50 && (await reachable(`http://localhost:${PORT}/`)); i++) await sleep(100)
}

interface Loaf {
	duration: number
	blocking: number
	/** Summe der Skripte im Frame (ms) */
	script: number
	start: number
	render: number
	layout: number
}

interface EventEntry {
	name: string
	duration: number
	delay: number
	processing: number
	start: number
}

const LOCAL_FRAME = 5
/**
 * Folien der Schreibenden (Index in frameIds), je 5 Personen: `sichtbar` mit der lokalen Folie (Nahansicht zeigt
 * deren Änderungen), `abseits` nur Folien außerhalb des Bildes (die Arbeit je Änderung fällt an, sichtbar ändert
 * sich nichts).
 */
const WRITER_FRAMES: Record<string, number[]> = {
	sichtbar: [5, 6, 12, 25],
	abseits: [12, 25, 30, 35],
}
const SEED_FRAMES = 40

/** Shapes anlegen und Zähler einhängen (im Browser). Gibt die Zahl der Shapes auf der Seite zurück. */
async function seed(page: Page, n: number): Promise<number> {
	return page.evaluate(
		({ n, seedFrames }) => {
			type Frame = { id: string; x: number; y: number; w: number; h: number }
			type Store = {
				transact(fn: () => void, origin?: unknown): void
				create(s: unknown): void
				getAll(): unknown[]
				sorted: unknown[] | null
			}
			type Editor = {
				frames: Frame[]
				pageId: string
				store: Store
				getPageShapes(): unknown[]
				getShapeAt(p: unknown): unknown
				subscribeShapes(l: () => void): () => void
			}
			const w = window as unknown as {
				__board: { editor: Editor; frameIds: string[] }
				__m12: Record<string, unknown>
			}
			const editor = w.__board.editor
			const store = editor.store
			let seedState = 1
			const rand = () => {
				seedState = (seedState * 1103515245 + 12345) % 2147483648
				return seedState / 2147483648
			}
			const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
			const key = (i: number) =>
				'c' + DIGITS[Math.floor(i / 3844) % 62] + DIGITS[Math.floor(i / 62) % 62] + DIGITS[i % 62]
			const frames = w.__board.frameIds
				.slice(0, seedFrames)
				.map((id) => editor.frames.find((f) => f.id === id)!)
			const text = (t: string) => ({
				type: 'doc',
				content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
			})
			const squiggle = (len: number) => {
				const pts: number[] = []
				let x = 0
				let y = 0
				for (let p = 0; p < len; p++) {
					x += 4 + rand() * 4
					y += (rand() - 0.5) * 12
					pts.push(Math.round(x * 100) / 100, Math.round(y * 100) / 100)
				}
				return pts
			}
			let counter = 0
			const make = (type: 'note' | 'draw' | 'image', frame: Frame, free: boolean) => {
				const i = counter++
				const lx = rand() * (frame.w - 400)
				const ly = rand() * (frame.h - 400)
				const pos = free
					? { parentId: null, x: frame.x + lx, y: frame.y - 300 - rand() * 600 }
					: { parentId: frame.id, x: lx, y: ly }
				const base = {
					id: `shape:m12-${i}`,
					type,
					pageId: editor.pageId,
					...pos,
					index: key(i),
					meta: { authorId: `w${i % 20}`, authorName: `Person ${i % 20}` },
				}
				if (type === 'note')
					return {
						...base,
						props: {
							w: 200,
							h: 200,
							color: 'yellow',
							size: 'm',
							richText: text(`Notiz ${i}: Idee aus der Übung`),
							scale: 0.5 * (3200 / 1200),
						},
					}
				if (type === 'draw')
					return {
						...base,
						props: { points: squiggle(80), color: 'black', size: 'm', isComplete: true },
					}
				return { ...base, props: { w: 600, h: 400, src: '' } }
			}
			store.transact(() => {
				for (let k = 0; k < n; k++) {
					const m = k % 20
					const type = m < 10 ? 'note' : m < 17 ? 'draw' : 'image'
					const frame = frames[Math.floor(rand() * frames.length)]
					store.create(make(type, frame, rand() < 0.05))
				}
			}, 'remote')

			// Zähler (nur Messung): Neusortierungen, Durchläufe der Shape-Ebene, Treffertests, Shape-Versionen.
			const c = {
				sorts: 0,
				sortMs: 0,
				layerPasses: 0,
				layerShapes: 0,
				hits: 0,
				hitMs: 0,
				hitShapes: 0,
				bumps: 0,
				tx: 0,
				changes: 0,
				txMs: [] as number[],
			}
			const getAll = store.getAll.bind(store)
			store.getAll = function () {
				if (store.sorted !== null) return getAll()
				const t = performance.now()
				const r = getAll()
				c.sorts++
				c.sortMs += performance.now() - t
				return r
			}
			let inHit = false
			const getPageShapes = editor.getPageShapes.bind(editor)
			editor.getPageShapes = function () {
				const r = getPageShapes()
				if (inHit) c.hitShapes += r.length
				else {
					c.layerPasses++
					c.layerShapes += r.length
				}
				return r
			}
			const getShapeAt = editor.getShapeAt.bind(editor)
			editor.getShapeAt = function (p: unknown) {
				inHit = true
				const t = performance.now()
				try {
					return getShapeAt(p)
				} finally {
					inHit = false
					c.hits++
					c.hitMs += performance.now() - t
				}
			}
			editor.subscribeShapes(() => c.bumps++)
			w.__m12 = { c, counter: () => counter++, key, text, squiggle, rand }
			return editor.getPageShapes().length
		},
		{ n, seedFrames: SEED_FRAMES },
	)
}

/** Eigene Note auf der lokalen Folie anlegen und bearbeiten; gibt den Bildschirm-Rahmen der Folie zurück. */
async function startLocal(page: Page) {
	const box = await page.evaluate(async (local) => {
		type Frame = { id: string; x: number; y: number; w: number; h: number }
		const b = (
			window as unknown as {
				__board: {
					frameIds: string[]
					goTo(i: number, a?: boolean): Promise<void>
					editor: {
						frames: Frame[]
						createNote(c: { x: number; y: number }): string | null
						startEditing(id: string): void
					}
				}
			}
		).__board
		await b.goTo(local, false)
		const frame = b.editor.frames.find((f) => f.id === b.frameIds[local])!
		const id = b.editor.createNote({ x: frame.x + frame.w * 0.3, y: frame.y + frame.h * 0.3 })!
		b.editor.startEditing(id)
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
		const r = document
			.querySelector(`[data-frame-id="${CSS.escape(frame.id)}"]`)!
			.getBoundingClientRect()
		return { x: r.x, y: r.y, w: r.width, h: r.height, noteId: id }
	}, LOCAL_FRAME)
	return box
}

/**
 * Einschwingen der Nahansicht abwarten: Folien-HTML der lokalen Folie gerendert, Schriften und Bilder im Bild
 * geladen (wie `settle` in measure.ts), danach 1 s Ruhe. Sonst fallen Raster- und Ladearbeit des Sprungs in das
 * Messfenster (gemessen: Bilder bis 1,2 s ohne Blockierung des Haupt-Threads, auch ohne Schreibende).
 */
async function settle(page: Page) {
	await page.waitForFunction((local) => {
		const b = (window as unknown as { __board: { frameIds: string[] } }).__board
		return !!document.querySelector(
			`[data-frame-id="${CSS.escape(b.frameIds[local])}"][data-ready="1"]`,
		)
	}, LOCAL_FRAME)
	await page.evaluate(() => document.fonts.ready)
	await page.waitForFunction(() =>
		[...document.images].every((i) => {
			if (i.complete) return true
			const r = i.getBoundingClientRect()
			const rendered = r.width > 0 && r.height > 0
			const inView = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight
			return !rendered || (i.loading === 'lazy' && !inView)
		}),
	)
	await page.waitForTimeout(1000)
}

/** Schreibende und Messung im Browser starten. */
async function startWriters(page: Page, modus: string, writers: number, ort: string) {
	await page.evaluate(
		({ modus, writers, writerFrames }) => {
			type Frame = { id: string; x: number; y: number; w: number; h: number }
			type Store = {
				transact(fn: () => void, origin?: unknown): void
				create(s: unknown): void
				update(id: string, patch: unknown): void
			}
			const w = window as unknown as {
				__board: { editor: { frames: Frame[]; pageId: string; store: Store }; frameIds: string[] }
				__m12: {
					c: Record<string, number> & { txMs: number[] }
					counter(): number
					key(i: number): string
					text(t: string): unknown
					squiggle(n: number): number[]
					rand(): number
					stop?: () => void
					frames?: number[]
					loaf?: Loaf[]
					longtasks?: number[]
					events?: EventEntry[]
				}
			}
			const m = w.__m12
			const { editor } = w.__board
			const { store } = editor
			for (const k of Object.keys(m.c)) if (k !== 'txMs') m.c[k] = 0
			m.c.txMs = []

			// Messung: Bildzeiten, lange Animation-Frames, lange Tasks, Event Timing
			const frames: number[] = []
			let running = true
			const tick = (t: number) => {
				frames.push(t)
				if (running) requestAnimationFrame(tick)
			}
			requestAnimationFrame(tick)
			const loaf: Loaf[] = []
			const longtasks: number[] = []
			const events: EventEntry[] = []
			const observers: PerformanceObserver[] = []
			const observe = (type: string, fn: (e: PerformanceEntry) => void, extra = {}) => {
				try {
					const o = new PerformanceObserver((list) => list.getEntries().forEach(fn))
					o.observe({ type, buffered: false, ...extra } as PerformanceObserverInit)
					observers.push(o)
				} catch {
					/* Typ nicht unterstützt */
				}
			}
			observe('long-animation-frame', (e) => {
				const l = e as PerformanceEntry & {
					blockingDuration: number
					renderStart: number
					styleAndLayoutStart: number
					scripts: { duration: number }[]
				}
				loaf.push({
					duration: e.duration,
					blocking: l.blockingDuration,
					script: l.scripts.reduce((sum, x) => sum + x.duration, 0),
					start: l.startTime,
					render: l.renderStart - l.startTime,
					layout: l.styleAndLayoutStart - l.startTime,
				})
			})
			observe('longtask', (e) => longtasks.push(e.duration))
			observe(
				'event',
				(e) => {
					const ev = e as PerformanceEventTiming
					events.push({
						name: ev.name,
						duration: ev.duration,
						delay: ev.processingStart - ev.startTime,
						processing: ev.processingEnd - ev.processingStart,
						start: ev.startTime,
					})
				},
				{ durationThreshold: 16 },
			)

			// Schreibende: Änderungen sammeln, je Zeitfenster (Server-Bündelung) eine Transaktion „remote“
			const timers: ReturnType<typeof setInterval>[] = []
			let pending: (() => void)[] = []
			let flushTimer: ReturnType<typeof setTimeout> | null = null
			const apply = (list: (() => void)[]) => {
				const t0 = performance.now()
				store.transact(() => list.forEach((f) => f()), 'remote')
				m.c.tx++
				m.c.changes += list.length
				// React rendert die Sync-Lane im Microtask nach der Transaktion; danach ist der Commit fertig.
				queueMicrotask(() => queueMicrotask(() => m.c.txMs.push(performance.now() - t0)))
			}
			const flush = () => {
				flushTimer = null
				const list = pending
				pending = []
				if (list.length) apply(list)
			}
			const deliver = (f: () => void) => {
				if (modus === '0') return apply([f])
				pending.push(f)
				flushTimer ??= setTimeout(flush, Number(modus))
			}
			const frameOf = (k: number) =>
				editor.frames.find(
					(f) => f.id === w.__board.frameIds[writerFrames[k % writerFrames.length]],
				)!
			if (modus !== 'aus') {
				for (let k = 0; k < writers; k++) {
					const frame = frameOf(k)
					const spot = () => ({ x: m.rand() * (frame.w - 400), y: m.rand() * (frame.h - 400) })
					let note: string | null = null
					let chars = 0
					let stroke: string | null = null
					let points: number[] = []
					let writes = 0
					const newShape = (type: 'note' | 'draw', props: unknown) => {
						const i = m.counter()
						const id = `shape:m12-${i}`
						store.create({
							id,
							type,
							pageId: editor.pageId,
							parentId: frame.id,
							...spot(),
							index: m.key(i),
							props,
							meta: { authorId: `w${k}`, authorName: `Person ${k}` },
						})
						return id
					}
					const sentence = 'Das ist eine typische Notiz mit etwas Text für die Übung heute.'
					const typeStep = () =>
						deliver(() => {
							if (!note || chars >= 60) {
								note = newShape('note', {
									w: 200,
									h: 200,
									color: 'blue',
									size: 'm',
									richText: m.text(''),
									scale: 0.5 * (3200 / 1200),
								})
								chars = 0
							}
							chars += 3
							store.update(note, { props: { richText: m.text(sentence.slice(0, chars)) } })
						})
					const drawStep = () =>
						deliver(() => {
							if (!stroke || writes >= 10) {
								points = m.squiggle(12)
								stroke = newShape('draw', { points, color: 'red', size: 'm', isComplete: false })
								writes = 0
								return
							}
							const last = points.slice(-2)
							points = [...points, ...m.squiggle(12).map((v, i) => v + last[i % 2])]
							writes++
							store.update(stroke, { props: { points, isComplete: writes >= 10 } })
						})
					const phase = m.rand() * 300
					timers.push(
						setTimeout(() => {
							typeStep()
							timers.push(setInterval(typeStep, 300))
						}, phase) as unknown as ReturnType<typeof setInterval>,
					)
					timers.push(
						setTimeout(
							() => {
								drawStep()
								timers.push(setInterval(drawStep, 200))
							},
							(phase * 2) / 3,
						) as unknown as ReturnType<typeof setInterval>,
					)
				}
			}
			m.stop = () => {
				running = false
				for (const t of timers) clearInterval(t)
				if (flushTimer) clearTimeout(flushTimer)
				flush()
				for (const o of observers) {
					o.takeRecords()
					o.disconnect()
				}
			}
			m.frames = frames
			m.loaf = loaf
			m.longtasks = longtasks
			m.events = events
		},
		{ modus, writers, writerFrames: WRITER_FRAMES[ort] },
	)
}

/** Lokale Eingaben: Maus über der Folie (Auswahl-Werkzeug im Leerlauf) und Tippen in die eigene Note. */
async function localInput(
	page: Page,
	box: { x: number; y: number; w: number; h: number },
	ms: number,
) {
	const end = Date.now() + ms
	let moves = 0
	let keys = 0
	const mouse = (async () => {
		let t = 0
		while (Date.now() < end) {
			t += 0.016
			const x = box.x + box.w * (0.5 + 0.4 * Math.sin(t * 1.3))
			const y = box.y + box.h * (0.5 + 0.4 * Math.sin(t * 2.1 + 1))
			await page.mouse.move(Math.max(1, x), Math.max(1, y))
			moves++
			await sleep(12)
		}
	})()
	const typing = (async () => {
		const text = 'Meine eigene Notiz, während alle anderen schreiben. '
		while (Date.now() < end) {
			await page.keyboard.type(text[keys % text.length])
			keys++
			await sleep(150)
		}
	})()
	await Promise.all([mouse, typing])
	return { moves, keys }
}

interface Result {
	build: string
	runde: number
	shapes: number
	drossel: number
	modus: string
	schreibort: string
	fps: number
	p50Ms: number
	p95Ms: number
	maxMs: number
	ueber50: number
	ueber50Anteil: number
	loaf: number
	loafBlockMs: number
	loafMaxMs: number
	/** Lange Animation-Frames, in denen der Haupt-Thread blockiert war (blockingDuration > 0) */
	loafBlockiert: number
	/** Skriptzeit in langen Animation-Frames (ms) */
	loafSkriptMs: number
	longtasks: number
	tasteMax: number
	/** p75 der Tastenlatenz (keydown bis Darstellung); Anschläge unter 16 ms meldet Event Timing nicht (= 0) */
	tasteP75: number
	tasteUeber200Anteil: number
	tasteUeber50: number
	tasten: number
	bewegungen: number
	hauptThreadAnteil: number
	skriptAnteil: number
	/** Load-Average (1 min) zu Beginn und Ende des Messfensters */
	last: [number, number]
	tx: number
	changes: number
	txMsMedian: number
	txMsP95: number
	sorts: number
	sortMsMittel: number
	layerPasses: number
	layerShapesMittel: number
	hits: number
	hitMsMittel: number
	hitShapesMittel: number
	bumps: number
	text: boolean
	/** Rohdaten zur Einordnung: lange Animation-Frames und langsame Tastatur-Events */
	roh: { loaf: Loaf[]; tasten: EventEntry[] }
}

const q = (sorted: number[], p: number) =>
	sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0
const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100

async function metrics(cdp: CDPSession) {
	const { metrics } = await cdp.send('Performance.getMetrics')
	const get = (n: string) => metrics.find((m) => m.name === n)?.value ?? 0
	return { task: get('TaskDuration'), script: get('ScriptDuration') }
}

async function scenario(
	browser: import('playwright').Browser,
	build: string,
	runde: number,
	shapes: number,
	drossel: number,
	modus: string,
	ort: string,
	args: Args,
): Promise<Result> {
	// Rechnerlast durch parallele Prozesse: bis zu 2 min auf eine ruhigere Phase warten (Last wird mitprotokolliert).
	for (let i = 0; i < 120 && loadavg()[0] > args.maxLast; i++) await sleep(1000)
	const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 })
	await context.addInitScript('globalThis.__name = (f) => f')
	const page = await context.newPage()
	const errors: string[] = []
	page.on('pageerror', (e) => errors.push(e.message))
	const cdp = await context.newCDPSession(page)
	await cdp.send('Performance.enable')
	try {
		await page.goto(`http://localhost:${PORT}/?dev=1`)
		await page.waitForFunction(
			() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready,
		)
		await page.waitForLoadState('networkidle')
		const n = await seed(page, shapes)
		const box = await startLocal(page)
		await settle(page)
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: drossel })
		await page.waitForTimeout(1500)
		await startWriters(page, modus, args.schreibende, ort)
		await page.waitForTimeout(1000)
		// Zähler nach dem Anlauf neu beginnen (Messfenster)
		await page.evaluate(() => {
			const m = (window as unknown as { __m12: { c: Record<string, unknown> } }).__m12
			for (const k of Object.keys(m.c)) m.c[k] = k === 'txMs' ? [] : 0
			const f = (
				window as unknown as {
					__m12: { frames: number[]; loaf: unknown[]; longtasks: unknown[]; events: unknown[] }
				}
			).__m12
			f.frames.length = 0
			f.loaf.length = 0
			f.longtasks.length = 0
			f.events.length = 0
		})
		const lastStart = r1(loadavg()[0])
		const before = await metrics(cdp)
		const t0 = Date.now()
		const input = await localInput(page, box, args.sekunden * 1000)
		const wall = (Date.now() - t0) / 1000
		const after = await metrics(cdp)
		const data = await page.evaluate((noteId) => {
			const m = (
				window as unknown as {
					__m12: {
						stop(): void
						c: Record<string, number> & { txMs: number[] }
						frames: number[]
						loaf: Loaf[]
						longtasks: number[]
						events: EventEntry[]
					}
					__board: {
						editor: { getEditingRichText(): unknown; state: { editingId: string | null } }
					}
				}
			).__m12
			m.stop()
			const b = (
				window as unknown as {
					__board: {
						editor: { getEditingRichText(): unknown; state: { editingId: string | null } }
					}
				}
			).__board
			const typed =
				b.editor.state.editingId === noteId &&
				JSON.stringify(b.editor.getEditingRichText() ?? '').includes('Meine eigene')
			return {
				c: m.c,
				frames: m.frames,
				loaf: m.loaf,
				longtasks: m.longtasks,
				events: m.events,
				typed,
			}
		}, box.noteId)
		const deltas = data.frames.slice(1).map((t, i) => t - data.frames[i])
		const sorted = [...deltas].sort((a, b) => a - b)
		const total = data.frames.length > 1 ? data.frames[data.frames.length - 1] - data.frames[0] : 1
		const keyEvents = data.events.filter((e) => e.name === 'keydown' || e.name === 'keypress')
		const keyDurations = keyEvents.filter((e) => e.name === 'keydown').map((e) => e.duration)
		const keyAll = [
			...keyDurations,
			...Array(Math.max(0, input.keys - keyDurations.length)).fill(0),
		].sort((a, b) => a - b)
		const keyP75 = Math.round(q(keyAll, 0.75))
		const txSorted = [...data.c.txMs].sort((a, b) => a - b)
		const c = data.c
		if (errors.length) console.log(`  Fehler im Browser: ${errors.slice(0, 3).join(' | ')}`)
		return {
			build,
			runde,
			shapes: n,
			drossel,
			modus,
			schreibort: ort,
			fps: r1((deltas.length / total) * 1000),
			p50Ms: r1(q(sorted, 0.5)),
			p95Ms: r1(q(sorted, 0.95)),
			maxMs: r1(sorted.at(-1) ?? 0),
			ueber50: deltas.filter((d) => d > 50).length,
			ueber50Anteil: r2(deltas.filter((d) => d > 50).length / Math.max(1, deltas.length)),
			loaf: data.loaf.length,
			loafBlockMs: Math.round(data.loaf.reduce((s, l) => s + l.blocking, 0)),
			loafMaxMs: Math.round(Math.max(0, ...data.loaf.map((l) => l.duration))),
			loafBlockiert: data.loaf.filter((l) => l.blocking > 0).length,
			loafSkriptMs: Math.round(data.loaf.reduce((s, l) => s + l.script, 0)),
			longtasks: data.longtasks.length,
			tasteMax: Math.round(Math.max(0, ...keyEvents.map((e) => e.duration))),
			tasteP75: keyP75,
			tasteUeber200Anteil: r2(
				keyEvents.filter((e) => e.name === 'keydown' && e.duration > 200).length /
					Math.max(1, input.keys),
			),
			tasteUeber50: keyEvents.filter((e) => e.name === 'keydown' && e.duration > 50).length,
			tasten: input.keys,
			bewegungen: input.moves,
			hauptThreadAnteil: r2((after.task - before.task) / wall),
			skriptAnteil: r2((after.script - before.script) / wall),
			last: [lastStart, r1(loadavg()[0])],
			tx: c.tx,
			changes: c.changes,
			txMsMedian: r2(q(txSorted, 0.5)),
			txMsP95: r2(q(txSorted, 0.95)),
			sorts: c.sorts,
			sortMsMittel: r2(c.sorts ? c.sortMs / c.sorts : 0),
			layerPasses: c.layerPasses,
			layerShapesMittel: Math.round(c.layerPasses ? c.layerShapes / c.layerPasses : 0),
			hits: c.hits,
			hitMsMittel: r2(c.hits ? c.hitMs / c.hits : 0),
			hitShapesMittel: Math.round(c.hits ? c.hitShapes / c.hits : 0),
			bumps: c.bumps,
			text: data.typed,
			roh: { loaf: data.loaf.slice(0, 40), tasten: keyEvents.slice(0, 40) },
		}
	} finally {
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {})
		await context.close()
	}
}

function median(values: number[]) {
	const s = [...values].sort((a, b) => a - b)
	return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	const executablePath = chromiumPath(args.chromium)
	const browser = await chromium.launch({ headless: true, executablePath })
	const version = browser.version()
	console.log(`Chromium ${version}${executablePath ? ` (${executablePath})` : ''}`)
	const iso = new Date().toISOString().replace(/[:.]/g, '-')
	mkdirSync(OUT_DIR, { recursive: true })
	const results: Result[] = []
	try {
		for (let runde = 1; runde <= args.runden; runde++) {
			const order = runde % 2 ? args.builds : [...args.builds].reverse()
			for (const build of order) {
				const server = await startPreview(build.dir)
				try {
					for (const shapes of args.shapes)
						for (const drossel of args.drossel)
							for (const modus of args.modus)
								for (const ort of modus === 'aus' ? ['-'] : args.schreibort) {
									const r = await scenario(
										browser,
										build.name,
										runde,
										shapes,
										drossel,
										modus,
										ort,
										args,
									)
									results.push(r)
									console.log(
										`${build.name} R${runde} ${shapes} Shapes, ${drossel}×, Modus ${modus} ${ort}: ` +
											`${r.fps} fps, p95 ${r.p95Ms} ms, >50 ms ${r.ueber50Anteil * 100} %, ` +
											`Fremdänderung ${r.txMsMedian}/${r.txMsP95} ms, Sortierungen ${r.sorts}, ` +
											`Ebene ${r.layerPasses}×${r.layerShapesMittel}, Treffer ${r.hits}× ${r.hitMsMittel} ms, ` +
											`Haupt-Thread ${Math.round(r.hauptThreadAnteil * 100)} %, LoAF blockiert ${r.loafBlockiert}, ` +
											`Tasten >200 ms ${r.tasteUeber200Anteil * 100} %, Last ${r.last.join('/')}` +
											`${r.text ? '' : ' (Text fehlt!)'}`,
									)
								}
				} finally {
					await stopPreview(server)
				}
			}
		}
	} finally {
		await browser.close()
	}

	// Zusammenfassung: Median und Spanne über die Runden
	const key = (r: Result) => `${r.build}|${r.shapes}|${r.drossel}|${r.modus}|${r.schreibort}`
	const keys = [...new Set(results.map(key))]
	const summary = keys.map((k) => {
		const rows = results.filter((r) => key(r) === k)
		const agg = (f: (r: Result) => number) => {
			const v = rows.map(f)
			return `${r2(median(v))} (${r2(Math.min(...v))}–${r2(Math.max(...v))})`
		}
		const [build, shapes, drossel, modus, schreibort] = k.split('|')
		return {
			build,
			shapes,
			drossel,
			modus,
			schreibort,
			fps: agg((r) => r.fps),
			p95Ms: agg((r) => r.p95Ms),
			ueber50Anteil: agg((r) => r.ueber50Anteil),
			loafBlockMs: agg((r) => r.loafBlockMs),
			tasteP75: agg((r) => r.tasteP75),
			tasteUeber200: agg((r) => r.tasteUeber200Anteil),
			tasteMax: agg((r) => r.tasteMax),
			hauptThread: agg((r) => r.hauptThreadAnteil),
			loafBlockiert: agg((r) => r.loafBlockiert),
			txMsMedian: agg((r) => r.txMsMedian),
			txMsP95: agg((r) => r.txMsP95),
			sortsJeTx: agg((r) => (r.tx ? r.sorts / r.tx : 0)),
			ebeneJeTx: agg((r) => (r.tx ? r.layerPasses / r.tx : 0)),
			hitMs: agg((r) => r.hitMsMittel),
		}
	})
	console.log('\nMedian (Spanne) über die Runden')
	console.table(summary)
	const file = join(OUT_DIR, `${iso}-schreibende.json`)
	writeFileSync(
		file,
		JSON.stringify(
			{ zeit: new Date().toISOString(), chromium: version, args, results, summary },
			null,
			2,
		),
	)
	console.log(`Bericht: ${file}`)
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
