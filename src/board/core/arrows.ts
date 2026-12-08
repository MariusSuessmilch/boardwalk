import { getShapePageBounds, getShapePagePosition, type GeometryContext } from './geometry'
import type { BoardStore } from './store'
import type {
	AnyShape,
	ArrowBinding,
	ArrowProps,
	ArrowTerminal,
	Box,
	FrameBox,
	ShapeOf,
	Vec,
} from './types'

// Gebundene Enden werden nicht gespeichert, sondern bei jedem Zugriff aus der Ziel-Shape
// berechnet. Bewegt sich ein Ziel, genügt es, die Pfeile aus `getArrowsBoundTo` neu zu zeichnen.
// Nur für den Fall, dass das Ziel fehlt, merkt sich die Bindung den Endpunkt beim Andocken (`fallback`).

export function isArrowBinding(terminal: ArrowTerminal): terminal is ArrowBinding {
	return 'boundShapeId' in terminal
}

interface Target {
	box: Box
	ellipse: boolean
}

/**
 * Pfeil-Enden in Seitenkoordinaten. Gebundene Enden laufen auf den Ankerpunkt der Ziel-Shape zu
 * und enden an deren Rand; liegt das andere Ende im Ziel, endet der Pfeil am Anker.
 * Fehlt das Ziel (z. B. fremd gelöscht), gilt der beim Andocken gemerkte Endpunkt (ältere Bindungen ohne ihn:
 * die Pfeil-Position).
 */
export function getArrowTerminals(
	arrow: ShapeOf<'arrow'>,
	ctx: GeometryContext,
): { start: Vec; end: Vec } {
	const origin = getShapePagePosition(arrow, ctx.frames)
	const { start, end } = arrow.props
	const startTarget = getTarget(start, ctx)
	const endTarget = getTarget(end, ctx)
	const startAnchor = anchorPoint(start, startTarget, origin)
	const endAnchor = anchorPoint(end, endTarget, origin)
	return {
		start: startTarget ? clipToOutline(endAnchor, startAnchor, startTarget) : startAnchor,
		end: endTarget ? clipToOutline(startAnchor, endAnchor, endTarget) : endAnchor,
	}
}

/** Anker neuer Bindungen: Pfeile laufen auf die Mitte der Ziel-Shape zu und enden an deren Rand. */
export const ARROW_ANCHOR_CENTER: Vec = { x: 0.5, y: 0.5 }

/**
 * Ende eines neuen Pfeils am Seitenpunkt `point`: an `target` angedockt (Mitte, Pfeile selbst sind kein Ziel,
 * `point` als Ausweich-Ende), sonst frei relativ zur Pfeil-Position `origin`.
 */
export function arrowTerminalAt(
	target: AnyShape | undefined,
	point: Vec,
	origin: Vec,
): ArrowTerminal {
	const free = { x: point.x - origin.x, y: point.y - origin.y }
	if (target && target.type !== 'arrow') {
		return { boundShapeId: target.id, normalizedAnchor: { ...ARROW_ANCHOR_CENTER }, fallback: free }
	}
	return free
}

/** Pfeile mit mindestens einem Ende an einer der `ids`. */
export function getArrowsBoundTo(
	shapes: readonly AnyShape[],
	ids: Iterable<string>,
): ShapeOf<'arrow'>[] {
	const targets = new Set(ids)
	return shapes.filter(
		(s): s is ShapeOf<'arrow'> =>
			s.type === 'arrow' && (isBoundTo(s.props.start, targets) || isBoundTo(s.props.end, targets)),
	)
}

/** Löst Bindungen an `ids`; die Enden bleiben an ihrer aktuellen Position (vor dem Löschen der Ziele). */
export function unbindArrows(
	store: BoardStore,
	ids: Iterable<string>,
	frames: readonly FrameBox[],
) {
	const targets = new Set(ids)
	const ctx = { frames, shapes: store }
	store.transact(() => {
		for (const arrow of getArrowsBoundTo(store.getAll(), targets)) {
			const origin = getShapePagePosition(arrow, frames)
			const page = getArrowTerminals(arrow, ctx)
			const free = (p: Vec) => ({ x: p.x - origin.x, y: p.y - origin.y })
			const props: Partial<ArrowProps> = {}
			if (isBoundTo(arrow.props.start, targets)) props.start = free(page.start)
			if (isBoundTo(arrow.props.end, targets)) props.end = free(page.end)
			store.update<ArrowProps>(arrow.id, { props })
		}
	})
}

function isBoundTo(terminal: ArrowTerminal, ids: ReadonlySet<string>): boolean {
	return isArrowBinding(terminal) && ids.has(terminal.boundShapeId)
}

function getTarget(terminal: ArrowTerminal, ctx: GeometryContext): Target | undefined {
	if (!isArrowBinding(terminal)) return undefined
	const shape = ctx.shapes.get(terminal.boundShapeId)
	if (!shape || shape.type === 'arrow') return undefined
	return {
		box: getShapePageBounds(shape, ctx),
		ellipse: shape.type === 'geo' && shape.props.geo === 'ellipse',
	}
}

function anchorPoint(terminal: ArrowTerminal, target: Target | undefined, origin: Vec): Vec {
	if (!isArrowBinding(terminal)) return { x: origin.x + terminal.x, y: origin.y + terminal.y }
	if (!target) {
		const { fallback } = terminal
		return fallback ? { x: origin.x + fallback.x, y: origin.y + fallback.y } : origin
	}
	const { box } = target
	return {
		x: box.x + terminal.normalizedAnchor.x * box.w,
		y: box.y + terminal.normalizedAnchor.y * box.h,
	}
}

/** Erster Randpunkt des Ziels auf dem Weg von `from` nach `to`; ohne Schnitt `to`. */
function clipToOutline(from: Vec, to: Vec, target: Target): Vec {
	const t = target.ellipse ? ellipseEntry(from, to, target.box) : boxEntry(from, to, target.box)
	return t === undefined ? to : { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
}

/** Liang-Barsky: Parameter t ∈ (0, 1], an dem die Strecke a→b in die Box eintritt. */
function boxEntry(a: Vec, b: Vec, box: Box): number | undefined {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const edges: [number, number][] = [
		[-dx, a.x - box.x],
		[dx, box.x + box.w - a.x],
		[-dy, a.y - box.y],
		[dy, box.y + box.h - a.y],
	]
	let t0 = 0
	let t1 = 1
	for (const [p, q] of edges) {
		if (p === 0) {
			if (q < 0) return undefined
			continue
		}
		const r = q / p
		if (p < 0) t0 = Math.max(t0, r)
		else t1 = Math.min(t1, r)
		if (t0 > t1) return undefined
	}
	return t0 > 0 ? t0 : undefined
}

/** Parameter t ∈ (0, 1], an dem die Strecke a→b in die Ellipse der Box eintritt. */
function ellipseEntry(a: Vec, b: Vec, box: Box): number | undefined {
	const rx = box.w / 2
	const ry = box.h / 2
	if (rx === 0 || ry === 0) return undefined
	const ax = (a.x - box.x - rx) / rx
	const ay = (a.y - box.y - ry) / ry
	const dx = (b.x - a.x) / rx
	const dy = (b.y - a.y) / ry
	const qa = dx * dx + dy * dy
	const qb = ax * dx + ay * dy
	const qc = ax * ax + ay * ay - 1
	if (qc <= 0 || qa === 0) return undefined
	const disc = qb * qb - qa * qc
	if (disc < 0) return undefined
	const t = (-qb - Math.sqrt(disc)) / qa
	return t > 0 && t <= 1 ? t : undefined
}
