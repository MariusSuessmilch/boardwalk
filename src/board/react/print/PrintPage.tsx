import { t } from '../../../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchWsToken, initAuth } from '../../../auth'
import {
	gueltigesModul,
	ladeKursIndex,
	ladeManifestUnterAdresse,
	ladeStandManifest,
	manifestUrlVomServer,
} from '../../content/modul'
import type { BoardContentManifest, ContentFrame } from '../../content/types'
import { getFrame, type AnyShape, type Box } from '../../core'
import { boardWsUrl, connectBoard, type BoardStatus } from '../../sync'
import { bindConnection } from '../editor/bind-connection'
import { BoardEditor } from '../editor/BoardEditor'
import { BoardEditorProvider, useBoard, useShapesVersion } from '../editor/context'
import { FrameView } from '../FrameView'
import { gruppenName, layoutFrames, type FrameLayout } from '../layout'
import { useModulSchriften } from '../modul-schriften'
import { DruckModus } from '../shapes/druck-modus'
import { TextEditContext } from '../text-edit/context'
import { TextEditController } from '../text-edit/controller'
import { ShapesLayer } from '../shapes/ShapesLayer'
import {
	FREE_CONTENT,
	FREE_PAGE_HEADER,
	FREE_PAGE_PADDING,
	freePages,
	type FreePageLayout,
	type FreeShape,
} from './free-area'
import { pageRules, parsePrintPath, printPages, type PrintPageLayout } from './print-layout'
import { waitForPrintAssets } from './print-ready'
import '../board.css'
import './print.css'

/** So lange (ms) darf der erste Abgleich dauern, auch über Abbrüche und neue Versuche hinweg; danach `error`. */
export const PRINT_CONNECT_TIMEOUT_MS = 60_000

type PrintStatus = { state: 'loading' | 'ready' | 'error'; text: string }

const noop = () => {}

/**
 * Route /neu/druck/<roomId>/<gruppe>[?modul=<modul>][&stand=<stand>] (`stand` = eingefrorener Folienstand eines Kurs-Boards): Druckansicht zum Drucken im Browser (PDF). Verbindet
 * lesend und ohne Presence (mit dem Konto der angemeldeten Person und deren Raumrecht), wartet auf den Abgleich und legt alle Frames der
 * Gruppe untereinander, je Frame eine Druckseite: Folie immer als HTML (Shadow DOM, keine Detailstufen), darüber die
 * Arbeits-Shapes des Frames mit denselben Komponenten wie auf dem Board, frame-lokal und am Rand abgeschnitten. Shapes
 * außerhalb aller Folien folgen auf Zusatzseiten „Freie Fläche“ (free-area.ts). Keine Bedienelemente. Sind Schriften und Bilder geladen, steht `[data-testid="druck-status"]` auf `data-state="ready"`
 * (bei Fehlern `error`, Text = Grund; auch, wenn nach 60 s noch kein Abgleich steht).
 */
