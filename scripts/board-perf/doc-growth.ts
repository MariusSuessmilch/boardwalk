/**
 * Wachstum des Arbeitsdokuments (Yjs) über simulierte Kurstage, mit dem echten BoardEditor (Werkzeuge, Drossel)
 * auf einer simulierten Uhr. Je Person und Tag: 15 Notes anlegen, je Note rund 60 Zeichen tippen (Commit alle
 * 300 ms → 67 Schreibvorgänge) und 3 Mal 1,5 s ziehen (Zeiger mit 60 Hz über das Auswahl-Werkzeug), dazu 5 Striche
 * à 2 s mit dem Stift. Alle Clients schreiben in ein Server-Dokument (gc an, wie Hocuspocus).
 *
 *   ./node_modules/.bin/tsx scripts/board-perf/doc-growth.ts [personen=20] [tage=1]
 *
 * Ausgabe (JSON): Structs im Server-Dokument, kodierte Größe (Erst-Sync = encodeStateAsUpdate), dieselbe Größe für
 * ein frisches Dokument mit gleichem Endstand (ohne Historie), Schreibvorgänge je Quelle und Heap je geladenem
 * Dokument (mit `node --expose-gc` genauer).
 */
import * as Y from 'yjs'

const USERS = Number(process.argv[2] ?? 20)
const DAYS = Number(process.argv[3] ?? 1)
const FRAME_MS = 1000 / 60

// --- Simulierte Uhr: setTimeout/clearTimeout laufen nur über advance() -------------------------------------
let now = 0
let seq = 0
const timers = new Map<number, { at: number; fn: () => void }>()
globalThis.setTimeout = ((fn: () => void, ms?: number) => {
	const id = ++seq
	timers.set(id, { at: now + (ms ?? 0), fn })
	return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id?: number) => {
	if (id !== undefined) timers.delete(id)
}) as typeof clearTimeout

function advance(ms: number) {
	const end = now + ms
	for (;;) {
		let next: [number, { at: number; fn: () => void }] | undefined
		for (const entry of timers)
			if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry
		if (!next) break
		timers.delete(next[0])
		now = next[1].at
		next[1].fn()
	}
	now = end
}

const gc = () => (globalThis as { gc?: () => void }).gc?.()
const heapMb = () => process.memoryUsage().heapUsed / 1e6

function structs(doc: Y.Doc) {
	let n = 0
	let deleted = 0
	for (const list of doc.store.clients.values()) {
		for (const s of list) {
			n++
			if ((s as Y.Item).deleted) deleted++
		}
	}
	return { n, deleted }
}

async function main() {
	const { BoardStore } = await import('../../src/board/core')
	const { BoardEditor } = await import('../../src/board/react/editor/BoardEditor')
	type Editor = InstanceType<typeof BoardEditor>
	const PAGE = 'page:demo'

	const server = new Y.Doc()
	const serverStore = new BoardStore(server)
	const writes: Record<string, { bytes: number; msgs: number }> = {}
	let source = 'create'

	const pointer = (x: number, y: number) => ({
		point: { x, y },
		button: 0,
		pointerId: 1,
		shiftKey: false,
		altKey: false,
		// ohne Einrasten (Cmd), damit der Weg gleich bleibt
		metaKey: true,
		ctrlKey: false,
	})

	const editors: Editor[] = []
	for (let u = 0; u < USERS; u++) {
		const doc = new Y.Doc()
		doc.on('update', (update: Uint8Array, origin: unknown) => {
			if (origin === 'remote') return
			const w = (writes[source] ??= { bytes: 0, msgs: 0 })
			w.bytes += update.byteLength
			w.msgs++
			Y.applyUpdate(server, update, 'remote')
		})
		const editor = new BoardEditor({ frames: [], pageId: PAGE, store: new BoardStore(doc) })
		editor.camera.camera = { x: 0, y: 0, z: 1 }
		editor.camera.viewport = { w: 1440, h: 900 }
		editor.setMe({ userId: `u${u}`, name: `Person ${u}`, role: 'teilnehmer' })
		editors.push(editor)
	}

	const text = 'Das ist eine typische Notiz mit etwas Text für die Übung heute'
	const doc = (t: string) => ({
		type: 'doc',
		content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : undefined }],
	})

	for (let day = 0; day < DAYS; day++) {
		for (let u = 0; u < USERS; u++) {
			const editor = editors[u]
			const baseX = (u % 10) * 12000
			const baseY = day * 6000 + Math.floor(u / 10) * 3000
			for (let n = 0; n < 15; n++) {
				source = 'create'
				const id = editor.createNote({ x: baseX + n * 700, y: baseY })!
				editor.selectNone()
				source = 'text'
				for (let c = 1; c <= 67; c++) {
					const part = text.slice(0, Math.round((c / 67) * text.length))
					editor.store.update(id, { props: { richText: doc(part) } })
				}
				source = 'drag'
				for (let d = 0; d < 3; d++) {
					const s = editor.getShape(id)!
					const side = editor.getPageBounds(s).w
					const start = { x: s.x + side / 2, y: s.y + side / 2 }
					editor.pointerDown(pointer(start.x, start.y))
					for (let f = 1; f <= 90; f++) {
						advance(FRAME_MS)
						editor.pointerMove(pointer(start.x + f * 3.37, start.y + f * 1.91))
					}
					editor.pointerUp(pointer(start.x + 90 * 3.37, start.y + 90 * 1.91))
					editor.selectNone()
				}
			}
			source = 'draw'
			editor.setTool('draw')
			for (let k = 0; k < 5; k++) {
				const x0 = baseX + k * 400
				const y0 = baseY + 1500
				editor.pointerDown(pointer(x0, y0))
				for (let p = 1; p <= 120; p++) {
					advance(FRAME_MS)
					editor.pointerMove(
						pointer(x0 + p * 2.6667 + Math.sin(p) * 1.3333, y0 + Math.cos(p / 7) * 40.12345),
					)
				}
				editor.pointerUp(pointer(x0 + 320, y0))
			}
			editor.setTool('select')
			advance(1000)
		}
	}

	const state = Y.encodeStateAsUpdate(server)
	const fresh = new Y.Doc()
	const freshStore = new BoardStore(fresh)
	fresh.transact(() => {
		for (const s of serverStore.getAll()) freshStore.create(s)
	})
	const freshState = Y.encodeStateAsUpdate(fresh)

	const heapPerDoc = (update: Uint8Array) => {
		gc()
		const before = heapMb()
		const docs: Y.Doc[] = []
		for (let i = 0; i < 5; i++) {
			const d = new Y.Doc()
			Y.applyUpdate(d, update)
			docs.push(d)
		}
		gc()
		const mb = (heapMb() - before) / docs.length
		return +mb.toFixed(2)
	}

	console.log(
		JSON.stringify(
			{
				personen: USERS,
				tage: DAYS,
				shapes: serverStore.getAll().length,
				schreibvorgaenge: Object.fromEntries(
					Object.entries(writes).map(([k, v]) => [
						k,
						{ msgs: v.msgs, kb: Math.round(v.bytes / 1024) },
					]),
				),
				structs: structs(server),
				// Dokument der ersten Person: eigener Inhalt, gelöschte Stände hält der UndoManager (kein GC)
				structsPerson1: structs(editors[0].store.doc),
				erstSyncKb: Math.round(state.byteLength / 1024),
				ohneHistorieKb: Math.round(freshState.byteLength / 1024),
				heapJeDokumentMb: heapPerDoc(state),
			},
			null,
			2,
		),
	)
}

main().catch((err) => {
	console.error(err)
	process.exit(1)
})
