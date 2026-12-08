import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { pan } from '../core'
import type { Box, Size, Vec } from '../core'
import type { ContentDoc } from '../content/types'
import {
	CAMERA_IDLE_MS,
	DOUBLE_TAP_MS,
	DOUBLE_TAP_SLOP,
	FRAME_KEEP_ALIVE,
	HTML_KEEP_ALIVE,
	MOTION_GAP_MS,
	TOUCH_SLOP,
	VIEW_THROTTLE_MS,
} from './constants'
import type { BoardEditor } from './editor/BoardEditor'
import type { KeyInput, PointerInput } from './editor/types'
import { FrameLabel, FrameView } from './FrameView'
import { applyPinch, applyWheel } from './input'
import { roomAbove, type FrameLayout } from './layout'
import { RemoteCursors } from './overlays/RemoteCursors'
import { SelectionOverlay } from './overlays/SelectionOverlay'
import { ownsPointer } from './pointer'
import { ShapesLayer } from './shapes/ShapesLayer'
import {
	EMPTY_VIEW,
	computeView,
	keepAlive,
	nextShapeArea,
	sameIds,
	sameView,
	zoomStep,
	type ViewFrame,
	type ViewState,
} from './view'
import type { Folge } from './wege'
import { WegeLayer } from './WegeLayer'

interface Props {
	layouts: readonly FrameLayout[]
	editor: BoardEditor
	onOpenDoc: (doc: ContentDoc) => void
	/** Erste messbare Bildgröße, z. B. für die Startansicht. */
	onFirstLayout?: (viewport: Size) => void
	/** Eigene Kamera-Aktion (Rad, Ziehen, Pinch, Hand-Werkzeug), nicht Kamerafahrten aus dem Code. */
	onUserCamera?: () => void
	/** Taste vor dem Editor (Navigation); `true` = behandelt, geht nicht mehr an den Editor. */
	onNavigationKey?: (key: KeyInput) => boolean
	/** Ebene über Shapes und Auswahl in der Weltebene (z. B. Abdeckung ausgeblendeter Folien). */
	worldOverlay?: ReactNode
	/** Frame, der gerade das Bild füllt (aktuelle Folie): ohne Titel darüber. */
	stageFrameId?: string | null
	/** Folgen von Paarfolien: Weiche, Spuren und Zusammenführung als Ebene unter den Folien (`wege.ts`). */
	wege?: readonly Folge[]
}

const isEditable = (t: EventTarget | null) =>
	t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

const hatTastaturfokus = (el: Element) => {
	try {
		return el.matches(':focus-visible')
	} catch {
		return false
	}
}

/**
 * Fokus in Dialog, Menü oder Liste (Hilfe, Kopiertext-Panel, Popover der Leisten, Folienliste): Dort ruhen die
 * Board-Kürzel; Escape schließt das Element selbst.
 */
const inOverlay = (t: EventTarget | null) =>
	t instanceof Element &&
	t.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') !== null

/** Offener modaler Dialog (Hilfe): Board-Kürzel ruhen, auch wenn der Fokus gerade nicht in ihm liegt. */
const modalOpen = () => document.querySelector('[aria-modal="true"]') !== null

/** Bedienelement, das Enter und Leertaste selbst auslöst. */
const isActivatable = (t: EventTarget | null) =>
	t instanceof Element && t.matches('button, a[href], [role="button"], summary')

/** Bekam das Element den Fokus per Tastatur? (`:focus-visible` beim Eintreffen; Klick mit der Maus: nein) */
const focusVisible = (t: EventTarget | null) => {
	if (!(t instanceof Element)) return false
	try {
		return t.matches(':focus-visible')
	} catch {
		return true // Browser ohne `:focus-visible`: wie Tastatur-Fokus behandeln
	}
}

/**
 * Leertaste und Enter auf einem Knopf der Quiz-Karte: Der Knopf löst selbst aus (Tastaturbedienung der Antworten), aber
 * nur bei Tastaturfokus. Hat ihn ein Mausklick bekommen, gehört die Leertaste dem Board (Verschieben).
 */