export default function PrintPage() {
	const target = useMemo(() => parsePrintPath(window.location.pathname), [])
	// Kursindex (Standardkurs, Raumordner-Kurs) vor dem Modul: ohne Angabe gilt der Standardkurs
	const [indexBereit, setIndexBereit] = useState(false)
	useEffect(() => {
		void ladeKursIndex().finally(() => setIndexBereit(true))
	}, [])
	// Modul des Boards (?modul=)
	const modul = useMemo(
		() => (indexBereit ? gueltigesModul(new URLSearchParams(location.search).get('modul')) : ''),
		[indexBereit],
	)
	// Eingefrorener Folienstand (Kurs-Board): Manifest unter /board/inhalt/<stand>/; ohne Angabe der aktuelle Stand
	const stand = useMemo(() => new URLSearchParams(location.search).get('stand'), [])
	const druckdialog = useMemo(() => new URLSearchParams(location.search).get('drucken') === '1', [])
	const [status, setStatus] = useState<PrintStatus>({
		state: 'loading',
		text: t('Loading …', 'Lade …'),
	})
	const [manifest, setManifest] = useState<BoardContentManifest | null>(null)
	const [editor, setEditor] = useState<BoardEditor | null>(null)
	// Folientexte (nur lesen): die bearbeiteten Texte stehen auch im Druck
	const [texts, setTexts] = useState<TextEditController | null>(null)
	const rootRef = useRef<HTMLDivElement>(null)
	const fail = useCallback((text: string) => setStatus({ state: 'error', text }), [])
	// Eigene Schriften des Moduls wie auf dem Board
	useModulSchriften(manifest?.schriften)

	useEffect(() => {
		if (!target || !indexBereit) return
		let alive = true
		// Which slides: the frozen set named in the address, else the address the server gives for this course (the
		// board's own `stand` for a course board, an uploaded current version, or the shipped files)
		const laden = initAuth().then((auth) => {
			if (stand !== null) return ladeStandManifest(stand)
			const user = auth.status === 'angemeldet' ? auth.user : null
			if (user?.kursBoard?.stand) return ladeStandManifest(user.kursBoard.stand)
			return ladeManifestUnterAdresse(
				manifestUrlVomServer(user, modul),
				t(`the course “${modul}”`, `den Kurs „${modul}“`),
			)
		})
		laden.then(
			(data) => alive && setManifest(data),
			(e: unknown) => alive && fail(e instanceof Error ? e.message : String(e)),
		)
		return () => {
			alive = false
		}
	}, [target, indexBereit, modul, stand, fail])

	const pages = useMemo(
		() =>
			manifest && target
				? printPages(manifest.frames.filter((f) => f.gruppe === target.gruppe))
				: [],
		[manifest, target],
	)
	const layouts = useMemo(
		() => new Map(manifest ? layoutFrames(manifest).map((l) => [l.frame.id, l]) : []),
		[manifest],
	)

	// Fehler, die schon vor jeder Verbindung feststehen (ohne gültiges session-Cookie: „Board-Zugriff abgewiesen“)
	const setupError = !target
		? t(
				'Invalid path, expected /neu/druck/<roomId>/<gruppe>',
				'Ungültiger Pfad, erwartet /neu/druck/<roomId>/<gruppe>',
			)
		: manifest && pages.length === 0
			? t(`No slides in the group ${target.gruppe}`, `Keine Folien in der Gruppe ${target.gruppe}`)
			: null
	const shown: PrintStatus = setupError ? { state: 'error', text: setupError } : status

	// Verbindung: lesend mit dem eigenen Konto (Raum aus der URL, Modul aus ?modul=); Arbeitsdokument der aktuellen
	// Generation. Token je Verbindungsaufbau über GET /auth/ws-token (das session-Cookie ist HttpOnly).
	useEffect(() => {
		if (!manifest || !target || pages.length === 0) return
		const connection = connectBoard({
			url: boardWsUrl(),
			token: fetchWsToken,
			courseId: target.roomId,
			modul,
			presence: false,
		})
		const board = new BoardEditor({ frames: manifest.frames, pageId: manifest.page.id })
		board.setReadOnly(true)
		const unbind = bindConnection(board, connection)
		const controller = new TextEditController(connection.kurs.slideTexts)
		let alive = true
		// Bleibt es bei connecting/offline, endet die Seite mit Grund statt endlos zu laden; ein späterer Abgleich zählt
		// dann nicht mehr.
		const timeout = window.setTimeout(() => {
			if (!alive) return
			alive = false
			fail(
				t(
					`No connection to the board after ${PRINT_CONNECT_TIMEOUT_MS / 1000} s (status: ${connection.status.get()})`,
					`Keine Verbindung zum Board nach ${PRINT_CONNECT_TIMEOUT_MS / 1000} s (Status: ${connection.status.get()})`,
				),
			)
		}, PRINT_CONNECT_TIMEOUT_MS)
		const onStatus = (next: BoardStatus) => {
			if (!alive) return
			if (next === 'denied') {
				window.clearTimeout(timeout)
				fail(t('Access to the board refused', 'Board-Zugriff abgewiesen'))
			} else if (next === 'synced') {
				window.clearTimeout(timeout)
				setTexts(controller)
				setEditor(board)
			}
		}
		onStatus(connection.status.get())
		const unsubscribe = connection.status.subscribe(onStatus)
		return () => {
			alive = false
			window.clearTimeout(timeout)
			unsubscribe()
			unbind()
			setEditor(null)
			setTexts(null)
			controller.destroy()
			board.detach()
			board.dispose()
			connection.destroy()
		}
	}, [manifest, target, modul, pages.length, fail])

	// Fertig-Signal, sobald Folien, Bilder, PDF-Seiten und Schriften da sind.
	useEffect(() => {
		const root = rootRef.current
		if (!editor || !root) return
		const abort = new AbortController()
		waitForPrintAssets(root, pages.length, { signal: abort.signal }).then(
			() => {
				const seiten = root.querySelectorAll('.druck-seite').length
				setStatus({
					state: 'ready',
					text: t(`${seiten} ${seiten === 1 ? 'page' : 'pages'}`, `${seiten} Seiten`),
				})
			},
			(e: unknown) => {
				if (!abort.signal.aborted) fail(e instanceof Error ? e.message : String(e))
			},
		)
		return () => abort.abort()
	}, [editor, pages.length, fail])

	// Aus dem Menü geöffnet: Titel = Vorschlag für den Dateinamen, der Druckdialog kommt von selbst, sobald alles da ist
	useEffect(() => {
		if (!druckdialog || !manifest || !target) return
		document.title = `${manifest.page.name} - ${gruppenName(target.gruppe, manifest.gruppenNamen)}`
	}, [druckdialog, manifest, target])
	useEffect(() => {
		if (druckdialog && shown.state === 'ready') window.print()
	}, [druckdialog, shown.state])

	return (
		<div className="druck-root" ref={rootRef}>
			<style>{pageRules(pages)}</style>
			{druckdialog && (
				<div className="druck-leiste" role="status">
					{shown.state === 'ready' ? (
						<>
							<span>
								{t(
									'In the print dialog choose “Save as PDF”.',
									'Wähle im Druckdialog „Als PDF speichern“.',
								)}
							</span>
							<button type="button" onClick={() => window.print()}>
								{t('Open the print dialog', 'Druckdialog öffnen')}
							</button>
						</>
					) : (
						<span>
							{shown.state === 'error'
								? shown.text
								: t('The pages are being prepared …', 'Die Seiten werden vorbereitet …')}
						</span>
					)}
				</div>
			)}
			<div className="druck-status" data-testid="druck-status" data-state={shown.state}>
				{shown.text}
			</div>
			{editor && (
				<BoardEditorProvider editor={editor}>
					<TextEditContext.Provider value={texts}>
						{/* Datei-Karten und Videos erscheinen als Karte mit Name und Art, ohne Link, Vorschau und Player */}
						<DruckModus.Provider value>
							{pages.map((page) => {
								const layout = layouts.get(page.frame.id)
								return layout ? (
									<PrintFrame key={page.frame.id} page={page} layout={layout} />
								) : null
							})}
							{manifest && target && (
								<FreePages
									frames={manifest.frames}
									gruppe={target.gruppe}
									gruppenNamen={manifest.gruppenNamen}
								/>
							)}
						</DruckModus.Provider>
					</TextEditContext.Provider>
				</BoardEditorProvider>
			)}
		</div>
	)
}

