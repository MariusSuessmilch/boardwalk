import { useEffect, useRef } from 'react'
import { zoomAt } from '../../core'
import type { CameraController } from '../camera-controller'
import { FitIcon, HelpIcon, MinusIcon, PlusIcon } from './icons'

/** Faktor je Klick auf + bzw. − und Dauer der kleinen Kamerafahrt (ms). */
export const ZOOM_STEP = 1.25
const ZOOM_STEP_MS = 160

interface Props {
	controller: CameraController
	/** Einpassen: alles zeigen (Übersicht) */
	onFit: () => void
	/** Jede Zoom-Aktion hier ist eine eigene Kamera-Aktion (beendet das Folgen). */
	onUserCamera: () => void
	onHelp: () => void
}

/** Zoom-Leiste unten rechts wie auf Miro: Einpassen, −, Prozent, +, Hilfe. Die Prozentzahl folgt der Kamera am DOM. */
export function ZoomBar({ controller, onFit, onUserCamera, onHelp }: Props) {
	const levelRef = useRef<HTMLButtonElement>(null)

	useEffect(() => {
		const apply = ({ z }: { z: number }) => {
			if (levelRef.current) levelRef.current.textContent = `${Math.round(z * 100)} %`
		}
		apply(controller.camera)
		return controller.subscribe(apply)
	}, [controller])

	const zoomBy = (factor: number) => {
		onUserCamera()
		const { w, h } = controller.viewport
		void controller.animateTo(
			zoomAt(controller.camera, { x: w / 2, y: h / 2 }, factor),
			ZOOM_STEP_MS,
		)
	}

	return (
		<div className="board-zoom ui-panel" role="toolbar" aria-label="Zoom">
			<button
				type="button"
				className="ui-btn"
				data-zoom-fit=""
				aria-label="Alles zeigen"
				title="Alles zeigen (Übersicht)"
				onClick={onFit}
			>
				<FitIcon />
			</button>
			<button
				type="button"
				className="ui-btn"
				data-zoom-out=""
				aria-label="Verkleinern"
				title="Verkleinern"
				onClick={() => zoomBy(1 / ZOOM_STEP)}
			>
				<MinusIcon />
			</button>
			<button
				ref={levelRef}
				type="button"
				className="board-zoom-level"
				data-zoom-level=""
				aria-label="Zoom"
				title="Auf 100 % zoomen"
				onClick={() => zoomBy(1 / controller.camera.z)}
			/>
			<button
				type="button"
				className="ui-btn"
				data-zoom-in=""
				aria-label="Vergrößern"
				title="Vergrößern"
				onClick={() => zoomBy(ZOOM_STEP)}
			>
				<PlusIcon />
			</button>
			<span className="ui-sep" />
			<button
				type="button"
				className="ui-btn"
				data-help=""
				aria-label="Tastenkürzel"
				title="Tastenkürzel"
				onClick={onHelp}
			>
				<HelpIcon />
			</button>
		</div>
	)
}
