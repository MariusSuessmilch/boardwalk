import { memo, type CSSProperties } from 'react'
import { boxContains } from '../../core'
import type { Box } from '../../core'
import type { FrameLayout } from '../layout'
import { EyeOffIcon } from './icons'
import { t } from '../../../i18n'

interface Props {
	layouts: readonly FrameLayout[]
	hidden: ReadonlySet<string>
	staff: boolean
}

/** Schriftgröße der Hinweise relativ zum Frame (Weltebene): bei eingepasster Folie gut lesbar. */
const HINT_SCALE = 0.035
/** Staff-Hinweis auf der gedimmten Folie: kleine Statuspille (bei eingepasster Folie rund 13 px), keine Schlagzeile. */
const STAFF_HINT_SCALE = 0.018

const boxStyle = (b: Box, fontSize?: number): CSSProperties => ({
	left: b.x,
	top: b.y,
	width: b.w,
	height: b.h,
	fontSize,
})

/**
 * Was eine Teilnehmer-Abdeckung verdeckt (Seite): der Frame selbst plus Link-Pillen und Kopiertext-Karten,
 * die außerhalb des Frames liegen. Verbinder bleiben sichtbar, sie führen zu anderen Frames.
 */
function coverBoxes(layout: FrameLayout): Box[] {
	const { frame } = layout
	const frameBox = { x: frame.x, y: frame.y, w: frame.w, h: frame.h }
	const local = [...layout.pills.map((p) => p.box), ...layout.docs.map((d) => d.box)]
	const outside = local
		.map((b) => ({ x: frame.x + b.x, y: frame.y + b.y, w: b.w, h: b.h }))
		.filter((b) => !boxContains(frameBox, b))
	return [frameBox, ...outside]
}

/**
 * Abdeckung ausgeblendeter Frames in der Weltebene (bewegt sich mit der Kamera ohne eigenes Rendern).
 * Teilnehmer: deckend, fängt Klicks ab (Folie, Pillen, Karten und Arbeits-Shapes darunter bleiben verborgen
 * und unbedienbar). Staff: Folie gedimmt mit Hinweis, Klicks gehen durch.
 */
export const HiddenCovers = memo(function HiddenCovers({ layouts, hidden, staff }: Props) {
	if (hidden.size === 0) return null
	const covered = layouts.filter((l) => hidden.has(l.frame.id))
	return (
		<div className="kurs-covers">
			{covered.map((layout) => {
				const { frame } = layout
				const fontSize = Math.min(frame.w, frame.h) * HINT_SCALE
				if (staff) {
					return (
						<div
							key={frame.id}
							className="kurs-dim"
							data-frame-id={frame.id}
							style={boxStyle(frame, Math.min(frame.w, frame.h) * STAFF_HINT_SCALE)}
						>
							<span className="kurs-cover-hint">
								<EyeOffIcon />
								{t('Hidden from participants', 'Für Teilnehmer ausgeblendet')}
							</span>
						</div>
					)
				}
				const [main, ...extra] = coverBoxes(layout)
				return (
					<div key={frame.id} className="kurs-cover-group" data-frame-id={frame.id}>
						<div className="kurs-cover" data-kurs-cover="" style={boxStyle(main, fontSize)}>
							<span className="kurs-cover-hint">
								<EyeOffIcon />
								{t('This slide is hidden right now', 'Diese Folie ist gerade ausgeblendet')}
							</span>
						</div>
						{extra.map((b, i) => (
							<div key={i} className="kurs-cover" data-kurs-cover="" style={boxStyle(b)} />
						))}
					</div>
				)
			})}
		</div>
	)
})
