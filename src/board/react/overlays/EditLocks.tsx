import { t } from '../../../i18n'
import { useMemo, useSyncExternalStore, type CSSProperties } from 'react'
import type { Peer, Presence } from '../../sync'
import { readableOn } from '../chrome/contrast'
import { useBoard, useEditorState, useShapesVersion } from '../editor/context'

interface LockView {
	clientId: number
	shapeId: string
	name: string
	color: string
}

const NO_LOCKS: readonly LockView[] = []

/**
 * Bearbeitungssperren der anderen (Presence-Feld `editing`) als Schnappschuss. Eine neue Referenz gibt es nur, wenn
 * eine Sperre kommt, geht oder wechselt, nicht bei jeder Zeigerbewegung der anderen.
 */
function lockStore(presence: Presence | null) {
	let seen: readonly Peer[] | null = null
	let snapshot = NO_LOCKS
	return {
		subscribe: (listener: () => void) => presence?.subscribePeers(listener) ?? (() => {}),
		get: (): readonly LockView[] => {
			const peers = presence?.getPeers() ?? null
			if (peers === seen) return snapshot
			seen = peers
			const next: LockView[] = []
			for (const p of peers ?? []) {
				if (p.editing) {
					next.push({
						clientId: p.clientId,
						shapeId: p.editing,
						name: p.user.name,
						color: p.user.color,
					})
				}
			}
			const same =
				next.length === snapshot.length &&
				next.every((v, i) => {
					const o = snapshot[i]
					return (
						o.clientId === v.clientId &&
						o.shapeId === v.shapeId &&
						o.name === v.name &&
						o.color === v.color
					)
				})
			if (!same) snapshot = next.length > 0 ? next : NO_LOCKS
			return snapshot
		},
	}
}

/**
 * „wird bearbeitet von …“ an Shapes, deren Text gerade jemand anderes bearbeitet: dünner Rahmen und Namensschild in
 * der Farbe der Person (wie ihr Zeiger), Größe über `--inv-z` konstant. Steht in `SelectionOverlay` (Seitenkoordinaten)
 * und folgt so der Shape, wenn sie jemand verschiebt. Bearbeiten lässt der Editor diese Shapes nicht (`getEditLock`).
 */
export function EditLocks() {
	const editor = useBoard()
	useShapesVersion()
	const presence = useEditorState((_s, e) => e.presence)
	const store = useMemo(() => lockStore(presence), [presence])
	const locks = useSyncExternalStore(store.subscribe, store.get)
	return (
		<>
			{locks.map((lock) => {
				const shape = editor.getShape(lock.shapeId)
				if (!shape || shape.pageId !== editor.pageId || editor.isBlocked(shape)) return null
				const b = editor.getPageBounds(shape)
				return (
					<div
						key={lock.clientId}
						className="board-edit-lock"
						data-edit-lock={lock.shapeId}
						style={
							{
								left: b.x,
								top: b.y,
								width: b.w,
								height: b.h,
								'--lock-color': lock.color,
							} as CSSProperties
						}
					>
						<span
							className="board-edit-lock-name"
							style={{ background: lock.color, color: readableOn(lock.color) }}
						>
							{t('being edited by', 'wird bearbeitet von')} {lock.name}
						</span>
					</div>
				)
			})}
		</>
	)
}
