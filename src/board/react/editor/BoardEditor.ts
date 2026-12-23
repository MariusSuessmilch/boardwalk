import { t } from '../../../i18n'
import type { Editor as TipTapEditor } from '@tiptap/core'
import * as Y from 'yjs'
import {
	BoardStore,
	BoardUndo,
	boxContainsPoint,
	boxesIntersect,
	boxCenter,
	createShapeId,
	getArrowTerminals,
	getFrame,
	getFrameAt,
	getParentOrigin,
	getShapePageBounds,
	getShapePagePosition,
	getTopShapeAt,
	hitTestShape,
	getViewportPageBounds,
	indexForNew,
	indicesForNew,
	LocalOrigin,
	pageToScreen,
	screenToPage,
	unbindArrows,
	unionBoxes,
	updateParents,
	type LostText,
} from '../../core'
import type {
	AnyShape,
	BoardShape,
	Box,
	ColorName,
	FillStyle,
	FrameBox,
	GeometryContext,
	RichText,
	ShapeMeta,
	ShapeOf,
	ShapePatch,
	ShapePropsMap,
	ShapeType,
	SizeName,
	SnapLine,
	Vec,
} from '../../core'
import {
	pruneLaserPoints,
	type BoardIdentity,
	type LaserPoint,
	type Presence,
	type PresenceUser,
} from '../../sync'
import { CameraController } from '../camera-controller'
import { getShapeDef } from '../shapes/defs'
import { createNote, DEFAULT_NOTE_COLOR } from '../shapes/note'
import { createNotePad, pullNote } from '../shapes/note-pad'
import {
	clipboardBounds,
	parseClipboard,
	serializeClipboard,
	toClipboardShapes,
	uniqueRefs,
	type ClipboardShape,
} from './clipboard'
import {
	DUPLICATE_OFFSET_PX,
	EDIT_LOCK_IDLE_MS,
	GESTURE_SYNC_MS,
	HIT_TOLERANCE_PX,
	NUDGE_PX,
	NUDGE_SHIFT_FACTOR,
	TEXT_COMMIT_MS,
} from './constants'
import { defaultTools } from './tools'
import type {
	BoardPointerEvent,
	EditorState,
	KeyInput,
	PointerInput,
	Tool,
	ToolFactory,
} from './types'

export interface BoardEditorOptions {
	/** Content-Frames der Seite (aus dem Manifest), statisch */
	frames: readonly FrameBox[]
	pageId: string
	camera?: CameraController
	/** Arbeitsinhalt; ohne Angabe ein lokaler Store bis `setDocument` */
	store?: BoardStore
	tools?: readonly ToolFactory[]
}

/** Stil für neue Shapes; das Stil-Panel setzt ihn (und zugleich den der Auswahl) über `setStyle`. */
export interface EditorStyles {
	color: ColorName
	size: SizeName
	fill: FillStyle
}

export type StyleKey = keyof EditorStyles

/** Neue Shape für `createShape`: Position auf der Seite, Typ und Props. */
export interface NewShape<T extends ShapeType = ShapeType> {
	type: T
	x: number
	y: number
	props: ShapePropsMap[T]
}

/**
 * Flüchtiger, nur lokaler Zustand, der sich pro Zeigerbewegung ändert und deshalb nicht über den Store läuft:
 * der Strich, der gerade gezeichnet wird, und die eigene Laser-Spur.
 */
export interface LiveState {
	draw: { id: string; points: readonly number[] } | null
	laser: readonly LaserPoint[]
}

/**
 * Laufende Textbearbeitung einer Shape (Bearbeitungssperre und Fangnetz, siehe `editingChanged`): `text` ist ihr Text
 * im Store (JSON), wie ich ihn zuletzt kannte; `props` sammelt meine Änderungen dieser Bearbeitung (`null` = keine).
 */
interface EditSession {
	id: string
	text: string
	props: Record<string, unknown> | null
	/** Sperre in der Presence gemeldet; nach EDIT_LOCK_IDLE_MS ohne Eingabe nicht mehr */
	locked: boolean
	idleTimer: ReturnType<typeof setTimeout> | null
	unsubscribe: () => void
}

const richTextKey = (shape: AnyShape | undefined): string =>
	JSON.stringify(shape && 'richText' in shape.props ? shape.props.richText : null)

/** Druckbares Zeichen (auch Alt-Kombinationen wie @ auf deutschen Tastaturen), keine Befehlstasten. */
function isPrintable(e: KeyInput): boolean {
	return !e.metaKey && !e.ctrlKey && [...e.key].length === 1
}

const ARROW_KEYS: Record<string, Vec> = {
	ArrowLeft: { x: -1, y: 0 },
	ArrowRight: { x: 1, y: 0 },
	ArrowUp: { x: 0, y: -1 },
	ArrowDown: { x: 0, y: 1 },
}

/**
 * Editor-Zustand des eigenen Boards, ohne React: Store (Arbeitsinhalt), Frames, Kamera, Werkzeuge, Auswahl,
 * Bearbeitung, Hover. React liest den UI-Zustand über `subscribe`/`state` (useSyncExternalStore) und den
 * Arbeitsinhalt über `subscribeShapes`/`getShapesVersion`.
 *
 * Undo: Jede Benutzeraktion beginnt mit `history.markStop()`; alles bis zur nächsten Aktion ist ein Schritt.
 */
export class BoardEditor {
	readonly camera: CameraController
	readonly frames: readonly FrameBox[]
	readonly pageId: string
	/** Gemessene Texthöhen (Text-Shapes, Etappe 5) für den Treffer-Test */
	readonly textHeights = new Map<string, number>()
	readonly styles: EditorStyles = { color: DEFAULT_NOTE_COLOR, size: 'm', fill: 'none' }
	store!: BoardStore
	history!: BoardUndo
	/** Eigene Identität vom Server (whoami); Autor neuer Shapes */
	me: BoardIdentity | null = null
	/** Zuletzt kopierte Auswahl (Rückfall, wenn die Zwischenablage nicht lesbar ist) */
	clipboard: string | null = null
	/** Letzter Zeigerpunkt auf der Seite (Ziel beim Einfügen) */
	lastPagePoint: Vec | null = null
	/** TipTap-Editor der laufenden Textbearbeitung. Einhängestelle für die Text-Toolbar (Etappe 5). */
	textEditor: TipTapEditor | null = null