const isQuizKnopfTaste = (e: KeyboardEvent) =>
	(e.code === 'Space' || e.key === 'Enter') &&
	e.target instanceof Element &&
	e.target.closest('[data-board-quiz] button') !== null &&
	hatTastaturfokus(e.target)

const keyInput = (e: KeyboardEvent): KeyInput => ({
	key: e.key,
	code: e.code,
	shiftKey: e.shiftKey,
	altKey: e.altKey,
	metaKey: e.metaKey,
	ctrlKey: e.ctrlKey,
	repeat: e.repeat,
})

/**
 * Bildausschnitt mit Weltebene. Die Kamera setzt den Transform direkt am DOM (pro Bild gebündelt);
 * React rendert nur neu, wenn sich Culling oder Detailstufen ändern (gedrosselt). Linke Maustaste,
 * Doppelklick und Tasten gehen an den Editor (Werkzeuge), Rad/Rechts-/Mittelklick/Leertaste/Touch an die Kamera.
 * Ausnahme Touch: Ein Finger geht ans Werkzeug, wenn es ihn will (`claimsTouch`); zwei Finger immer an die Kamera.
 */
export function BoardCanvas({
	layouts,
	editor,
	onOpenDoc,
	onFirstLayout,
	onUserCamera,
	onNavigationKey,
	worldOverlay,
	stageFrameId = null,
	wege,
}: Props) {
	const controller = editor.camera
	const viewportRef = useRef<HTMLDivElement>(null)
	const worldRef = useRef<HTMLDivElement>(null)
	const labelsRef = useRef<HTMLDivElement>(null)
	const firstLayoutRef = useRef(onFirstLayout)
	const userCameraRef = useRef(onUserCamera)
	const navigationKeyRef = useRef(onNavigationKey)
	const [view, setView] = useState<ViewState>(EMPTY_VIEW)
	const [area, setArea] = useState<Box | null>(null)
	const [zoom, setZoom] = useState(1)
	/** Keep-alive (LRU): eingehängte Frames und Frames, deren Folien-HTML geladen bleibt */
	const [kept, setKept] = useState<{ frames: string[]; html: string[] }>({ frames: [], html: [] })

	useEffect(() => {
		userCameraRef.current = onUserCamera
		navigationKeyRef.current = onNavigationKey
	}, [onUserCamera, onNavigationKey])

	const byId = useMemo(() => new Map(layouts.map((l) => [l.frame.id, l])), [layouts])
	const rooms = useMemo(() => roomAbove(layouts), [layouts])
	const viewFrames = useMemo<ViewFrame[]>(
		() =>
			layouts.map(({ frame, extent }) => ({
				id: frame.id,
				box: { x: frame.x, y: frame.y, w: frame.w, h: frame.h },
				extent,
			})),
		[layouts],
	)

	// Kamera → Transform (jedes Bild) und Culling/LOD (gedrosselt).
	useEffect(() => {
		const world = worldRef.current
		const labels = labelsRef.current
		if (!world || !labels) return
		let current = EMPTY_VIEW
		let currentKept = { frames: [] as string[], html: [] as string[] }
		let currentArea: Box | null = null
		let currentZoom = NaN
		let lastZ = NaN
		let last = -Infinity
		let throttle = 0
		let idle = 0
		let lastMove = -Infinity
		const updateView = () => {
			last = performance.now()
			if (controller.viewport.w === 0) return
			const nextArea = nextShapeArea(currentArea, controller.camera, controller.viewport)
			if (nextArea !== currentArea) {
				currentArea = nextArea
				setArea(nextArea)
			}
			const step = zoomStep(controller.camera.z)
			if (step !== currentZoom) {
				currentZoom = step
				setZoom(step)
			}
			const next = computeView(viewFrames, controller.camera, controller.viewport, current.lod)
			if (sameView(next, current)) return
			current = next
			setView(next)
			const htmlIds = next.ids.filter((id) => next.lod[id] === 'html')
			const nextKept = {
				frames: keepAlive(currentKept.frames, next.ids, FRAME_KEEP_ALIVE),
				html: keepAlive(currentKept.html, htmlIds, HTML_KEEP_ALIVE),
			}
			if (
				!sameIds(nextKept.frames, currentKept.frames) ||
				!sameIds(nextKept.html, currentKept.html)
			) {
				currentKept = nextKept
				setKept(nextKept)
			}
		}
		const scheduleView = () => {
			const wait = VIEW_THROTTLE_MS - (performance.now() - last)
			if (wait <= 0) updateView()
			else if (!throttle) {
				throttle = window.setTimeout(() => {
					throttle = 0
					updateView()
				}, wait)
			}
		}
		const unsubscribe = controller.subscribe((camera) => {
			const { x, y, z } = camera
			world.style.transform = `translate(${-x * z}px, ${-y * z}px) scale(${z})`
			// Beim Verschieben bleibt der Zoom gleich: Titel nicht neu stylen (sonst Neuzeichnen je Bild).
			if (z !== lastZ) {
				lastZ = z
				labels.style.setProperty('--z', String(z))
				labels.style.setProperty('--inv-z', String(1 / z))
			}
			// Kein will-change an der Welt: Als eigene Ebene zerfiel sie in Chrome in eine Compositor-Ebene je Folie, die zu
			// Beginn jeder Bewegung neu gerastert werden mussten. Bei knappem GPU-Speicher (viele Tabs) fehlten dann Kacheln:
			// Folien waagerecht abgeschnitten oder ganz weg, Flackern (18.11.2026, BoardCanvas.test.tsx).
			window.clearTimeout(idle)
			idle = window.setTimeout(updateView, CAMERA_IDLE_MS)
			// Beginn einer Bewegung (oder ein Sprung) sofort auswerten, fortlaufende Bewegung gedrosselt.
			const now = performance.now()
			if (now - lastMove > MOTION_GAP_MS) updateView()
			else scheduleView()
			lastMove = now
		})
		return () => {
			unsubscribe()
			window.clearTimeout(throttle)
			window.clearTimeout(idle)
		}
	}, [controller, viewFrames])

	// Cursor des Werkzeugs bzw. des Griffs unter dem Zeiger (Leertaste/Ziehen per CSS darüber).
	useEffect(() => {
		const el = viewportRef.current
		if (!el) return
		const apply = () => {
			const cursor = editor.state.cursor ?? editor.tool.cursor ?? 'default'
			el.style.setProperty('--tool-cursor', cursor)
		}
		apply()
		return editor.subscribe(apply)
	}, [editor])

	// Eingaben: Rad, Ziehen (rechts, Mitte, Leertaste+links), Touch-Pinch, Leertaste; links → Editor.
	useEffect(() => {
		const el = viewportRef.current
		if (!el) return
		let rect = el.getBoundingClientRect()
		let first = true
		const local = (e: { clientX: number; clientY: number }): Vec => ({
			x: e.clientX - rect.left,
			y: e.clientY - rect.top,
		})
		const pointerInput = (e: PointerEvent | MouseEvent): PointerInput => ({
			point: local(e),
			button: e.button,
			pointerId: 'pointerId' in e ? e.pointerId : 1,
			pointerType: 'pointerType' in e ? e.pointerType : 'mouse',
			shiftKey: e.shiftKey,
			altKey: e.altKey,
			metaKey: e.metaKey,
			ctrlKey: e.ctrlKey,
		})
		const resize = new ResizeObserver(() => {
			rect = el.getBoundingClientRect()
			const size = { w: rect.width, h: rect.height }
			if (size.w === 0 || size.h === 0) return
			controller.setViewport(size)
			if (first) {
				first = false
				firstLayoutRef.current?.(size)
			}
		})
		resize.observe(el)

		const userCamera = () => userCameraRef.current?.()
		const onWheel = (e: WheelEvent) => {
			e.preventDefault()
			const point = local(e)
			userCamera()
			controller.update((camera, viewport) => applyWheel(camera, e, point, viewport))
		}

		let space = false
		let panPointer: number | null = null
		let toolPointer: number | null = null
		let panLast: Vec = { x: 0, y: 0 }
		/** Finger, die das Bild verschieben (einer) bzw. zoomen (zwei) */
		const touches = new Map<number, Vec>()
		/** Finger, die sich noch nicht über TOUCH_SLOP bewegt haben (Loslassen = Tippen), mit Startpunkt */
		const touchStart = new Map<number, Vec>()
		/** Erster Finger, den das Werkzeug will; er geht erst ab TOUCH_SLOP Bewegung ans Werkzeug */
		let claimed: number | null = null
		/** Letzter Punkt, solange ein Finger dem Werkzeug gehört (`toolPointer`) */
		let toolTouch: Vec | null = null
		/** Letztes Tippen (Doppeltipp) und Zeitpunkt des letzten Tippens (Doppelklick des Browsers dazu überspringen) */
		let lastTap: { t: number; point: Vec } | null = null
		let lastTapAt = -Infinity

		/** Tippen ohne Ziehen ist ein Klick fürs Werkzeug, zwei Tipps kurz nacheinander am selben Ort ein Doppelklick. */
		const tapped = (e: PointerEvent) => {
			const input = { ...pointerInput(e), button: 0 }
			editor.pointerDown(input)
			editor.pointerUp(input)
			const now = performance.now()
			const prev = lastTap
			lastTapAt = now
			if (
				prev &&
				now - prev.t <= DOUBLE_TAP_MS &&
				Math.hypot(input.point.x - prev.point.x, input.point.y - prev.point.y) <= DOUBLE_TAP_SLOP
			) {
				lastTap = null
				editor.doubleClick(input)
			} else lastTap = { t: now, point: input.point }
		}

		const onTouchDown = (e: PointerEvent) => {
			if (toolTouch !== null && toolPointer !== null) {
				// Zweiter Finger während einer Ein-Finger-Aktion: abbrechen, beide Finger schwenken und zoomen.
				touches.set(toolPointer, toolTouch)
				toolPointer = null
				toolTouch = null
				editor.cancel()
			} else if (touches.size === 0 && toolPointer === null) {
				// Erster Finger: Will das Werkzeug ihn (zeichnen, ziehen, skalieren), bekommt es ihn ab TOUCH_SLOP;
				// bis dahin kann ein zweiter Finger noch zum Zoomen dazukommen. Sonst verschiebt er das Bild.
				claimed = !ownsPointer(e.target) && editor.claimsTouch(pointerInput(e)) ? e.pointerId : null
			}
			if (touches.size > 0) {
				// Mehrere Finger: kein Werkzeug, kein Tippen mehr aus dieser Geste.
				claimed = null
				touchStart.clear()
			} else {
				// Erst beim Ziehen einfangen, damit ein Tippen auf Pille oder Karte ein Klick bleibt.
				touchStart.set(e.pointerId, local(e))
			}
			touches.set(e.pointerId, local(e))
		}
		const onTouchMove = (e: PointerEvent, p: Vec, prev: Vec) => {
			const start = touchStart.get(e.pointerId)
			if (start && Math.hypot(p.x - start.x, p.y - start.y) > TOUCH_SLOP) {
				touchStart.delete(e.pointerId)
				el.setPointerCapture(e.pointerId)
				if (claimed === e.pointerId) {
					// Der Finger gehört dem Werkzeug: Aufsetzen am Startpunkt nachreichen, danach wie die Maus.
					claimed = null
					touches.delete(e.pointerId)
					toolPointer = e.pointerId
					toolTouch = p
					editor.pointerDown({ ...pointerInput(e), point: start, button: 0 })
					editor.pointerMove(pointerInput(e))
					return
				}
			}
			touches.set(e.pointerId, p)
			// Wartet aufs Werkzeug (noch innerhalb TOUCH_SLOP): das Bild bleibt stehen.
			if (claimed === e.pointerId) return
			if (p.x !== prev.x || p.y !== prev.y) userCamera()
			if (touches.size === 1) {
				controller.update((c) => pan(c, { x: p.x - prev.x, y: p.y - prev.y }))
			} else {
				const [a, b] = [...touches.keys()]
				const other = touches.get(e.pointerId === a ? b : a) as Vec
				controller.update((c) => applyPinch(c, [prev, other], [p, other]))
			}
		}

		const onPointerDown = (e: PointerEvent) => {
			if (e.pointerType === 'touch') {
				onTouchDown(e)
				return
			}
			if (e.button === 2 || e.button === 1 || (e.button === 0 && space)) {
				e.preventDefault()
				panPointer = e.pointerId
				panLast = local(e)
				el.setPointerCapture(e.pointerId)
				el.dataset.panning = ''
				return
			}
			if (e.button !== 0 || toolPointer !== null || ownsPointer(e.target)) return
			toolPointer = e.pointerId
			el.setPointerCapture(e.pointerId)
			editor.pointerDown(pointerInput(e))
		}
		const onPointerMove = (e: PointerEvent) => {
			const p = local(e)
			const prev = touches.get(e.pointerId)
			if (prev) {
				onTouchMove(e, p, prev)
				return
			}
			if (panPointer === e.pointerId) {
				const delta = { x: p.x - panLast.x, y: p.y - panLast.y }
				panLast = p
				if (delta.x || delta.y) userCamera()
				controller.update((c) => pan(c, delta))
				return
			}
			// Hand-Werkzeug: Ziehen verschiebt die Kamera (im Werkzeug), zählt also als eigene Kamera-Aktion.
			if (toolPointer === e.pointerId && editor.state.toolId === 'hand') userCamera()
			if (toolPointer === e.pointerId && toolTouch) toolTouch = p
			if (toolPointer === null || toolPointer === e.pointerId) editor.pointerMove(pointerInput(e))
		}
		const onPointerUp = (e: PointerEvent) => {
			// Tippen ohne Ziehen (ein Finger) ist ein Klick fürs Werkzeug.
			if (
				touchStart.has(e.pointerId) &&
				touches.size === 1 &&
				e.type !== 'pointercancel' &&
				!ownsPointer(e.target)
			) {
				tapped(e)
			}
			if (claimed === e.pointerId) claimed = null
			touches.delete(e.pointerId)
			touchStart.delete(e.pointerId)
			if (panPointer === e.pointerId) {
				panPointer = null
				delete el.dataset.panning
			}
			if (toolPointer === e.pointerId) {
				toolPointer = null
				toolTouch = null
				if (e.type === 'pointercancel') editor.cancel()
				else editor.pointerUp(pointerInput(e))
			}
		}
		const onPointerLeave = (e: PointerEvent) => {
			if (e.pointerType !== 'touch' && toolPointer === null) editor.pointerLeave()
		}
		const onDoubleClick = (e: MouseEvent) => {
			if (e.button !== 0 || ownsPointer(e.target)) return
			// Doppeltipp: schon über die eigene Erkennung (`tapped`), der Doppelklick des Browsers dazu zählt nicht.
			if (performance.now() - lastTapAt < 2 * DOUBLE_TAP_MS) return
			editor.doubleClick(pointerInput(e))
		}
		const preventDefault = (e: Event) => e.preventDefault()
		// Element mit Tastatur-Fokus, gemessen beim Fokuswechsel: Chrome setzt `:focus-visible` beim nächsten
		// Tastendruck auch für per Klick fokussierte Knöpfe, dort soll die Leertaste aber weiter schwenken.
		let keyboardFocus: EventTarget | null = null
		const onFocusIn = (e: FocusEvent) => {
			keyboardFocus = focusVisible(e.target) ? e.target : null
		}
		// Klick irgendwohin (auch auf den fokussierten Knopf selbst): ab jetzt wieder Maus-Bedienung.
		const onAnyPointerDown = () => {
			keyboardFocus = null
		}
		const onKeyDown = (e: KeyboardEvent) => {
			// Ein Video mit Fokus bedient seine Tasten selbst (Leertaste, Pfeile); ein Knopf der Quiz-Karte Leertaste und Enter.
			if (isEditable(e.target) || e.target instanceof HTMLVideoElement || isQuizKnopfTaste(e))
				return
			if (inOverlay(e.target) || modalOpen()) return
			// Knopf mit Tastatur-Fokus: Enter und Leertaste lösen ihn aus, das Board verschluckt sie nicht.
			const activates = e.key === 'Enter' || e.code === 'Space'
			if (activates && e.target === keyboardFocus && isActivatable(e.target)) return
			if (e.code === 'Space') {
				e.preventDefault()
				space = true
				el.dataset.space = ''
				return
			}
			const key = keyInput(e)
			if (navigationKeyRef.current?.(key) || editor.keyDown(key)) e.preventDefault()
		}
		const releaseSpace = () => {
			space = false
			delete el.dataset.space
		}
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.code === 'Space') releaseSpace()
		}
		const onBlur = () => {
			releaseSpace()
			if (toolPointer !== null) {
				toolPointer = null
				toolTouch = null
				editor.cancel()
			}
		}

		el.addEventListener('wheel', onWheel, { passive: false })
		el.addEventListener('pointerdown', onPointerDown)
		el.addEventListener('pointermove', onPointerMove)
		el.addEventListener('pointerup', onPointerUp)
		el.addEventListener('pointercancel', onPointerUp)
		el.addEventListener('pointerleave', onPointerLeave)
		el.addEventListener('dblclick', onDoubleClick)
		el.addEventListener('contextmenu', preventDefault)
		el.addEventListener('gesturestart', preventDefault)
		window.addEventListener('focusin', onFocusIn)
		window.addEventListener('pointerdown', onAnyPointerDown, true)
		window.addEventListener('keydown', onKeyDown)
		window.addEventListener('keyup', onKeyUp)
		window.addEventListener('blur', onBlur)
		return () => {
			resize.disconnect()
			el.removeEventListener('wheel', onWheel)
			el.removeEventListener('pointerdown', onPointerDown)
			el.removeEventListener('pointermove', onPointerMove)
			el.removeEventListener('pointerup', onPointerUp)
			el.removeEventListener('pointercancel', onPointerUp)
			el.removeEventListener('pointerleave', onPointerLeave)
			el.removeEventListener('dblclick', onDoubleClick)
			el.removeEventListener('contextmenu', preventDefault)
			el.removeEventListener('gesturestart', preventDefault)
			window.removeEventListener('focusin', onFocusIn)
			window.removeEventListener('pointerdown', onAnyPointerDown, true)
			window.removeEventListener('keydown', onKeyDown)
			window.removeEventListener('keyup', onKeyUp)
			window.removeEventListener('blur', onBlur)
		}
	}, [controller, editor])

	const visible = view.ids.map((id) => byId.get(id)).filter((l): l is FrameLayout => !!l)
	// Eingehängt: sichtbare plus Keep-alive, in fester Reihenfolge (kein Umhängen von DOM beim LRU-Wechsel).
	const shownIds = new Set(view.ids)
	const keptIds = new Set(kept.frames)
	const htmlIds = new Set(kept.html)
	const mounted = layouts.filter((l) => shownIds.has(l.frame.id) || keptIds.has(l.frame.id))

	return (
		<div ref={viewportRef} className="board-viewport">
			<div ref={worldRef} className="board-world">
				{/* Unter den Folien: Pfeile und Beschriftung verdecken nichts und nehmen keine Klicks an. */}
				{wege && wege.length > 0 && <WegeLayer folgen={wege} zoom={zoom} />}
				{mounted.map((layout) => (
					<FrameView
						key={layout.frame.id}
						layout={layout}
						lod={view.lod[layout.frame.id] ?? 'thumb'}
						hidden={!shownIds.has(layout.frame.id)}
						keepHtml={htmlIds.has(layout.frame.id)}
						onOpenDoc={onOpenDoc}
						copyZoom={controller}
						interaktiv
					/>
				))}
				<ShapesLayer frameIds={view.ids} area={area} zoom={zoom} />
				{/* Titel nach den Shapes: Die Titel landen in eigenen Compositor-Ebenen (sie überlappen die Ebene ihres
				    Frames). Vor den Shapes gemalt, hob der Compositor jede Note über einer Titel-Ebene ebenfalls in eigene
				    Ebenen (Overlap; mit 3.000 Notes rund zehn zusätzliche, mehr Layerize- und Raster-Arbeit je Bild). */}
				<div ref={labelsRef} className="board-labels">
					{visible.map((layout) => (
						<FrameLabel
							key={layout.frame.id}
							layout={layout}
							room={rooms.get(layout.frame.id) ?? Infinity}
							stage={layout.frame.id === stageFrameId}
						/>
					))}
				</div>
				<SelectionOverlay />
				{worldOverlay}
			</div>
			<RemoteCursors />
		</div>
	)
}
