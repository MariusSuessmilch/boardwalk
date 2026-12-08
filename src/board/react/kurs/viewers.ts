import type { Box } from '../../core'

/** Was die Zählung von einem Peer braucht (passt zu `Peer` aus der Presence). */
export interface ViewerPeer {
	user: { id: string }
	pageId?: string
	viewport?: Box
}

/**
 * Wie viele Personen (je userId einmal, ohne mich) gerade meine Ansicht sehen: Ihr Ausschnitt liegt auf derselben Seite,
 * seine Mitte in meinem Ausschnitt, und der Maßstab ist ungefähr meiner. So sieht der Ausschnitt einer folgenden Person
 * aus (das Folgen zentriert meinen Ausschnitt in ihrem Fenster, eine Kante passt genau); wer selbst navigiert oder in
 * die Übersicht zoomt, fällt heraus. Ob jemand Teilnehmer ist, weiß die Presence nicht.
 */
export function countViewers(mine: Box, pageId: string, peers: readonly ViewerPeer[]): number {
	if (mine.w <= 0 || mine.h <= 0) return 0
	const ids = new Set<string>()
	for (const { user, pageId: page, viewport: v } of peers) {
		if (!v || (page ?? pageId) !== pageId) continue
		const cx = v.x + v.w / 2
		const cy = v.y + v.h / 2
		if (cx < mine.x || cx > mine.x + mine.w || cy < mine.y || cy > mine.y + mine.h) continue
		const scale = Math.min(v.w / mine.w, v.h / mine.h)
		if (scale < 0.5 || scale > 2) continue
		ids.add(user.id)
	}
	return ids.size
}