function PrintFrame({ page, layout }: { page: PrintPageLayout; layout: FrameLayout }) {
	const { frame, width, height, scale, pageName } = page
	return (
		<section
			className="druck-seite"
			data-druck-frame={frame.id}
			style={{ width, height, page: pageName }}
		>
			{/* zoom statt transform: Das Layout selbst passt auf die Seite, sonst verteilt der Seitenumbruch die
			    unskalierten Boxen auf weitere (leere) Seiten. */}
			<div className="druck-frame" style={{ zoom: scale, width: frame.w, height: frame.h }}>
				<div className="druck-welt" style={{ left: -frame.x, top: -frame.y }}>
					<FrameView layout={layout} lod="html" onOpenDoc={noop} />
					<ShapesLayer frameIds={[frame.id]} area={null} />
				</div>
			</div>
		</section>
	)
}

const NO_FRAMES: readonly string[] = []

/** Freie Shapes der Seite: ohne bekannten Frame als Eltern (wie in `ShapesLayer`), mit Rahmen auf der Seite. */
function freeShapes(editor: BoardEditor): FreeShape[] {
	const free: FreeShape[] = []
	for (const shape of editor.getPageShapes()) {
		if (shape.parentId && getFrame(editor.frames, shape.parentId)) continue
		free.push({ id: shape.id, box: boundsOf(editor, shape) })
	}
	return free
}

