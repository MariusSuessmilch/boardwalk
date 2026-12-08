import { boxCenter, unionBoxes, type Box, type Vec } from '../../core'
import type { ContentFrame } from '../../content/types'

/**
 * Zusatzseiten „Freie Fläche“ der Druckansicht: Shapes, die auf keiner Folie liegen (ohne Frame als Eltern), kommen
 * ans Ende des PDFs einer Gruppe, damit das Backup sie nicht verliert.
 *
 * - Zuordnung: Jede freie Shape gehört zur Gruppe der Folie, deren Rechteck dem Mittelpunkt der Shape am nächsten
 *   liegt (Abstand Punkt zu Rechteck); bei Gleichstand gewinnt die frühere Folie im Manifest.
 * - Bündelung je Gruppe: Shapes in Lesereihenfolge (oben nach unten, links nach rechts); die erste offene Shape
 *   beginnt eine Seite, dann kommt immer die nächstgelegene offene Shape dazu, solange sie höchstens `FREE_GAP` vom
 *   Rechteck der Seite entfernt ist und alles noch in `FREE_MIN_SCALE` auf die Seite passt.
 * - Seite: Folienformat (1200 × 900 CSS-px) mit Kopfzeile, die Shapes mittig im Maßstab der Folienseiten
 *   (`FREE_MAX_SCALE`), bei mehr Fläche kleiner, aber nie unter `FREE_MIN_SCALE`. Nur eine einzelne Shape, die
 *   selbst größer ist, wird weiter verkleinert.
 */

/** Seitengröße in CSS-px: wie eine Folienseite (logische Folienbreite 1200 px, 4:3). */
export const FREE_PAGE_WIDTH = 1200
export const FREE_PAGE_HEIGHT = 900
/** Höhe der Kopfzeile und Rand um die Fläche (CSS-px). */
export const FREE_PAGE_HEADER = 56
export const FREE_PAGE_PADDING = 24
/** Fläche für die Shapes (CSS-px). */
export const FREE_CONTENT = {
	w: FREE_PAGE_WIDTH - 2 * FREE_PAGE_PADDING,
	h: FREE_PAGE_HEIGHT - FREE_PAGE_HEADER - FREE_PAGE_PADDING,
}
/** Größter Maßstab (Board-Einheiten → CSS-px): der der Folienseiten (Frame 3200 Einheiten auf 1200 px). */
export const FREE_MAX_SCALE = 1200 / 3200
/**
 * Kleinster Maßstab, 80 % der Folienseiten: Notiztext in Standardgröße (22 × 4/3 ≈ 29 Einheiten) wird damit 8,8 px
 * hoch, auf A4 quer gedruckt rund 6 pt; kleiner ist er nicht mehr verlässlich lesbar. Mehr Fläche kommt auf weitere
 * Seiten.
 */
export const FREE_MIN_SCALE = 0.3
/**
 * Abstand (Board-Einheiten), bis zu dem Shapes zusammen auf eine Seite kommen: eine halbe Folienbreite. Eine Folie
 * (3200 × 2400) dazwischen trennt also immer.
 */
export const FREE_GAP = 1600
/** Rand (Board-Einheiten) um die Shapes einer Seite. */
export const FREE_MARGIN = 80

export interface FreeShape {
	id: string
	/** Rahmen auf der Seite (Board-Einheiten) */
	box: Box
}

export interface FreePageLayout {
	/** Eindeutig in der Druckansicht, z. B. `frei-tag01-1` */
	key: string
	gruppe: string
	/** Laufende Nummer und Anzahl der Zusatzseiten der Gruppe */
	nummer: number
	anzahl: number
	/** Folie der Gruppe, die den Shapes der Seite am nächsten liegt (Orientierung in der Kopfzeile) */
	frame: ContentFrame
	/** Shapes der Seite in der Reihenfolge der Bündelung (gezeichnet wird nach `index`) */
	ids: string[]
	/** Umschließendes Rechteck der Shapes (Board-Einheiten) */
	area: Box
	/** Sichtbarer Ausschnitt (Board-Einheiten), füllt `FREE_CONTENT`, mittig um `area` */
	view: Box
	/** Board-Einheiten → CSS-px */
	scale: number
	/** Seitengröße in CSS-px und Name der @page-Regel wie in `printPages` */
	width: number
	height: number
	pageName: string
}

