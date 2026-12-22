/**
 * server/board/slide-update.ts: bring the current slides of a course to an existing course board.
 *
 * A course board shows the slides from the time it was created (inhalte.ts). When the course was corrected since, staff
 * can take over its current slides (`POST /board/kurs-boards/:id/slides`, kurs-board-routes.ts): the group link, the
 * notes, the drawings and the quiz results stay. Two things happen here:
 *
 * - **Notes move with their slide.** Shapes have board coordinates, and a new slide in the middle shifts all slides
 *   behind it. Every shape therefore moves by as much as the slide it is nearest to. Shapes at a slide that no longer
 *   exists move below the board, one place per removed slide, so that they never end up on another slide.
 * - **Open boards learn about it.** Every connection to the course document of a course board gets
 *   `{ type: 'slides', stand }` when it opens and when the version changes; the client reloads when it shows another one.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Hocuspocus } from '@hocuspocus/server'
import * as Y from 'yjs'
import { SERVER_CONTEXT, type BoardGenerations } from './generations.js'
import { inhalteDir } from './inhalte.js'
import type { KursBoard } from './kurs-boards.js'
import { boardDocName } from './rooms.js'

export interface SlideBox {
	id: string
	x: number
	y: number
	w: number
	h: number
}

/** Space between the last row and the shapes of removed slides, and between those. */
const REMOVED_GAP = 600

export const slidesMessage = (stand: string) => JSON.stringify({ type: 'slides', stand })

/** Position and size of the slides of a frozen version. */
export async function slideBoxes(stand: string, dir: string = inhalteDir()): Promise<SlideBox[]> {
	const manifest = JSON.parse(await readFile(path.join(dir, stand, 'manifest.json'), 'utf8')) as {
		frames: SlideBox[]
	}
	return manifest.frames.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
}

/** How far the shapes at each slide of `before` move so that they are at the same slide in `after`. */
export function slideShifts(
	before: readonly SlideBox[],
	after: readonly SlideBox[],
): Map<string, { dx: number; dy: number }> {
	const target = new Map(after.map((box) => [box.id, box]))
	const left = Math.min(...after.map((box) => box.x))
	const below = Math.max(...after.map((box) => box.y + box.h)) + REMOVED_GAP
	let x = left
	return new Map(
		before.map((box) => {
			const to = target.get(box.id)
			if (to) return [box.id, { dx: to.x - box.x, dy: to.y - box.y }]
			const shift = { dx: x - box.x, dy: below - box.y }
			x += box.w + REMOVED_GAP
			return [box.id, shift]
		}),
	)
}

function nearest(boxes: readonly SlideBox[], x: number, y: number): SlideBox | undefined {
	let best: SlideBox | undefined
	let distance = Infinity
	for (const box of boxes) {
		const dx = Math.max(box.x - x, 0, x - box.x - box.w)
		const dy = Math.max(box.y - y, 0, y - box.y - box.h)
		const d = Math.hypot(dx, dy)
		if (d < distance) {
			distance = d
			best = box
		}
	}
	return best
}

const number = (value: unknown, fallback = 0) =>
	typeof value === 'number' && Number.isFinite(value) ? value : fallback

/** Moves the shapes of a work document (call it inside a transaction); returns how many moved. */
export function moveShapes(
	doc: Y.Doc,
	before: readonly SlideBox[],
	after: readonly SlideBox[],
): number {
	if (before.length === 0 || after.length === 0) return 0
	const shifts = slideShifts(before, after)
	let moved = 0
	for (const shape of doc.getMap<unknown>('shapes').values()) {
		if (!(shape instanceof Y.Map)) continue
		const pos = shape.get('pos') as { parentId?: unknown; x?: unknown; y?: unknown } | undefined
		// a shape inside another one has coordinates relative to it
		if (!pos || pos.parentId || typeof pos.x !== 'number' || typeof pos.y !== 'number') continue
		const props = shape.get('props')
		const get = (key: string) => (props instanceof Y.Map ? props.get(key) : undefined)
		const scale = number(get('scale'), 1)
		const box = nearest(
			before,
			pos.x + (number(get('w')) * scale) / 2,
			pos.y + (number(get('h')) * scale) / 2,
		)
		const shift = box && shifts.get(box.id)
		if (!shift || (shift.dx === 0 && shift.dy === 0)) continue
		shape.set('pos', { ...pos, x: pos.x + shift.dx, y: pos.y + shift.dy })
		moved++
	}
	return moved
}

/** Moves the shapes of a course board from the slides of `before` to those of `after`. */
export async function moveShapesOfBoard(
	board: Pick<Hocuspocus, 'openDirectConnection'> & {
		generations: Pick<BoardGenerations, 'current'>
	},
	entry: Pick<KursBoard, 'id' | 'modul'>,
	before: readonly SlideBox[],
	after: readonly SlideBox[],
): Promise<number> {
	const generation = await board.generations.current(entry.id, entry.modul)
	const direct = await board.openDirectConnection(
		boardDocName(entry.id, 'arbeit', generation, entry.modul),
		SERVER_CONTEXT,
	)
	let moved = 0
	try {
		await direct.transact((doc) => {
			moved = moveShapes(doc, before, after)
		})
	} finally {
		await direct.disconnect()
	}
	return moved
}

/** Tells everyone who has this course board open which slides it shows now. */
export function announceSlides(
	board: Pick<Hocuspocus, 'documents'>,
	entry: Pick<KursBoard, 'id' | 'modul' | 'stand'>,
): number {
	const document = board.documents.get(boardDocName(entry.id, 'kurs', 0, entry.modul))
	const connections = document?.getConnections() ?? []
	for (const connection of connections) connection.sendStateless(slidesMessage(entry.stand))
	return connections.length
}
