import { t } from '../../../i18n'
import {
	Component,
	memo,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	type ComponentType,
	type ReactNode,
} from 'react'
import { boxesIntersect, getFrame, isArrowBinding, PAGE_UNIT } from '../../core'
import type { AnyShape, ArrowTerminal, Box, ShapeOf, ShapeType } from '../../core'
import { SHAPE_SIMPLE_PX } from '../constants'
import { useBoard, useEditorState, useShapesVersion } from '../editor/context'
import { stageDetail, wantSimple, type DetailItem } from './detail'
import { NoteBlocks } from './NoteBlocks'
import { shapeViews, type ShapeViewProps } from './views'

interface Props {
	/** Sichtbare Frames (Culling aus BoardCanvas); nur deren Kinder werden gerendert */
	frameIds: readonly string[]
	/** Bereich (Seite), in dem freie Shapes gerendert werden; `null` = noch keiner */
	area: Box | null
	/** Nur diese freien Shapes im Bereich (Druckansicht, Seite „Freie Fläche“); ohne Angabe alle */
	freeIds?: ReadonlySet<string>
	/**
	 * Zoom-Stufe (`zoomStep`) für die Detailstufe je Shape; Wechsel gestaffelt (`stageDetail`). Ohne Angabe
	 * Detailstufe wie bei Zoom 1, alles sofort (Druckansicht).
	 */
	zoom?: number
}

/** Kaputte Shape-Daten (fremd geschrieben) dürfen die Ebene nicht abbrechen: Ein Fehler ergibt `fallback`. */
function attempt<T>(fn: () => T, fallback: T): T {
	try {
		return fn()
	} catch {
		return fallback
	}
}

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/**
 * Fängt Fehler in der Darstellung einer einzelnen Shape ab und zeigt an ihrer Stelle einen kleinen Platzhalter;
 * der Rest des Boards bleibt bedienbar. Ändert sich die Shape, wird es erneut versucht.
 */
class ShapeErrorBoundary extends Component<
	{ shape: AnyShape; children: ReactNode },
	{ failed: boolean; shape: AnyShape }
> {
	state = { failed: false, shape: this.props.shape }

	static getDerivedStateFromError() {
		return { failed: true }
	}

	static getDerivedStateFromProps(
		props: { shape: AnyShape },
		state: { failed: boolean; shape: AnyShape },
	) {
		return props.shape === state.shape ? null : { failed: false, shape: props.shape }
	}

	render() {
		if (!this.state.failed) return this.props.children
		const { shape } = this.props
		return (
			<div
				className="board-shape board-shape-error"
				data-shape-id={String(shape.id)}
				title={t('This shape cannot be shown.', 'Diese Shape lässt sich nicht darstellen.')}
				style={{
					left: finite(shape.x),
					top: finite(shape.y),
					fontSize: 14 * PAGE_UNIT,
					padding: `${2 * PAGE_UNIT}px ${6 * PAGE_UNIT}px`,
					borderRadius: 4 * PAGE_UNIT,
				}}
			>
				⚠ {t('cannot be shown', 'nicht darstellbar')}
			</div>
		)
	}
}

const ShapeView = memo(function ShapeView({
	shape,
	editing,
	erasing,
	small,
	selected,
}: {
	shape: AnyShape
	editing: boolean
	erasing: boolean
	small: boolean
	selected: boolean
	/** Nur für Pfeile: Ziel-Shapes der Enden, damit der Pfeil neu rendert, wenn sie sich bewegen */
	startTarget?: AnyShape
	endTarget?: AnyShape
}) {
	const View = shapeViews[shape.type] as ComponentType<ShapeViewProps<ShapeType>> | undefined
	if (!View) return null
	return (
		<ShapeErrorBoundary shape={shape}>
			<View shape={shape} editing={editing} erasing={erasing} small={small} selected={selected} />
		</ShapeErrorBoundary>
	)
})

/**
 * Arbeitsinhalt in der Weltebene: Kinder eines Frames liegen in einem Container auf dem Frame (frame-lokale
 * Koordinaten, abgeschnitten am Frame-Rand), freie Shapes darüber in Seitenkoordinaten. Reihenfolge je Ebene
 * nach `index`. Rendert bei Shape-Änderungen neu; unveränderte Shapes überspringt `memo` (der Store liefert
 * dieselben eingefrorenen Objekte). Pfeile bekommen zusätzlich ihre Ziel-Shapes, damit sie ihnen folgen.
 * Winzige Notes (unter `SHAPE_SIMPLE_PX`) zeichnet je Ebene ein gemeinsames SVG (`NoteBlocks`), unter den übrigen
 * Shapes; die Reihenfolge untereinander spielt in dieser Größe keine Rolle.
 */
