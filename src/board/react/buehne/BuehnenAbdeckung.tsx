import { useLayoutEffect, useRef } from 'react'
import type { Box } from '../../core'
import type { CameraController } from '../camera-controller'
import { buehnenLoch, schleierStreifen } from './buehne'

interface Props {
	controller: CameraController
	/** aktuelle Folie (Seitenkoordinaten); `null` = kein Schleier (keine Bühne oder keine Folie im Bild) */
	frame: Box | null
}

/** Zuletzt geschriebenes Loch samt Bildgröße (die Streifen hängen an beiden). */
type Stand = Box & { vw: number; vh: number }

const gleich = (a: Stand, b: Stand) =>
	a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.vw === b.vw && a.vh === b.vh

/**
 * Schleier der Bühne: deckt alles außerhalb der aktuellen Folie mit der Board-Farbe ab (Nachbarfolien nur noch als
 * Ahnung), in Bildschirmkoordinaten über dem Board und unter der Oberfläche; Zeiger gehen durch.
 *
 * Vier Streifen um ein Loch (`buehnenLoch`), nur per Transform gesetzt. Das Loch folgt der Kamera ohne React-Render.
 * Beim Blättern (neue Folie, Kamera fährt) steht es am Fahrtziel still und die Folien fahren darunter durch; sonst
 * (Zoomen, Verschieben, Neu-Einpassen derselben Folie) hängt es an der Folie und folgt jedem Bild. Hat die neue Folie
 * eine andere Lochgröße (Ergebniswand), gleitet das Loch in der Dauer der Kamerafahrt mit (`data-gleiten`).
 */
export function BuehnenAbdeckung({ controller, frame }: Props) {
	const ref = useRef<HTMLDivElement>(null)
	const stand = useRef<Stand | null>(null)
	const vorige = useRef<Box | null>(null)

	useLayoutEffect(() => {
		const el = ref.current
		if (!el || !frame) {
			stand.current = null
			vorige.current = null
			return
		}
		const streifen = [...el.children] as HTMLElement[]
		// Blättern: Die Folie wechselt, während die Kamera schon zu ihr fährt (goTo setzt beides im selben Klick)
		let amZiel = vorige.current !== null && vorige.current !== frame && controller.animating
		vorige.current = frame
		/** `gleiten`: Folienwechsel (aus React), sonst ein Kamerabild (direkt, ohne Übergang) */
		const setzen = (gleiten: boolean) => {
			const { w, h } = controller.viewport
			if (w === 0 || h === 0) return
			if (amZiel && !controller.animating) amZiel = false
			const loch = buehnenLoch(frame, amZiel ? controller.target : controller.camera)
			const neu: Stand = { ...loch, vw: w, vh: h }
			const alt = stand.current
			if (alt && gleich(alt, neu)) return
			el.toggleAttribute('data-gleiten', gleiten && alt !== null)
			schleierStreifen(loch, { w, h }).forEach((t, i) => (streifen[i].style.transform = t))
			stand.current = neu
		}
		setzen(true)
		return controller.subscribe(() => setzen(false))
	}, [controller, frame])

	return (
		<div
			ref={ref}
			className="buehne-abdeckung"
			data-buehne-abdeckung=""
			data-aktiv={frame ? '' : undefined}
			aria-hidden="true"
		>
			<div />
			<div />
			<div />
			<div />
		</div>
	)
}