	private ctx!: GeometryContext
	private presenceRef: Presence | null = null
	private readonly tools = new Map<string, Tool>()
	private current: EditorState = {
		toolId: 'select',
		selectedIds: [],
		selectedFrameIds: [],
		hoveredId: null,
		editingId: null,
		brush: null,
		snapLines: [],
		cursor: null,
		readOnly: false,
		erasingIds: [],
		emoji: null,
	}
	private readonly listeners = new Set<() => void>()
	private readonly liveListeners = new Set<() => void>()
	private live: LiveState = { draw: null, laser: [] }
	/** Getippt, bevor der Texteditor der Bearbeitung bereit war; wird beim Melden des Editors eingefügt. */
	private pendingText = ''
	private heightsBump = false
	/** Frames, deren Shapes nicht bedienbar sind (Teilnehmer: ausgeblendete Folien) */
	private blockedFrames: ReadonlySet<string> = new Set()
	private readonly shapeListeners = new Set<() => void>()
	/** Folie, die ein einfacher Klick ausgewählt hat; `null` bei jeder anderen Folienauswahl */
	private clickedFrameId: string | null = null
	private readonly frameDoubleClickListeners = new Set<(frameId: string) => void>()
	private shapesVersion = 0
	private unsubscribeStore: (() => void) | null = null
	private pendingEdit: { id: string; patch: ShapePatch } | null = null
	private editTimer: ReturnType<typeof setTimeout> | null = null
	private editSession: EditSession | null = null
	private readonly noticeListeners = new Set<(text: string) => void>()
	/** Stand der laufenden Geste je Shape (siehe `setPreview`) und die daraus gebauten Shapes */
	private preview = new Map<string, ShapePatch>()
	private readonly previewShapes = new Map<
		string,
		{ base: AnyShape; patch: ShapePatch; shape: AnyShape }
	>()
	private previewTimer: ReturnType<typeof setTimeout> | null = null

	constructor(options: BoardEditorOptions) {
		this.frames = options.frames
		this.pageId = options.pageId
		this.camera = options.camera ?? new CameraController()
		this.setStore(options.store ?? new BoardStore(new Y.Doc()))
		for (const factory of options.tools ?? defaultTools) {
			const tool = factory(this)
			this.tools.set(tool.id, tool)
		}
		this.tool.onEnter?.()
	}

	// --- Zustand ------------------------------------------------------------------

	get state(): EditorState {
		return this.current
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/** Meldet jede Änderung am Arbeitsinhalt (lokal und fremd) und den Wechsel des Stores. */
	subscribeShapes = (listener: () => void): (() => void) => {
		this.shapeListeners.add(listener)
		return () => this.shapeListeners.delete(listener)
	}

	getShapesVersion = (): number => this.shapesVersion

	get presence(): Presence | null {
		return this.presenceRef
	}

	/** Flüchtiger Zustand (laufender Strich, eigene Laser-Spur), für useSyncExternalStore. */
	subscribeLive = (listener: () => void): (() => void) => {
		this.liveListeners.add(listener)
		return () => this.liveListeners.delete(listener)
	}

	getLive = (): LiveState => this.live

	private setLive(patch: Partial<LiveState>) {
		this.live = { ...this.live, ...patch }
		for (const listener of this.liveListeners) listener()
	}

	private setState(patch: Partial<EditorState>) {
		const prev = this.current
		const keys = Object.keys(patch) as (keyof EditorState)[]
		if (keys.every((k) => prev[k] === patch[k])) return
		this.current = { ...prev, ...patch }
		if (this.current.editingId !== prev.editingId) this.editingChanged()
		this.notify()
	}

	/** Meldet eine Änderung außerhalb von `state` (Stil, Identität, Presence, Texteditor) an die UI. */
	private notify() {
		for (const listener of this.listeners) listener()
	}

	// --- Dokument und Verbindung -------------------------------------------------------

	/**
	 * Hängt einen anderen Arbeitsinhalt ein (Verbindung, Reset, `full`); Auswahl und Undo beginnen neu. Die laufende
	 * Eingabe geht vorher noch in den alten Store, nicht verloren: Verwirft die Verbindung ihn (Reset, `full`), liest sie
	 * danach die nicht bestätigten Texte daraus für ihre Meldung (`subscribeLoss`, sync/connection.ts).
	 */
	setStore(store: BoardStore) {
		this.flushEdit()
		this.discardPreview()
		this.unsubscribeStore?.()
		this.history?.destroy()
		this.store = store
		this.history = new BoardUndo(store)
		// Geometrie (Pfeil-Ziele) sieht den Stand laufender Gesten.
		this.ctx = {
			frames: this.frames,
			shapes: { get: (id) => this.getShape(id) },
			textHeights: this.textHeights,
		}
		const offChange = store.subscribe(this.handleStoreChange)
		const offLost = store.subscribeLostText((lost) => this.keepLostText(lost))
		this.unsubscribeStore = () => {
			offChange()
			offLost()
		}
		this.textEditor = null
		this.pendingText = ''
		if (this.live.draw) this.setLive({ draw: null })
		const { selectedIds, selectedFrameIds, editingId, hoveredId, erasingIds } = this.current
		if (
			selectedIds.length ||
			selectedFrameIds.length ||
			editingId ||
			hoveredId ||
			erasingIds.length
		) {
			this.setState({
				selectedIds: [],
				selectedFrameIds: [],
				editingId: null,
				hoveredId: null,
				erasingIds: [],
			})
		}
		this.bumpShapes()
	}

	/** Trennt vom synchronisierten Dokument: lokaler, leerer Arbeitsinhalt ohne Presence. */
	detach() {
		this.setPresence(null)
		this.setStore(new BoardStore(new Y.Doc()))
	}

	setPresence(presence: Presence | null) {
		if (this.presenceRef !== presence) this.presenceRef?.setEditing(null)
		this.presenceRef = presence
		presence?.setPageId(this.pageId)
		presence?.setEditing(this.editSession?.locked ? this.editSession.id : null)
		if (presence && this.camera.viewport.w > 0) {
			presence.setViewport(getViewportPageBounds(this.camera.camera, this.camera.viewport))
		}
		this.notify()
	}

	setMe(me: BoardIdentity | null) {
		this.me = me
		// Laser & Co.: Werkzeug ohne Berechtigung (z. B. Rolle geändert) verlassen.
		if (this.tool.staffOnly && !this.isStaff()) this.setTool('select')
		if (!this.isStaff()) this.selectFrames([])
		this.notify()
	}

	/** Schreibschutz (z. B. Server hat abgewiesen): nur Ansehen, Auswählen und Verschieben des Bildes. */
	setReadOnly(readOnly: boolean) {
		if (readOnly) {
			this.stopEditing()
			if (this.tool.edits) this.setTool('select')
		}
		this.setState({ readOnly })
	}

	isStaff(): boolean {
		return this.me?.role === 'trainer' || this.me?.role === 'freelancer'
	}

	/**
	 * Aus einem React-Effekt: Bildausschnitt an die Presence, gedrosselte Texteingabe beim Verlassen der Seite
	 * schreiben; gibt das Aufräumen zurück.
	 */
	mount(): () => void {
		const unsubscribe = this.camera.subscribe((camera, viewport) => {
			this.presenceRef?.setViewport(getViewportPageBounds(camera, viewport))
		})
		// Tab schließen, neu laden, in den Hintergrund: gedrosselte Texteingabe sofort schreiben (sonst verloren).
		const flush = () => this.flushEdit()
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') this.flushEdit()
		}
		window.addEventListener('pagehide', flush)
		document.addEventListener('visibilitychange', onVisibility)
		return () => {
			window.removeEventListener('pagehide', flush)
			document.removeEventListener('visibilitychange', onVisibility)
			unsubscribe()
			this.flushEdit()
		}
	}

