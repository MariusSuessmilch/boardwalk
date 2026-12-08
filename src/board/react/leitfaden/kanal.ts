/**
 * Leitfaden-Fenster (Route /leitfaden) ↔ Board im selben Browser: Das Board meldet die aktuelle Folie, sein Modul und, bei
 * öffentlichem Leitfaden, dessen Adresse
 * (Staff wechselt das Board im Menü), das Fenster fragt beim Öffnen nach. Ein BroadcastChannel reicht nur über Tabs und Fenster desselben Browsers (wie beim alten
 * /notes); so kann der Leitfaden auf einem zweiten Bildschirm stehen, der beim Teilen nicht im Bild ist.
 */

export const KANAL = 'kurs-board-leitfaden'

export type KanalNachricht =
	/** Board → Fenster: aktuelle Folie (`null` = Übersicht) und Modul des Boards */
	| { typ: 'folie'; frameId: string | null; modul?: string; url?: string }
	/** Fenster → Board: bitte aktuelle Folie melden */
	| { typ: 'frage' }

/** Modulname wie ein Ordner unter public/board-content/ (content/modul.ts, hier eigenständig: eigener Chunk) */
const MODUL_NAME = /^[a-z0-9-]{1,40}$/

/**
 * Öffentlicher Leitfaden eines Kurses (`manifest.leitfaden.url`): die Datei des Pakets oder eines eingefrorenen Standes.
 * Nur dieses Muster wird geladen, das Fenster holt nie eine beliebige Adresse.
 */
const OEFFENTLICHE_URL =
	/^\/board(?:-content\/[a-z0-9-]{1,40}|\/inhalt\/[a-z0-9-]{1,40}@[0-9a-f]{12})\/leitfaden-oeffentlich\.json$/

export function istNachricht(data: unknown): data is KanalNachricht {
	if (!data || typeof data !== 'object') return false
	const n = data as { typ?: unknown; frameId?: unknown; modul?: unknown; url?: unknown }
	return (
		n.typ === 'frage' ||
		(n.typ === 'folie' &&
			(n.frameId === null || typeof n.frameId === 'string') &&
			(n.modul === undefined || (typeof n.modul === 'string' && MODUL_NAME.test(n.modul))) &&
			(n.url === undefined || (typeof n.url === 'string' && OEFFENTLICHE_URL.test(n.url))))
	)
}

export interface Kanal {
	senden: (nachricht: KanalNachricht) => void
	schliessen: () => void
}

/** `null`, wenn der Browser keinen BroadcastChannel kennt. */
export function oeffneKanal(onNachricht: (nachricht: KanalNachricht) => void): Kanal | null {
	if (typeof BroadcastChannel === 'undefined') return null
	const kanal = new BroadcastChannel(KANAL)
	kanal.onmessage = (e: MessageEvent) => {
		if (istNachricht(e.data)) onNachricht(e.data)
	}
	return {
		senden: (nachricht) => kanal.postMessage(nachricht),
		schliessen: () => kanal.close(),
	}
}