export function ShapesLayer({ frameIds, area, freeIds, zoom }: Props) {
	const editor = useBoard()
	useShapesVersion()
	/** Darstellung je Shape im zuletzt gezeigten Bild (true = vereinfacht), Basis für Hysterese und Staffelung */
	const shown = useRef<ReadonlyMap<string, boolean>>(new Map())
	const [, advance] = useReducer((n: number) => n + 1, 0)
	const editingId = useEditorState((s) => s.editingId)
	const erasingIds = useEditorState((s) => s.erasingIds)
	const erasing = useMemo(() => new Set(erasingIds), [erasingIds])
	const selectedIds = useEditorState((s) => s.selectedIds)
	const selected = useMemo(() => new Set(selectedIds), [selectedIds])

	const byFrame = new Map<string, AnyShape[]>()
	const free: AnyShape[] = []
	for (const shape of editor.getPageShapes()) {
		if (shape.parentId && getFrame(editor.frames, shape.parentId)) {
			const list = byFrame.get(shape.parentId)
			if (list) list.push(shape)
			else byFrame.set(shape.parentId, [shape])
		} else if (
			shape.id === editingId ||
			(area &&
				(!freeIds || freeIds.has(shape.id)) &&
				attempt(() => boxesIntersect(editor.getPageBounds(shape), area), true))
		) {
			// Ohne berechenbaren Rahmen trotzdem rendern: Die Darstellung zeigt dann den Platzhalter.
			free.push(shape)
		}
	}
	// Die bearbeitete Shape fällt nie aus dem Culling (Neu-Einhängen des Texteditors kostet Eingaben): Liegt ihr
	// Frame außerhalb des Bildes, bleibt sein Container mit nur ihr stehen.
	const editingParent = editingId ? editor.getShape(editingId)?.parentId : null
	const extraFrame =
		editingParent && byFrame.has(editingParent) && !frameIds.includes(editingParent)
			? editingParent
			: null
	const shownFrameIds = extraFrame ? [...frameIds, extraFrame] : frameIds
	const childrenOf = (frameId: string) => {
		const all = byFrame.get(frameId)
		return frameId === extraFrame ? all?.filter((c) => c.id === editingId) : all
	}

	// Detailstufe: auf dem Bildschirm kleiner als die Schwelle des Typs → vereinfacht (nie die bearbeitete Shape),
	// mit Hysterese; der Wechsel zu „voll“ gestaffelt, Frame für Frame von der Bildmitte aus.
	const items: DetailItem[] = []
	const centerX = area ? area.x + area.w / 2 : 0
	const centerY = area ? area.y + area.h / 2 : 0
	const distance = (b: Box) => Math.hypot(b.x + b.w / 2 - centerX, b.y + b.h / 2 - centerY)
	const collect = (list: readonly AnyShape[] | undefined, frame?: Box) => {
		for (const s of list ?? []) {
			const limit = SHAPE_SIMPLE_PX[s.type]
			if (limit === undefined) continue
			const b = attempt(() => editor.getPageBounds(s), null)
			if (!b || s.id === editingId) {
				items.push({ id: s.id, simple: false, force: true })
				continue
			}
			const size = Math.max(b.w, b.h) * (zoom ?? 1)
			items.push({
				id: s.id,
				simple: wantSimple(size, limit, shown.current.get(s.id)),
				priority: distance(frame ?? b),
			})
		}
	}
	for (const frameId of shownFrameIds)
		collect(childrenOf(frameId), getFrame(editor.frames, frameId))
	collect(free)
	const stage = stageDetail(items, shown.current, zoom === undefined ? Infinity : undefined)
	useLayoutEffect(() => {
		shown.current = stage.simple
		if (stage.pending === 0) return
		const frame = requestAnimationFrame(advance)
		return () => cancelAnimationFrame(frame)
	})
	const small = (s: AnyShape) => stage.simple.get(s.id) ?? false
	const target = (t: ArrowTerminal) =>
		attempt(() => (isArrowBinding(t) ? editor.getShape(t.boundShapeId) : undefined), undefined)
	const view = (s: AnyShape) => (
		<ShapeView
			key={s.id}
			shape={s}
			editing={s.id === editingId}
			erasing={erasing.has(s.id)}
			small={small(s)}
			selected={selected.has(s.id)}
			startTarget={s.type === 'arrow' ? target(s.props.start) : undefined}
			endTarget={s.type === 'arrow' ? target(s.props.end) : undefined}
		/>
	)

	const layer = (list: readonly AnyShape[]) => {
		const blocks: ShapeOf<'note'>[] = []
		const rest: AnyShape[] = []
		for (const s of list) {
			if (s.type === 'note' && small(s)) blocks.push(s)
			else rest.push(s)
		}
		return (
			<>
				{blocks.length > 0 && <NoteBlocks notes={blocks} erasing={erasing} />}
				{rest.map(view)}
			</>
		)
	}

	return (
		<div className="board-shapes">
			{shownFrameIds.map((frameId) => {
				const children = childrenOf(frameId)
				const frame = getFrame(editor.frames, frameId)
				if (!children || !frame) return null
				return (
					<div
						key={frameId}
						className="board-frame-shapes"
						style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
					>
						{layer(children)}
					</div>
				)
			})}
			{layer(free)}
		</div>
	)
}