	dispose() {
		this.flushEdit()
		this.endEditSession()
		this.presenceRef?.setEditing(null)
		this.discardPreview()
		this.unsubscribeStore?.()
		this.history.destroy()
		this.camera.dispose()
		this.listeners.clear()
		this.shapeListeners.clear()
		this.liveListeners.clear()
	}

	private bumpShapes() {
		this.shapesVersion++
		for (const listener of this.shapeListeners) listener()
	}

	private handleStoreChange = () => {
		const { store } = this
		const { selectedIds, editingId, hoveredId } = this.current
		const patch: Partial<EditorState> = {}
		// Fremd gelöschte (oder in eine gesperrte Folie geschobene) Shapes fallen aus Auswahl, Bearbeitung und Hover.
		const usable = (id: string) => store.get(id) !== undefined && !this.isBlockedId(id)
		if (selectedIds.some((id) => !usable(id))) {
			patch.selectedIds = selectedIds.filter(usable)
		}
		if (editingId && !store.get(editingId)) {
			this.pendingEdit = null
			this.textEditor = null
			patch.editingId = null
		}
		if (hoveredId && !store.get(hoveredId)) patch.hoveredId = null
		const { erasingIds } = this.current
		if (erasingIds.some((id) => !store.get(id))) {
			patch.erasingIds = erasingIds.filter((id) => store.get(id))
		}
		this.setState(patch)
		this.bumpShapes()
	}

	// --- Kamera und Geometrie ----------------------------------------------------------

	get zoom(): number {
		return this.camera.camera.z
	}

	screenToPage(point: Vec): Vec {
		return screenToPage(this.camera.camera, point)
	}

	pageToScreen(point: Vec): Vec {
		return pageToScreen(this.camera.camera, point)
	}

	getViewportPageBounds(): Box {
		return getViewportPageBounds(this.camera.camera, this.camera.viewport)
	}

	/** Shapes der Seite in Zeichenreihenfolge (mit dem Stand laufender Gesten). */
	getPageShapes(): AnyShape[] {
		const shapes = this.store.getByPage(this.pageId)
		return this.preview.size > 0 ? shapes.map((s) => this.withPreview(s)) : shapes
	}

	/** Shape mit dem Stand einer laufenden Geste; `store.get` liefert den gespeicherten. */
	getShape(id: string): AnyShape | undefined {
		const shape = this.store.get(id)
		return shape && this.preview.size > 0 ? this.withPreview(shape) : shape
	}

	getPageBounds(shape: AnyShape): Box {
		return getShapePageBounds(shape, this.ctx)
	}

	getSelectedShapes(): AnyShape[] {
		return this.current.selectedIds
			.map((id) => this.getShape(id))
			.filter((s): s is AnyShape => s !== undefined)
	}

	getSelectionBounds(): Box | undefined {
		return unionBoxes(this.getSelectedShapes().map((s) => this.getPageBounds(s)))
	}

	/** Enden eines Pfeils in Seitenkoordinaten (gebundene Enden aus den Ziel-Shapes). */
	getArrowTerminals(arrow: ShapeOf<'arrow'>): { start: Vec; end: Vec } {
		return getArrowTerminals(arrow, this.ctx)
	}

	/**
	 * Gemessene Höhe einer Text-Shape (Seiten-Einheiten) für Treffer-Test und Auswahl. Mehrere Messungen in
	 * einem Durchlauf lösen nur ein Neuzeichnen aus.
	 */
	setTextHeight(id: string, h: number) {
		if (!(h > 0) || this.textHeights.get(id) === h) return
		this.textHeights.set(id, h)
		if (this.heightsBump) return
		this.heightsBump = true
		queueMicrotask(() => {
			this.heightsBump = false
			this.bumpShapes()
		})
	}

	// --- Gesperrte Frames ------------------------------------------------------------------

	/**
	 * Frames, deren Shapes weder auswählbar noch bearbeitbar oder löschbar sind (Treffer-Test, Auswahlrahmen,
	 * Radierer, Tastatur über die Auswahl). Für Teilnehmer die ausgeblendeten Folien; Staff bekommt eine leere Menge.
	 */
	setBlockedFrameIds(ids: Iterable<string>) {
		const next = new Set(ids)
		const prev = this.blockedFrames
		if (next.size === prev.size && [...next].every((id) => prev.has(id))) return
		this.blockedFrames = next
		const { selectedIds, editingId, hoveredId, erasingIds } = this.current
		if (editingId && this.isBlockedId(editingId)) this.stopEditing()
		const keep = (list: readonly string[]) => {
			const kept = list.filter((id) => !this.isBlockedId(id))
			return kept.length === list.length ? list : kept
		}
		this.setState({
			selectedIds: keep(selectedIds),
			erasingIds: keep(erasingIds),
			hoveredId: hoveredId && this.isBlockedId(hoveredId) ? null : hoveredId,
		})
		this.notify()
	}

	/** Liegt die Shape in einem gesperrten Frame? */
	isBlocked(shape: AnyShape): boolean {
		return shape.parentId !== null && this.blockedFrames.has(shape.parentId)
	}

	private isBlockedId(id: string): boolean {
		const shape = this.store.get(id)
		return shape !== undefined && this.isBlocked(shape)
	}

	/** Shapes der Seite, die bedient werden dürfen (ohne die in gesperrten Frames). */
	private getUsableShapes(): AnyShape[] {
		const shapes = this.getPageShapes()
		return this.blockedFrames.size > 0 ? shapes.filter((s) => !this.isBlocked(s)) : shapes
	}

	/**
	 * Rahmen-Zuordnung nach eigenen Aktionen (wie `updateParents`): Gesperrte Frames sind kein Ziel, eine Shape mit
	 * der Mitte darüber bleibt frei auf der Seite (sonst wäre sie dort unbedienbar). Shapes, die schon in einem
	 * gesperrten Frame liegen, bleiben, wo sie sind. Ohne gesperrte Frames (Staff) gilt `updateParents` unverändert.
	 */
	assignParents(ids: Iterable<string>) {
		if (this.blockedFrames.size === 0) {
			updateParents(this.store, ids, this.frames)
			return
		}
		const targets = this.frames.filter((f) => !this.blockedFrames.has(f.id))
		this.store.transact(() => {
			for (const id of ids) {
				const shape = this.store.get(id)
				if (!shape || this.isBlocked(shape)) continue
				const frame = getFrameAt(targets, boxCenter(this.getPageBounds(shape)))
				const parentId = frame?.id ?? null
				if (parentId === shape.parentId) continue
				const page = getShapePagePosition(shape, this.frames)
				this.store.update(id, {
					parentId,
					x: page.x - (frame?.x ?? 0),
					y: page.y - (frame?.y ?? 0),
				})
			}
		})
	}

