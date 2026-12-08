import {
	boxesIntersect,
	getArrowsBoundTo,
	getShapePagePosition,
	snapBox,
	unionBoxes,
} from '../../core'
import type { Box, ShapePatch, Vec } from '../../core'
import type { BoardEditor } from './BoardEditor'

interface Start {
	id: string
	page: Vec
	parentId: string | null
	x: number
	y: number
}

export interface TranslateOptions {
	/** Einrasten an Kanten/Mittelpunkten sichtbarer Shapes und Frames (aus mit Cmd/Strg) */
	snap: boolean
	/** Nur waagerecht oder senkrecht (Shift) */
	axisLock: boolean
}

/**
 * Verschieben einer Auswahl relativ zum Startpunkt. Rechnet in Seitenkoordinaten und ordnet die Shapes bei
 * jedem Schritt dem Frame unter ihrem Mittelpunkt zu, damit sie beim Herausziehen nicht am alten Frame
 * abgeschnitten werden. Die Schritte laufen über die Vorschau des Editors (lokal jedes Bild, im Store gedrosselt),
 * der Endstand geht beim Loslassen in den Store. Den Undo-Schritt (`markStop`) setzt der Aufrufer zu Beginn.
 */
export class Translation {
	private readonly editor: BoardEditor
	private readonly ids: readonly string[]
	private readonly origin: Vec
	private readonly start: Start[]
	private readonly bounds: Box | undefined
	private readonly targets: Box[]

	constructor(editor: BoardEditor, ids: readonly string[], origin: Vec) {
		this.editor = editor
		this.ids = ids
		this.origin = origin
		const shapes = ids.map((id) => editor.store.get(id)).filter((s) => s !== undefined)
		this.start = shapes.map((s) => ({
			id: s.id,
			page: getShapePagePosition(s, editor.frames),
			parentId: s.parentId,
			x: s.x,
			y: s.y,
		}))
		this.bounds = unionBoxes(shapes.map((s) => editor.getPageBounds(s)))
		// Ziele einmal zu Beginn: sichtbare, nicht bewegte Shapes und sichtbare Frames.
		const view = editor.getViewportPageBounds()
		const moving = new Set(ids)
		this.targets = [
			...editor
				.getPageShapes()
				.filter((s) => !moving.has(s.id))
				.map((s) => editor.getPageBounds(s))
				.filter((b) => boxesIntersect(b, view)),
			...editor.frames.filter((f) => boxesIntersect(f, view)),
		]
	}

	update(point: Vec, { snap, axisLock }: TranslateOptions) {
		const { editor } = this
		let dx = point.x - this.origin.x
		let dy = point.y - this.origin.y
		if (axisLock) {
			if (Math.abs(dx) > Math.abs(dy)) dy = 0
			else dx = 0
		}
		let lines: ReturnType<typeof snapBox>['lines'] = []
		if (snap && this.bounds && this.targets.length > 0) {
			const moved = { ...this.bounds, x: this.bounds.x + dx, y: this.bounds.y + dy }
			const result = snapBox(moved, this.targets, editor.zoom)
			if (!(axisLock && dx === 0)) dx += result.offset.x
			if (!(axisLock && dy === 0)) dy += result.offset.y
			lines = result.lines
		}
		editor.setSnapLines(lines)
		this.moveTo(dx, dy)
	}

	/** Zurück an den Start (Escape); ein schon gedrosselt geschriebener Zwischenstand wird überschrieben. */
	cancel() {
		const { editor } = this
		const back = new Map<string, ShapePatch>()
		for (const s of this.start) back.set(s.id, { parentId: s.parentId, x: s.x, y: s.y })
		editor.setPreview(back)
		editor.commitPreview()
		editor.setSnapLines([])
	}

	end() {
		const { editor } = this
		editor.setSnapLines([])
		editor.commitPreview()
		// Pfeile an den bewegten Shapes wandern mit in deren Frame (sonst am alten Frame abgeschnitten).
		const arrows = getArrowsBoundTo(editor.store.getAll(), this.ids).map((a) => a.id)
		editor.assignParents([...this.ids, ...arrows])
	}

	private moveTo(dx: number, dy: number) {
		const { editor } = this
		const patches = new Map<string, ShapePatch>()
		for (const s of this.start) {
			const shape = editor.store.get(s.id)
			if (!shape) continue
			patches.set(s.id, editor.placeAt(shape, { x: s.page.x + dx, y: s.page.y + dy }))
		}
		editor.setPreview(patches)
	}
}
