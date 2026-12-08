import * as Y from 'yjs'
import { BoardStore } from '../../core'
import type { FrameBox } from '../../core'
import type { BoardRole } from '../../sync'
import { BoardEditor } from './BoardEditor'
import type { KeyInput, PointerInput } from './types'

/** Test-Helfer für Editor und Werkzeuge: Kamera z = 1 im Ursprung (Bildschirm = Seite), ein Frame rechts. */

export const PAGE = 'page:automation'
export const FRAME: FrameBox = { id: 'frame:a', x: 5000, y: 0, w: 3200, h: 2400 }

export type Mods = Partial<Pick<PointerInput, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>>

export const ptr = (x: number, y: number, mods: Mods = {}): PointerInput => ({
	point: { x, y },
	button: 0,
	pointerId: 1,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
	...mods,
})

export const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
	key: k,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
	...mods,
})

export function setup(
	role: BoardRole = 'teilnehmer',
	doc = new Y.Doc(),
	frames: readonly FrameBox[] = [FRAME],
) {
	const store = new BoardStore(doc)
	const editor = new BoardEditor({ frames, pageId: PAGE, store })
	editor.camera.camera = { x: 0, y: 0, z: 1 }
	editor.camera.viewport = { w: 10000, h: 6000 }
	editor.setMe({ userId: 'u-ich', name: 'Ich', role })
	return { doc, store, editor }
}

export function click(editor: BoardEditor, x: number, y: number, mods: Mods = {}) {
	editor.pointerDown(ptr(x, y, mods))
	editor.pointerUp(ptr(x, y, mods))
}

export function drag(
	editor: BoardEditor,
	from: [number, number],
	to: [number, number],
	mods: Mods = {},
	{ release = true, steps = 4 }: { release?: boolean; steps?: number } = {},
) {
	editor.pointerDown(ptr(from[0], from[1], mods))
	for (let i = 1; i <= steps; i++) {
		const t = i / steps
		editor.pointerMove(ptr(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, mods))
	}
	if (release) editor.pointerUp(ptr(to[0], to[1], mods))
}