	/**
	 * Eltern-Frame und Koordinaten für eine Shape, die auf der Seite bei `page` liegen soll, ohne zu schreiben
	 * (Zuordnung wie `assignParents`: Frame unter dem Mittelpunkt, gesperrte Frames sind kein Ziel). Für Gesten, die
	 * ihre Shapes in der Vorschau bewegen.
	 */
	placeAt(shape: AnyShape, page: Vec): { parentId: string | null; x: number; y: number } {
		if (this.isBlocked(shape)) {
			const origin = getParentOrigin(shape.parentId, this.frames)
			return { parentId: shape.parentId, x: page.x - origin.x, y: page.y - origin.y }
		}
		const free = { ...shape, parentId: null, x: page.x, y: page.y } as AnyShape
		const targets =
			this.blockedFrames.size === 0
				? this.frames
				: this.frames.filter((f) => !this.blockedFrames.has(f.id))
		const frame = getFrameAt(targets, boxCenter(this.getPageBounds(free)))
		return { parentId: frame?.id ?? null, x: page.x - (frame?.x ?? 0), y: page.y - (frame?.y ?? 0) }
	}

	/** Liegt der Punkt im sichtbaren Teil der Shape (Kinder werden am Frame abgeschnitten)? */
	private visibleAt(shape: AnyShape, point: Vec): boolean {
		if (!shape.parentId) return true
		const frame = getFrame(this.frames, shape.parentId)
		return !frame || boxContainsPoint(frame, point)
	}

	/** Oberste Shape am Seitenpunkt (Frames und Folien zählen nie). */
	getShapeAt(point: Vec): AnyShape | undefined {
		const candidates = this.getUsableShapes().filter((s) => this.visibleAt(s, point))
		return getTopShapeAt(candidates, point, this.ctx, HIT_TOLERANCE_PX / this.zoom)
	}

	/**
	 * Alle Shapes am Seitenpunkt, sichtbarer Teil (für den Radierer). `hollow: false`: Das Innere ungefüllter Formen
	 * zählt nicht, nur ihr Rand.
	 */
	getShapesAt(point: Vec, { hollow = true }: { hollow?: boolean } = {}): AnyShape[] {
		const tolerance = HIT_TOLERANCE_PX / this.zoom
		return this.getUsableShapes().filter(
			(s) => this.visibleAt(s, point) && hitTestShape(s, point, this.ctx, tolerance, { hollow }),
		)
	}

	/** Shapes, deren Rahmen die Box schneidet (Auswahlrahmen). */
	getShapeIdsInBox(box: Box): string[] {
		return this.getUsableShapes()
			.filter((s) => boxesIntersect(this.getPageBounds(s), box))
			.map((s) => s.id)
	}

	// --- Werkzeuge ---------------------------------------------------------------------

	get tool(): Tool {
		return this.tools.get(this.current.toolId)!
	}

	getTools(): Tool[] {
		return [...this.tools.values()]
	}

	getTool(id: string): Tool | undefined {
		return this.tools.get(id)
	}

	setTool(id: string) {
		const next = this.tools.get(id)
		if (!next || id === this.current.toolId) return
		if (next.edits && this.current.readOnly) return
		if (next.staffOnly && !this.isStaff()) return
		this.stopEditing()
		this.tool.onExit?.()
		this.setState({
			toolId: id,
			cursor: null,
			hoveredId: null,
			brush: null,
			snapLines: [],
			emoji: null,
		})
		next.onEnter?.()
	}

	/**
	 * Platzier-Modus für ein Emoji (Werkzeug `emoji`): Es folgt als Vorschau dem Zeiger, der nächste Klick oder Tipp
	 * aufs Board setzt es dort. Esc, ein anderes Werkzeug oder Schreibschutz brechen ab (`setTool`).
	 */
	startEmoji(emoji: string) {
		this.setTool('emoji')
		if (this.current.toolId === 'emoji') this.setState({ emoji })
	}

	setCursor(cursor: string | null) {
		this.setState({ cursor })
	}

	setHovered(id: string | null) {
		this.setState({ hoveredId: id })
	}

	setBrush(brush: Box | null) {
		this.setState({ brush })
	}

	/** Shapes, die der Radierer löschen wird (blass dargestellt). */
	setErasing(ids: readonly string[]) {
		const prev = this.current.erasingIds
		if (ids.length === prev.length && ids.every((id, i) => id === prev[i])) return
		this.setState({ erasingIds: ids })
	}

	setSnapLines(lines: readonly SnapLine[]) {
		if (lines.length === 0 && this.current.snapLines.length === 0) return
		this.setState({ snapLines: lines })
	}

	// --- Eingaben ----------------------------------------------------------------------

	private toEvent(input: PointerInput): BoardPointerEvent {
		return { ...input, pagePoint: this.screenToPage(input.point) }
	}

	pointerDown(input: PointerInput) {
		const e = this.toEvent(input)
		this.lastPagePoint = e.pagePoint
		// Ein Klick außerhalb der bearbeiteten Shape beendet die Bearbeitung (der Aufrufer filtert Klicks hinein).
		this.stopEditing()
		this.tool.onPointerDown?.(e)
	}

	pointerMove(input: PointerInput) {
		const e = this.toEvent(input)
		this.lastPagePoint = e.pagePoint
		this.presenceRef?.setCursor(e.pagePoint)
		this.tool.onPointerMove?.(e)
	}

	pointerUp(input: PointerInput) {
		this.tool.onPointerUp?.(this.toEvent(input))
	}

	pointerLeave() {
		this.presenceRef?.setCursor(null)
		this.setHovered(null)
	}

	doubleClick(input: PointerInput) {
		this.tool.onDoubleClick?.(this.toEvent(input))
	}

	/** Doppelklick auf eine freie Stelle einer Folie (Auswahl-Werkzeug): die Seite macht sie zur aktuellen Folie. */
	subscribeFrameDoubleClick = (listener: (frameId: string) => void): (() => void) => {
		this.frameDoubleClickListeners.add(listener)
		return () => this.frameDoubleClickListeners.delete(listener)
	}

	frameDoubleClicked(frameId: string) {
		for (const listener of this.frameDoubleClickListeners) listener(frameId)
	}

	/** Zeiger abgebrochen (pointercancel, Fenster verloren). */
	cancel() {
		this.tool.onCancel?.()
	}

	/**
	 * Soll eine Berührung, die hier beginnt, ans Werkzeug gehen statt das Bild zu verschieben? (Ein Finger verschiebt
	 * sonst immer das Bild.) Z. B. Auswahl über einem Notizblock: Ziehen mit dem Finger zieht eine Notiz ab.
	 */
	claimsTouch(input: PointerInput): boolean {
		return this.tool.claimsTouch?.(this.toEvent(input)) ?? false
	}

	/** Tastendruck außerhalb von Textfeldern; `true` = behandelt (Standardaktion verhindern). */
	keyDown(e: KeyInput): boolean {
		if (this.current.editingId) {
			if (e.key === 'Escape') {
				this.stopEditing()
				return true
			}
			// Während einer Bearbeitung kommt ein Zeichen nur hier an, wenn der Texteditor (noch) keinen Fokus hat,
			// z. B. sofort nach dem Setzen einer Note: in den Editor geben statt verlieren.
			if (isPrintable(e)) {
				this.typeIntoEditing(e.key)
				return true
			}
			return false
		}
		if (this.tool.onKeyDown?.(e)) return true
		return this.handleShortcut(e)
	}