/** Rahmen auf der Seite; ist er nicht berechenbar (kaputte Daten), die Position als Punkt. */
function boundsOf(editor: BoardEditor, shape: AnyShape): Box {
	try {
		return editor.getPageBounds(shape)
	} catch {
		const at = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
		return { x: at(shape.x), y: at(shape.y), w: 0, h: 0 }
	}
}

/** Zusatzseiten „Freie Fläche“ der Gruppe am Ende des PDFs; ohne freie Shapes nichts. */
function FreePages({
	frames,
	gruppe,
	gruppenNamen,
}: {
	frames: readonly ContentFrame[]
	gruppe: string
	gruppenNamen?: Readonly<Record<string, string>>
}) {
	const editor = useBoard()
	useShapesVersion()
	const pages = freePages(freeShapes(editor), frames, gruppe)
	if (pages.length === 0) return null
	return (
		<>
			<style>{pageRules(pages)}</style>
			{pages.map((page) => (
				<FreePage key={page.key} page={page} gruppenNamen={gruppenNamen} />
			))}
		</>
	)
}

/**
 * Eine Seite „Freie Fläche“: Kopfzeile mit Gruppe und nächster Folie, darunter der Ausschnitt `view` mit genau den
 * Shapes der Seite (`freeIds`; andere freie Shapes im Ausschnitt stehen auf ihrer eigenen Seite).
 */
function FreePage({
	page,
	gruppenNamen,
}: {
	page: FreePageLayout
	gruppenNamen?: Readonly<Record<string, string>>
}) {
	const { view, scale, width, height, pageName } = page
	const ids = new Set(page.ids)
	const nummer =
		page.anzahl > 1
			? t(` ${page.nummer} of ${page.anzahl}`, ` ${page.nummer} von ${page.anzahl}`)
			: ''
	return (
		<section
			className="druck-seite druck-frei"
			data-druck-frei={page.key}
			style={{ width, height, page: pageName }}
		>
			<header
				className="druck-frei-kopf"
				style={{ left: FREE_PAGE_PADDING, right: FREE_PAGE_PADDING, height: FREE_PAGE_HEADER }}
			>
				<h2 className="druck-frei-titel">
					{gruppenName(page.gruppe, gruppenNamen)} · {t('Free area', 'Freie Fläche')}
					{nummer}
				</h2>
				<p className="druck-frei-ort">
					{t(
						`outside the slides, next slide: “${page.frame.titel}”`,
						`außerhalb der Folien, nächste Folie: „${page.frame.titel}“`,
					)}
				</p>
			</header>
			<div
				className="druck-frei-flaeche"
				style={{ left: FREE_PAGE_PADDING, top: FREE_PAGE_HEADER, ...FREE_CONTENT }}
			>
				<div className="druck-frame" style={{ zoom: scale, width: view.w, height: view.h }}>
					<div className="druck-welt" style={{ left: -view.x, top: -view.y }}>
						<ShapesLayer frameIds={NO_FRAMES} area={view} freeIds={ids} />
					</div>
				</div>
			</div>
		</section>
	)
}