/** Größtes Rechteck (Board-Einheiten), das mit Rand in `FREE_MIN_SCALE` auf die Seite passt. */
const MAX_AREA = {
	w: FREE_CONTENT.w / FREE_MIN_SCALE - 2 * FREE_MARGIN,
	h: FREE_CONTENT.h / FREE_MIN_SCALE - 2 * FREE_MARGIN,
}

/** Zusatzseiten der Gruppe `gruppe` aus allen freien Shapes der Seite (alle Gruppen). */
export function freePages(
	shapes: readonly FreeShape[],
	frames: readonly ContentFrame[],
	gruppe: string,
): FreePageLayout[] {
	if (frames.length === 0) return []
	const own = shapes.filter((s) => nearestFrame(frames, boxCenter(s.box)).gruppe === gruppe)
	const ownFrames = frames.filter((f) => f.gruppe === gruppe)
	const order = new Map(frames.map((f, i) => [f.id, i]))
	const pages = bundle(own).map((members) => {
		const area = unionBoxes(members.map((m) => m.box))!
		return { members, area, frame: nearestFrame(ownFrames, boxCenter(area)) }
	})
	pages.sort(
		(a, b) =>
			order.get(a.frame.id)! - order.get(b.frame.id)! ||
			a.area.y - b.area.y ||
			a.area.x - b.area.x ||
			compareIds(a.members[0].id, b.members[0].id),
	)
	return pages.map(({ members, area, frame }, i) => {
		const fit = Math.min(
			FREE_CONTENT.w / (area.w + 2 * FREE_MARGIN),
			FREE_CONTENT.h / (area.h + 2 * FREE_MARGIN),
		)
		const scale = Math.min(FREE_MAX_SCALE, fit)
		const w = FREE_CONTENT.w / scale
		const h = FREE_CONTENT.h / scale
		const mid = boxCenter(area)
		return {
			key: `frei-${gruppe}-${i + 1}`,
			gruppe,
			nummer: i + 1,
			anzahl: pages.length,
			frame,
			ids: members.map((m) => m.id),
			area,
			view: { x: mid.x - w / 2, y: mid.y - h / 2, w, h },
			scale,
			width: FREE_PAGE_WIDTH,
			height: FREE_PAGE_HEIGHT,
			pageName: `druck-${FREE_PAGE_WIDTH}x${FREE_PAGE_HEIGHT}`,
		}
	})
}

/** Folie mit dem kleinsten Abstand zum Punkt; Gleichstand (oder kein Abstand berechenbar): die frühere. */
function nearestFrame(frames: readonly ContentFrame[], p: Vec): ContentFrame {
	let best = frames[0]
	let bestDistance = Infinity
	for (const f of frames) {
		const dx = Math.max(f.x - p.x, 0, p.x - (f.x + f.w))
		const dy = Math.max(f.y - p.y, 0, p.y - (f.y + f.h))
		const d = Math.hypot(dx, dy)
		if (d < bestDistance) {
			best = f
			bestDistance = d
		}
	}
	return best
}

/** Shapes einer Gruppe auf Seiten verteilt (siehe oben); jede Shape genau einmal. */
function bundle(shapes: readonly FreeShape[]): FreeShape[][] {
	const open = [...shapes].sort(
		(a, b) => a.box.y - b.box.y || a.box.x - b.box.x || compareIds(a.id, b.id),
	)
	const pages: FreeShape[][] = []
	while (open.length > 0) {
		const members = open.splice(0, 1)
		let area = members[0].box
		for (;;) {
			let next = -1
			let nextGap = Infinity
			open.forEach((s, i) => {
				const gap = gapBetween(s.box, area)
				if (gap < nextGap && gap <= FREE_GAP && fits(union(area, s.box))) {
					next = i
					nextGap = gap
				}
			})
			if (next < 0) break
			const [added] = open.splice(next, 1)
			members.push(added)
			area = union(area, added.box)
		}
		pages.push(members)
	}
	return pages
}

const fits = (b: Box) => b.w <= MAX_AREA.w && b.h <= MAX_AREA.h

/** Größter Achsabstand zweier Rechtecke (0, wenn sie sich berühren oder überlappen). */
function gapBetween(a: Box, b: Box): number {
	return Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h), 0)
}

const union = (a: Box, b: Box): Box => unionBoxes([a, b])!

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