	private handleShortcut(e: KeyInput): boolean {
		const key = e.key.toLowerCase()
		if (e.metaKey || e.ctrlKey) {
			if (e.altKey) return false
			if (key === 'z') {
				if (e.shiftKey) this.redo()
				else this.undo()
				return true
			}
			if (key === 'y') {
				this.redo()
				return true
			}
			if (key === 'd') {
				this.duplicateSelected()
				return true
			}
			// c, x, v laufen über die Clipboard-Events (installClipboard).
			return false
		}
		if (e.altKey) return false
		const arrow = ARROW_KEYS[e.key]
		if (arrow) {
			const step = e.shiftKey ? NUDGE_PX * NUDGE_SHIFT_FACTOR : NUDGE_PX
			this.nudgeSelected({ x: arrow.x * step, y: arrow.y * step })
			return true
		}
		switch (e.key) {
			case 'Delete':
			case 'Backspace':
				this.deleteSelected()
				return true
			case 'Escape':
				if (this.current.toolId !== 'select') this.setTool('select')
				else this.selectNone()
				return true
			case 'Enter': {
				const [only, ...rest] = this.getSelectedShapes()
				if (!only || rest.length > 0 || !getShapeDef(only)?.editable) return false
				this.startEditing(only.id)
				return true
			}
		}
		if (e.shiftKey || e.repeat) return false
		for (const tool of this.tools.values()) {
			if (tool.shortcut === key) {
				// Nicht erlaubt (Laser für Teilnehmer, Schreibschutz): nicht behandelt
				this.setTool(tool.id)
				return this.current.toolId === tool.id
			}
		}
		return false
	}

	// --- Auswahl -----------------------------------------------------------------------

	select(ids: readonly string[]) {
		const unique = [...new Set(ids)].filter((id) => this.store.get(id) && !this.isBlockedId(id))
		const prev = this.current.selectedIds
		if (unique.length === prev.length && unique.every((id, i) => id === prev[i])) return
		this.setState({ selectedIds: unique })
	}

	/** Auswahl aufheben: Shapes und Folien. */
	selectNone() {
		this.clearShapeSelection()
		this.selectFrames([])
	}

	private clearShapeSelection() {
		if (this.current.selectedIds.length > 0) this.setState({ selectedIds: [] })
	}

	/** Folien auswählen (nur Staff; sonst immer leer). Rein lokal. */
	selectFrames(ids: readonly string[]) {
		this.clickedFrameId = null
		const known = new Set(this.frames.map((f) => f.id))
		const next = this.isStaff() ? [...new Set(ids)].filter((id) => known.has(id)) : []
		const prev = this.current.selectedFrameIds
		if (next.length === prev.length && next.every((id, i) => id === prev[i])) return
		this.setState({ selectedFrameIds: next })
	}

	/** Einfacher Klick auf eine Folie: nur sie ist ausgewählt, bis eine andere die aktuelle wird. */
	selectClickedFrame(id: string) {
		this.selectFrames([id])
		this.clickedFrameId = id
	}

	/**
	 * Eine Folie ist die aktuelle geworden (Navigation, Verschieben, Zoomen). War eine andere nur angeklickt, endet
	 * deren Auswahl: Sonst träfe das Auge eine Folie, die nicht mehr im Bild ist. Eine Auswahl mit Shift oder Rahmen
	 * bleibt, damit sich Folien über mehrere Bildausschnitte sammeln lassen.
	 */
	frameBecameCurrent(id: string) {
		if (this.clickedFrameId !== null && this.clickedFrameId !== id) this.selectFrames([])
	}

	// --- Stil ---------------------------------------------------------------------------

	/**
	 * Stil für neue Shapes setzen und auf die passenden ausgewählten Shapes anwenden (ein Undo-Schritt). Welche Shape
	 * welchen Stil hat, steht in ihrer Definition (`styles`).
	 */
	setStyle<K extends StyleKey>(key: K, value: EditorStyles[K]) {
		this.styles[key] = value
		const targets = this.getSelectedShapes().filter((s) => getShapeDef(s)?.styles.includes(key))
		if (this.canEdit() && targets.length > 0) {
			this.history.markStop()
			this.store.transact(() => {
				for (const s of targets) this.store.update(s.id, { props: { [key]: value } })
			})
		}
		this.notify()
	}

	// --- Aktionen ----------------------------------------------------------------------

	private author(): ShapeMeta {
		return this.me ? { authorId: this.me.userId, authorName: this.me.name } : {}
	}

	private canEdit(): boolean {
		return !this.current.readOnly
	}

	/** Rückgängig (Knopf und Cmd/Strg+Z); bei Schreibschutz nichts, der Server würde die Änderung verwerfen. */
	undo() {
		if (!this.canEdit()) return
		this.stopEditing()
		this.history.undo()
		this.history.markStop()
	}

	redo() {
		if (!this.canEdit()) return
		this.stopEditing()
		this.history.redo()
		this.history.markStop()
	}

	/** Neue Note mittig um den Seitenpunkt, oben auf dem Stapel, im Frame darunter; gibt die ID zurück. */
	createNote(center: Vec): string | null {
		if (!this.canEdit()) return null
		this.history.markStop()
		const note = createNote({
			id: createShapeId(),
			pageId: this.pageId,
			center,
			index: indexForNew(this.getPageShapes()),
			color: this.styles.color,
			size: this.styles.size,
			meta: this.author(),
		})
		this.store.transact(() => {
			this.store.create(note)
			this.assignParents([note.id])
		})
		this.select([note.id])
		return note.id
	}

	/** Neuer Notizblock (ohne Vorlage) mittig um den Seitenpunkt, oben auf dem Stapel, im Frame darunter; ausgewählt. */
	createNotePad(center: Vec): string | null {
		if (!this.canEdit()) return null
		this.history.markStop()
		const pad = createNotePad({
			id: createShapeId(),
			pageId: this.pageId,
			center,
			index: indexForNew(this.getPageShapes()),
			color: this.styles.color,
			size: this.styles.size,
			meta: this.author(),
		})
		this.store.transact(() => {
			this.store.create(pad)
			this.assignParents([pad.id])
		})
		this.select([pad.id])
		return pad.id
	}

	/**
	 * Zieht eine neue Note vom Notizblock ab: Farbe, Größe und Vorlage des Blocks, deckungsgleich auf ihm, oben auf dem
	 * Stapel, Autor = ich; danach ist sie ausgewählt. Der Block bleibt unverändert. Beginnt einen Undo-Schritt, zu dem
	 * das anschließende Verschieben gehört. Gibt die ID der Note zurück.
	 */
	pullFromPad(padId: string): string | null {
		const pad = this.getShape(padId)
		if (!this.canEdit() || pad?.type !== 'note-pad' || this.isBlocked(pad)) return null
		this.history.markStop()
		const note = pullNote(pad, {
			id: createShapeId(),
			index: indexForNew(this.getPageShapes()),
			at: getShapePagePosition(pad, this.frames),
			meta: this.author(),
		})
		this.store.transact(() => {
			this.store.create(note)
			this.assignParents([note.id])
		})
		this.select([note.id])
		return note.id
	}

