import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { FollowController, type BoardIdentity, type KursState } from '../../sync'
import type { BoardEditor } from '../editor/BoardEditor'
import { isStaffIdentity } from './gating'

/** Jede Folgen-Kamera wird kurz angefahren; so wirken 30-Hz-Updates der Presence flüssig. */
export const FOLLOW_ANIMATION_MS = 160

/**
 * FollowController für die eigene Identität (whoami): `followUserId` aus dem Kurs-Zustand, Ausschnitte aus
 * der Presence, Kamera des Editors. Nach Größenänderung des Boards wird neu eingepasst.
 *
 * Mit `praesentieren = false` (Schalter `praesentieren.ts`) wird ein gesetztes `followUserId` ignoriert; gezieltes
 * Folgen einer Person bleibt.
 *
 * Der Controller hängt nur an Identität, Kurs und Kamera. Bekommt der Editor nach einem Reset eine neue Presence,
 * wird nur die Peer-Quelle umgehängt; Opt-out und manuelles Folgen bleiben erhalten.
 */
export function useFollowController(
	editor: BoardEditor,
	kurs: KursState | null,
	me: BoardIdentity | null,
	praesentieren = true,
): FollowController | null {
	const presence = useSyncExternalStore(editor.subscribe, () => editor.presence)
	const hasPresence = presence !== null
	const camera = editor.camera

	// Der Controller selbst hat keine Nebenwirkungen; verdrahtet wird im Effekt.
	const follow = useMemo(
		() =>
			kurs && me && hasPresence
				? new FollowController({
						myUserId: me.userId,
						isStaff: isStaffIdentity(me),
						getViewportSize: () => camera.viewport,
						// v1 hat eine Seite; der Ausschnitt des Ziels gilt immer auf ihr.
						setCamera: (target) => void camera.animateTo(target, FOLLOW_ANIMATION_MS),
					})
				: null,
		[camera, kurs, me, hasPresence],
	)

	useEffect(() => {
		if (!follow || !kurs) return
		const readBroadcast = () => follow.setBroadcast(praesentieren ? kurs.getFollowUserId() : null)
		readBroadcast()
		const offSession = kurs.subscribeSession(readBroadcast)
		let size = camera.viewport
		const offCamera = camera.subscribe((_camera, viewport) => {
			if (viewport.w === size.w && viewport.h === size.h) return
			size = viewport
			follow.refresh()
		})
		return () => {
			offSession()
			offCamera()
		}
	}, [follow, kurs, camera, praesentieren])

	// Peers der aktuellen Presence (nach einem Reset die der neuen Generation)
	useEffect(() => {
		if (!follow || !presence) return
		follow.setPeers(presence.getPeers())
		return presence.subscribePeers((peers) => follow.setPeers(peers))
	}, [follow, presence])

	return follow
}
