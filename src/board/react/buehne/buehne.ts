import { useCallback, useState } from 'react'
import type { Box, Camera, Size } from '../../core'
import type { ConnectionStatus } from '../chrome/status'

/**
 * Bühne: Solange ich präsentiere (`session.followUserId` = ich), wird mein eigenes Fenster zur Bühne. Die Oberfläche
 * tritt zurück (buehne.css), unten bleibt die Bühnenleiste, außerhalb der aktuellen Folie liegt ein Schleier. Die
 * Kamera und die Einpass-Ränder bleiben, wie sie sind: Folgende spiegeln meinen Bildausschnitt mit ihren Panels.
 */

export interface Buehne {
	/** Bühne an (ich präsentiere) */
	an: boolean
	/** Werkzeugleiste trotz Bühne eingeblendet (für Anmerkungen); gilt nur für diese Bühne */
	werkzeuge: boolean
	umschaltenWerkzeuge: () => void
}

/** Zustand der Bühne; „Werkzeuge einblenden“ ist zu Beginn jeder Bühne aus. */
export function useBuehne(praesentiere: boolean): Buehne {
	const [werkzeuge, setWerkzeuge] = useState(false)
	const [warAn, setWarAn] = useState(praesentiere)
	// Ende der Bühne: Schalter zurück (Zustand während des Renderns angleichen statt per Effekt)
	if (warAn !== praesentiere) {
		setWarAn(praesentiere)
		if (!praesentiere) setWerkzeuge(false)
	}
	const umschaltenWerkzeuge = useCallback(() => setWerkzeuge((v) => !v), [])
	return { an: praesentiere, werkzeuge: praesentiere && werkzeuge, umschaltenWerkzeuge }
}

/**
 * Attribute der Hülle `.board-view` (display: contents) für buehne.css. `data-gestoert`: Stimmt die Verbindung nicht,
 * bleibt auf der Bühne der Kopf mit dem Verbindungsstatus sichtbar (wer präsentiert, muss das sehen).
 */
export function buehnenHuelle(buehne: Buehne, status: ConnectionStatus) {
	const gestoert = status !== 'synced' && status !== 'lokal'
	return {
		'data-buehne': buehne.an ? '' : undefined,
		'data-werkzeuge': buehne.werkzeuge ? '' : undefined,
		'data-gestoert': buehne.an && gestoert ? '' : undefined,
	}
}

/** So viel (Bildschirm-px) bleibt rund um die Folie frei: deckt Rundung und den 1-px-Umriss des Frames. */
export const LOCH_RAND = 1

/**
 * Loch im Schleier: der Frame auf dem Bildschirm bei dieser Kamera (ganze px, nach außen gerundet plus `LOCH_RAND`).
 * Beim Blättern rechnet BuehnenAbdeckung mit dem Fahrtziel: Dann steht das Loch ruhig an der eingepassten Stelle,
 * während die Folien darunter durchfahren.
 */
export function buehnenLoch(frame: Box, camera: Camera): Box {
	const { x, y, z } = camera
	const left = Math.floor((frame.x - x) * z) - LOCH_RAND
	const top = Math.floor((frame.y - y) * z) - LOCH_RAND
	const right = Math.ceil((frame.x + frame.w - x) * z) + LOCH_RAND
	const bottom = Math.ceil((frame.y + frame.h - y) * z) + LOCH_RAND
	return { x: left, y: top, w: right - left, h: bottom - top }
}

/**
 * Transforms der vier Schleier-Streifen (oben, unten, links, rechts) um das Loch. Jeder Streifen ist so groß wie das
 * Bild (transform-origin 0 0) und wird nur verschoben bzw. senkrecht gestaucht: kein Layout und kein Neuzeichnen,
 * auch nicht beim Zoomen auf der Bühne.
 */
export function schleierStreifen(loch: Box, viewport: Size): [string, string, string, string] {
	const { w, h } = viewport
	const unten = loch.y + loch.h
	const seiten = `scaleY(${loch.h / h})`
	return [
		`translate3d(0, ${loch.y - h}px, 0)`,
		`translate3d(0, ${unten}px, 0)`,
		`translate3d(${loch.x - w}px, ${loch.y}px, 0) ${seiten}`,
		`translate3d(${loch.x + loch.w}px, ${loch.y}px, 0) ${seiten}`,
	]
}