	/**
	 * Neue Shape oben auf dem Stapel (Autor = ich), Position auf der Seite, danach Rahmen-Zuordnung. Gibt die ID
	 * zurück. `markStop: false`, wenn der Aufrufer den Undo-Schritt schon begonnen hat.
	 */
	createShape<T extends ShapeType>(
		input: NewShape<T>,
		{ markStop = true, select = true }: { markStop?: boolean; select?: boolean } = {},
	): string | null {
		if (!this.canEdit()) return null
		if (markStop) this.history.markStop()
		const shape = {
			id: createShapeId(),
			type: input.type,
			pageId: this.pageId,
			parentId: null,
			x: input.x,
			y: input.y,
			index: indexForNew(this.getPageShapes()),
			props: input.props,
			meta: this.author(),
		} as AnyShape
		this.store.transact(() => {
			this.store.create(shape)
			this.assignParents([shape.id])
		})
		if (select) this.select([shape.id])
		return shape.id
	}

	/** Änderung einer Shape als eigener Undo-Schritt (z. B. PDF blättern). */
	updateShape(id: string, patch: ShapePatch) {
		if (!this.canEdit() || !this.store.get(id) || this.isBlockedId(id)) return
		this.history.markStop()
		this.store.update(id, patch)
	}

	/**
	 * Löscht Shapes (ein Undo-Schritt); Pfeile an ihnen bleiben mit freiem Ende stehen. Was jemand anderes gerade
	 * bearbeitet, bleibt stehen (sonst wäre dessen Eingabe weg), mit Hinweis.
	 */
	deleteShapes(ids: readonly string[]) {
		if (!this.canEdit()) return
		ids = ids.filter((id) => !this.isBlockedId(id))
		const lock = ids.map((id) => this.getEditLock(id)).find((user) => user !== null)
		if (lock) {
			this.showNotice(
				t(
					`${lock.name || 'Someone else'} is editing this right now.`,
					`Wird gerade von ${lock.name || 'jemand anderem'} bearbeitet.`,
				),
			)
			ids = ids.filter((id) => !this.getEditLock(id))
		}
		if (ids.length === 0) return
		this.history.markStop()
		this.store.transact(() => {
			unbindArrows(this.store, ids, this.frames)
			this.store.delete(ids)
		})
	}

	deleteSelected() {
		const ids = this.current.selectedIds
		if (!this.canEdit() || ids.length === 0) return
		this.deleteShapes(ids)
		this.clearShapeSelection()
	}

	// --- Vorschau laufender Gesten ------------------------------------------------------

	/**
	 * Zwischenstand einer Geste (Verschieben, Skalieren, Aufspannen) je Shape; ersetzt den vorigen. Gilt sofort für
	 * Darstellung und Geometrie (`getShape`, `getPageShapes`), in den Store und damit zu den anderen geht er
	 * gedrosselt (GESTURE_SYNC_MS) statt bei jeder Zeigerbewegung. Abschluss: `commitPreview` oder `discardPreview`.
	 */
	setPreview(patches: ReadonlyMap<string, ShapePatch>) {
		this.preview = new Map(patches)
		this.previewTimer ??= setTimeout(() => {
			this.previewTimer = null
			this.writePreview()
		}, GESTURE_SYNC_MS)
		this.bumpShapes()
	}

	/** Endstand der Geste sofort schreiben (eine Transaktion) und die Vorschau beenden. */
	commitPreview() {
		this.writePreview()
		this.discardPreview()
	}

	/** Vorschau beenden, ohne den letzten Stand zu schreiben (z. B. verworfene Form). */
	discardPreview() {
		if (this.previewTimer) clearTimeout(this.previewTimer)
		this.previewTimer = null
		if (this.preview.size === 0) return
		this.preview = new Map()
		this.previewShapes.clear()
		this.bumpShapes()
	}

	private writePreview() {
		if (this.preview.size === 0) return
		const { store } = this
		store.transact(() => {
			for (const [id, patch] of this.preview) store.update(id, patch)
		})
	}

	/** Gespeicherte Shape mit dem Vorschau-Stand; dasselbe Objekt, solange sich beides nicht ändert (memo). */
	private withPreview(base: AnyShape): AnyShape {
		const patch = this.preview.get(base.id)
		if (!patch) return base
		const cached = this.previewShapes.get(base.id)
		if (cached && cached.base === base && cached.patch === patch) return cached.shape
		const shape = Object.freeze({
			...base,
			pageId: patch.pageId ?? base.pageId,
			parentId: patch.parentId !== undefined ? patch.parentId : base.parentId,
			x: patch.x ?? base.x,
			y: patch.y ?? base.y,
			index: patch.index ?? base.index,
			props: patch.props ? Object.freeze({ ...base.props, ...patch.props }) : base.props,
		}) as AnyShape
		this.previewShapes.set(base.id, { base, patch, shape })
		return shape
	}

	// --- Flüchtiges: Strich und Laser --------------------------------------------------

	/** Laufender Strich des Stifts (nur lokal, der Store bekommt die Punkte gedrosselt). */
	setLiveDraw(draw: LiveState['draw']) {
		this.setLive({ draw })
	}

	/** Eigener Laser-Punkt: an die Presence (für die anderen) und in die lokale Spur. */
	addLaserPoint(point: Vec) {
		this.presenceRef?.addLaserPoint(point)
		const now = Date.now()
		this.setLive({ laser: [...pruneLaserPoints(this.live.laser, now), { ...point, t: now }] })
	}

	/** Eigene Laser-Spur ohne abgelaufene Punkte (pro Bild aus der Darstellung). */
	pruneLaser(now = Date.now()) {
		if (this.live.laser.length === 0) return
		const points = pruneLaserPoints(this.live.laser, now)
		if (points.length !== this.live.laser.length) this.setLive({ laser: points })
	}

	duplicateSelected(): string[] {
		const shapes = this.getSelectedShapes()
		if (!this.canEdit() || shapes.length === 0) return []
		this.history.markStop()
		const offset = DUPLICATE_OFFSET_PX / this.zoom
		const ids = this.insertShapes(toClipboardShapes(shapes, this.ctx), { x: offset, y: offset })
		this.select(ids)
		return ids
	}

	/** Verschiebt die Auswahl um Bildschirm-px (Pfeiltasten). */
	nudgeSelected(delta: Vec) {
		const shapes = this.getSelectedShapes()
		if (!this.canEdit() || shapes.length === 0) return
		this.history.markStop()
		const dx = delta.x / this.zoom
		const dy = delta.y / this.zoom
		this.store.transact(() => {
			for (const s of shapes) this.store.update(s.id, { x: s.x + dx, y: s.y + dy })
			this.assignParents(shapes.map((s) => s.id))
		})
	}

	/** Auswahl als JSON für die Zwischenablage (merkt sie sich zusätzlich im Speicher). */
	copySelected(): string | null {
		const shapes = this.getSelectedShapes()
		if (shapes.length === 0) return null
		const json = serializeClipboard(toClipboardShapes(shapes, this.ctx))
		this.clipboard = json
		return json
	}

