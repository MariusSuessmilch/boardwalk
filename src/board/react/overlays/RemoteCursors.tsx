import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { pageToScreen } from '../../core'
import type { Peer, Presence } from '../../sync'
import { readableOn } from '../chrome/contrast'
import { useBoard, useEditorState } from '../editor/context'
import { LaserTrails } from './LaserTrails'

/** Was React von einem Zeiger rendert; die Lage setzt `place` direkt am DOM. */
interface CursorView {
	clientId: number
	userId: string
	name: string
	color: string
}

const NO_CURSORS: readonly CursorView[] = []
const noop = () => {}

/**
 * Sichtbare Zeiger (mit Cursor, auf dieser Seite) als Schnappschuss; eine neue Referenz gibt es nur, wenn jemand
 * kommt, geht, den Zeiger vom Board nimmt oder Name bzw. Farbe wechselt, nicht bei Bewegung.
 */
function cursorStore(presence: Presence | null, pageId: string) {
	let peers: readonly Peer[] | null = null
	let snapshot = NO_CURSORS
	let key = ''
	return {
		subscribe: (listener: () => void) =>
			presence ? presence.subscribePeers(() => listener()) : noop,
		get: (): readonly CursorView[] => {
			const next = presence?.getPeers() ?? null
			if (next === peers) return snapshot
			peers = next
			const views = (next ?? [])
				.filter((p) => p.cursor && p.pageId === pageId)
				.map((p) => ({
					clientId: p.clientId,
					userId: p.user.id,
					name: p.user.name,
					color: p.user.color,
				}))
			const nextKey = views
				.map((v) => `${v.clientId}\u0000${v.userId}\u0000${v.name}\u0000${v.color}`)
				.join('\u0001')
			if (nextKey !== key) {
				key = nextKey
				snapshot = views.length ? views : NO_CURSORS
			}
			return snapshot
		},
	}
}

/**
 * Zeiger der anderen (Presence) als Bildschirm-Overlay in konstanter Größe: Pfeil in der Nutzerfarbe und Name.
 * React rendert nur, wenn sich die Zeiger-Liste ändert (Kommen, Gehen, Name, Farbe); die Lage folgt Presence-Meldungen
 * (gebündelt je Bild) und der Kamera direkt am DOM. Darunter die Laser-Spuren.
 */
export function RemoteCursors() {
	const editor = useBoard()
	const presence = useEditorState((_s, e) => e.presence)
	const store = useMemo(() => cursorStore(presence, editor.pageId), [presence, editor])
	const cursors = useSyncExternalStore(store.subscribe, store.get)
	const refs = useRef(new Map<number, HTMLDivElement>())

	useLayoutEffect(() => {
		const place = () => {
			const camera = editor.camera.camera
			for (const peer of presence?.getPeers() ?? []) {
				const el = refs.current.get(peer.clientId)
				if (!el || !peer.cursor) continue
				const p = pageToScreen(camera, peer.cursor)
				el.style.transform = `translate(${p.x}px, ${p.y}px)`
			}
		}
		place()
		const offCamera = editor.camera.subscribe(place)
		const offPeers = presence?.subscribePeers(place)
		return () => {
			offCamera()
			offPeers?.()
		}
	}, [editor, presence, cursors])

	return (
		<div className="board-cursors" aria-hidden="true">
			<LaserTrails />
			{cursors.map((cursor) => (
				<div
					key={cursor.clientId}
					ref={(el) => {
						if (el) refs.current.set(cursor.clientId, el)
						else refs.current.delete(cursor.clientId)
					}}
					className="board-cursor"
					data-user-id={cursor.userId}
					style={{ color: cursor.color }}
				>
					<svg width="18" height="20" viewBox="0 0 18 20">
						<path
							d="M2 1.5 L2 16.5 L6 12.8 L8.8 18.6 L11.4 17.4 L8.7 11.7 L14.2 11.7 Z"
							fill="currentColor"
							stroke="#fff"
							strokeWidth="1.5"
							strokeLinejoin="round"
						/>
					</svg>
					<span
						className="board-cursor-name"
						style={{ background: cursor.color, color: readableOn(cursor.color) }}
					>
						{cursor.name}
					</span>
				</div>
			))}
		</div>
	)
}