	cutSelected(): string | null {
		if (!this.canEdit()) return null
		const json = this.copySelected()
		if (json) this.deleteSelected()
		return json
	}

	/**
	 * Fügt Shapes aus der Zwischenablage ein: neue IDs, Autor = ich, oben auf dem Stapel, Mitte der Kopie am
	 * Zeiger (bzw. `at`, sonst Bildmitte), danach Rahmen-Zuordnung. Gibt die neuen IDs zurück.
	 */
	paste(text: string | null, at?: Vec): string[] {
		const shapes = parseClipboard(text)
		if (!shapes || !this.canEdit()) return []
		this.history.markStop()
		const bounds = clipboardBounds(shapes, this.pageId)!
		const target = at ?? this.lastPagePoint ?? boxCenter(this.getViewportPageBounds())
		const center = boxCenter(bounds)
		const ids = this.insertShapes(shapes, { x: target.x - center.x, y: target.y - center.y })
		this.select(ids)
		return ids
	}

	private insertShapes(shapes: readonly ClipboardShape[], offset: Vec): string[] {
		const ordered = [...shapes].sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0))
		const keys = indicesForNew(this.getPageShapes(), ordered.length)
		// Jede Shape bekommt eine eigene ID; Bindungen nur über eindeutige refs (fehlende/doppelte binden nichts).
		const newIds = ordered.map(() => createShapeId())
		const idMap = new Map([...uniqueRefs(ordered)].map(([ref, i]) => [ref, newIds[i]]))
		const author = this.author()
		const created = ordered.map((s, i): BoardShape => {
			const id = newIds[i]
			const meta: ShapeMeta = { ...s.meta }
			delete meta.authorId
			delete meta.authorName
			return {
				id,
				type: s.type,
				pageId: this.pageId,
				parentId: null,
				x: s.x + offset.x,
				y: s.y + offset.y,
				index: keys[i],
				props: remapBindings(s.props, idMap),
				meta: { ...meta, ...author },
			}
		})
		this.store.transact(() => {
			for (const shape of created) this.store.create(shape)
			this.assignParents(created.map((s) => s.id))
		})
		return created.map((s) => s.id)
	}

	// --- Textbearbeitung -------------------------------------------------------------

	/** Bearbeitet jemand anderes gerade den Text dieser Shape (Presence)? Dann ist sie für mich gesperrt. */
	getEditLock(id: string): PresenceUser | null {
		return this.presenceRef?.getPeers().find((p) => p.editing === id)?.user ?? null
	}

	/** Hinweise an die Person (z. B. gesperrte oder gleichzeitig geänderte Shape); die Oberfläche zeigt sie kurz an. */
	subscribeNotices = (listener: (text: string) => void): (() => void) => {
		this.noticeListeners.add(listener)
		return () => this.noticeListeners.delete(listener)
	}

	private showNotice(text: string) {
		for (const listener of this.noticeListeners) listener(text)
	}

	startEditing(id: string, { markStop = true }: { markStop?: boolean } = {}) {
		const shape = this.store.get(id)
		if (!this.canEdit() || !shape || !getShapeDef(shape)?.editable || this.isBlocked(shape)) return
		if (this.current.editingId === id) return
		const lock = this.getEditLock(id)
		if (lock) {
			this.showNotice(
				t(
					`${lock.name || 'Someone else'} is editing this right now.`,
					`Wird gerade von ${lock.name || 'jemand anderem'} bearbeitet.`,
				),
			)
			return
		}
		this.stopEditing()
		if (markStop) this.history.markStop()
		this.pendingText = ''
		this.setState({ editingId: id, selectedIds: [id], hoveredId: null })
	}

	/** Beendet die Bearbeitung. Leere Texte bleiben stehen (Platzhalter in der Darstellung, Mindestgröße). */
	stopEditing() {
		if (!this.current.editingId) return
		this.flushEdit()
		this.textEditor = null
		this.pendingText = ''
		this.setState({ editingId: null })
	}

	/** Text in die laufende Bearbeitung geben (am Cursor); ohne Editor bis zu dessen Meldung puffern. */
	typeIntoEditing(text: string) {
		if (!this.current.editingId) return
		const editor = this.textEditor
		if (!editor) {
			this.pendingText += text
			return
		}
		editor.commands.insertContent({ type: 'text', text })
		editor.view.focus()
	}

	/** Änderung der bearbeiteten Shape; geht gedrosselt (TEXT_COMMIT_MS) in den Store, beim Beenden sofort. */
	updateEditing(patch: ShapePatch) {
		const id = this.current.editingId
		if (!id) return
		const pending = this.pendingEdit?.id === id ? this.pendingEdit.patch : {}
		this.pendingEdit = {
			id,
			patch: { ...pending, ...patch, props: { ...pending.props, ...patch.props } },
		}
		if (!this.editTimer) this.editTimer = setTimeout(() => this.flushEdit(), TEXT_COMMIT_MS)
		const session = this.editSession
		if (session?.id === id) {
			if (patch.props) session.props = { ...session.props, ...patch.props }
			this.keepEditLock(session)
		}
	}

	flushEdit() {
		if (this.editTimer) clearTimeout(this.editTimer)
		this.editTimer = null
		const pending = this.pendingEdit
		this.pendingEdit = null
		if (pending) this.store.update(pending.id, pending.patch)
	}

	/**
	 * Aktueller Text der laufenden Bearbeitung: noch nicht geschriebene Eingabe, sonst der Stand im Store. Startinhalt
	 * eines neu eingehängten Texteditors (z. B. nachdem jemand die Shape in einen anderen Frame gezogen hat).
	 */
	getEditingRichText(): RichText | undefined {
		const id = this.current.editingId
		if (!id) return undefined
		const pending = this.pendingEdit?.id === id ? this.pendingEdit.patch.props : undefined
		if (pending && 'richText' in pending && pending.richText) return pending.richText
		const shape = this.store.get(id)
		return shape && 'richText' in shape.props ? shape.props.richText : undefined
	}

	/** Meldet den TipTap-Editor der laufenden Bearbeitung (Text-Toolbar, Emoji); fügt Vorab-Getipptes ein. */
	setTextEditor(editor: TipTapEditor | null) {
		if (this.textEditor === editor) return
		this.textEditor = editor
		if (editor && this.pendingText) {
			const text = this.pendingText
			this.pendingText = ''
			editor.commands.insertContent({ type: 'text', text })
		}
		this.notify()
	}

	// --- Bearbeitungssperre und Fangnetz ---------------------------------------------

	/**
	 * Bearbeitung betreten oder verlassen; jeder Weg (Beenden, Löschen von außen, Dokumentwechsel, Schreibschutz) führt
	 * über `setState`. Die Sperre geht an die Presence, solange ich bearbeite; das Fangnetz (`checkEditConflict`) hört
	 * auf Änderungen der Shape im Store. Tab zu oder Verbindung weg: Die Awareness entfernt die Sperre selbst.
	 */
	private editingChanged() {
		this.endEditSession()
		const id = this.current.editingId
		if (!id) {
			this.presenceRef?.setEditing(null)
			return
		}
		const session: EditSession = {
			id,
			text: richTextKey(this.store.get(id)),
			props: null,
			locked: false,
			idleTimer: null,
			unsubscribe: () => {},
		}
		session.unsubscribe = this.store.subscribe((ids, origin) => {
			if (ids.has(id) && this.editSession === session) this.checkEditConflict(session, origin)
		})
		this.editSession = session
		this.keepEditLock(session)
	}

	private endEditSession() {
		const session = this.editSession
		if (!session) return
		session.unsubscribe()
		if (session.idleTimer) clearTimeout(session.idleTimer)
		this.editSession = null
	}

	/** Sperre (wieder) melden; nach EDIT_LOCK_IDLE_MS ohne Eingabe gibt sie die laufende Bearbeitung frei. */
	private keepEditLock(session: EditSession) {
		if (session.idleTimer) clearTimeout(session.idleTimer)
		session.idleTimer = setTimeout(() => {
			session.idleTimer = null
			session.locked = false
			this.presenceRef?.setEditing(null)
		}, EDIT_LOCK_IDLE_MS)
		session.locked = true
		this.presenceRef?.setEditing(session.id)
	}

	/**
	 * Fangnetz: Hat jemand anderes den Text der Shape geändert, die ich gerade bearbeite (trotz Sperre, z. B. beide
	 * gleichzeitig begonnen), überschreibt keine Seite die andere still. Die Shape behält die fremde Fassung. Ohne
	 * eigene Änderung endet meine Bearbeitung (und die Auswahl, damit Tasten danach nichts löschen); sonst kommt meine
	 * Fassung als Kopie daneben, und ich schreibe dort weiter. In beiden Fällen gibt es einen Hinweis.
	 */
	private checkEditConflict(session: EditSession, origin: unknown) {
		const shape = this.store.get(session.id)
		const text = richTextKey(shape)
		if (text === session.text) return
		session.text = text
		// Eigenes Schreiben (flushEdit) ist kein Konflikt.
		if (origin instanceof LocalOrigin || !shape) return
		if (this.editTimer) clearTimeout(this.editTimer)
		this.editTimer = null
		this.pendingEdit = null
		const by = this.getEditLock(session.id)?.name
		if (!session.props) {
			this.stopEditing()
			this.clearShapeSelection()
			this.showNotice(
				by
					? t(`${by} is editing this right now.`, `Wird gerade von ${by} bearbeitet.`)
					: t(
							'Someone else just changed the text.',
							'Jemand anderes hat den Text gerade geändert.',
						),
			)
			return
		}
		this.forkEdit(shape, session.props)
		this.showNotice(
			t(
				`${by || 'Someone else'} changed the text at the same time. Your version is next to it as a copy.`,
				`${by || 'Jemand anderes'} hat den Text gleichzeitig geändert. Deine Fassung liegt als Kopie daneben.`,
			),
		)
	}

	/**
	 * Zwei Personen haben denselben Text geändert, ohne die Fassung der anderen zu sehen (eine war ohne Verbindung): Eine
	 * Fassung bleibt stehen, die andere kommt als Kopie daneben, statt still zu verschwinden. Das übernimmt das Gerät,
	 * dessen Fassung wegfiel; ist es nicht mehr da, nach kurzem Warten das andere. Bearbeite ich die Shape noch, legt
	 * `checkEditConflict` meine Fassung selbst als Kopie an.
	 */
	private keepLostText({ id, richText, whose }: LostText) {
		if (whose === 'mine' && this.editSession?.id === id && this.editSession.props) return
		const text = plainText(richText)
		const store = this.store
		const keep = () => {
			const shape = store.get(id)
			if (!text || store !== this.store || !shape || !this.canEdit()) return
			const exists = store
				.getAll()
				.some((s) => 'richText' in s.props && plainText(s.props.richText).includes(text))
			if (exists) return
			const [copy] = toClipboardShapes([shape], this.ctx)
			const gap = DUPLICATE_OFFSET_PX / this.zoom
			this.insertShapes([{ ...copy, props: { ...copy.props, richText: richText as RichText } }], {
				x: this.getPageBounds(shape).w + gap,
				y: 0,
			})
			this.showNotice(
				t(
					'Someone else changed the same text at the same time. Both versions are now next to each other.',
					'Jemand anderes hat denselben Text gleichzeitig geändert. Beide Fassungen liegen jetzt nebeneinander.',
				),
			)
		}
		// erst nach der laufenden Transaktion schreiben
		if (whose === 'mine') queueMicrotask(keep)
		else setTimeout(keep, LOST_TEXT_WAIT_MS)
	}

	/** Kopie der Shape rechts daneben mit meinen Änderungen (ein Undo-Schritt); die Bearbeitung geht dort weiter. */
	private forkEdit(shape: AnyShape, props: Record<string, unknown>) {
		this.history.markStop()
		const [copy] = toClipboardShapes([shape], this.ctx)
		const gap = DUPLICATE_OFFSET_PX / this.zoom
		const [copyId] = this.insertShapes([{ ...copy, props: { ...copy.props, ...props } }], {
			x: this.getPageBounds(shape).w + gap,
			y: 0,
		})
		this.startEditing(copyId, { markStop: false })
	}
}

/** So lange (ms) hat das Gerät der anderen Person Zeit, ihre weggefallene Fassung selbst als Kopie anzulegen. */
const LOST_TEXT_WAIT_MS = 1500

/** Reiner Text eines TipTap-Dokuments, Blöcke durch Leerzeichen getrennt. */
function plainText(node: unknown): string {
	const { text, content } = (node ?? {}) as { text?: unknown; content?: unknown }
	if (typeof text === 'string') return text
	return Array.isArray(content) ? content.map(plainText).join(' ').trim() : ''
}

const isVec = (v: unknown): v is Vec =>
	typeof v === 'object' &&
	v !== null &&
	Number.isFinite((v as Vec).x) &&
	Number.isFinite((v as Vec).y)

/**
 * Pfeil-Bindungen an mitkopierte Shapes auf deren neue IDs umhängen. Bindungen an Shapes außerhalb der Einfügung
 * (z. B. ältere oder fremde Zwischenablage) werden zu freien Enden am gemerkten Ausweich-Ende, sonst an der
 * Pfeil-Position (wie ein Ende ohne Ziel gezeichnet und in `clipboardBounds` gemessen wird).
 */
function remapBindings(
	props: Record<string, unknown>,
	idMap: ReadonlyMap<string, string>,
): Record<string, unknown> {
	const copy = structuredClone(props)
	for (const key of ['start', 'end']) {
		const terminal = copy[key] as { boundShapeId?: unknown; fallback?: unknown } | undefined
		if (terminal && typeof terminal.boundShapeId === 'string') {
			const mapped = idMap.get(terminal.boundShapeId)
			const { fallback } = terminal
			if (mapped) terminal.boundShapeId = mapped
			else copy[key] = isVec(fallback) ? { x: fallback.x, y: fallback.y } : { x: 0, y: 0 }
		}
	}
	return copy
}
