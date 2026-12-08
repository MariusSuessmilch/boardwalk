import { Fragment, memo, useMemo } from 'react'
import { folgenBild, type Folge } from './wege'
import './wege.css'

/**
 * Ebene unter den Folien mit Weiche, Spuren und Zusammenführung der zwei Wege (`wege.ts`). Nimmt keine Klicks an
 * (alles `pointer-events: none`), lässt sich nicht auswählen oder verschieben. Rendert nur neu, wenn sich die
 * Zoomstufe (`zoomStep`) ändert: Strich und Schrift bleiben auf dem Bildschirm gleich groß. Je Folge ein SVG.
 */
export const WegeLayer = memo(function WegeLayer({
	folgen,
	zoom,
}: {
	folgen: readonly Folge[]
	zoom: number
}) {
	const bilder = useMemo(() => folgen.map((f) => folgenBild(f, zoom)), [folgen, zoom])
	return (
		<div className="board-wege" aria-hidden="true">
			{bilder.map(({ key, box, pfeile, schilder }) => (
				<Fragment key={key}>
					<svg
						className="board-wege-svg"
						data-folge={key}
						style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
						viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
					>
						{pfeile.map((p) => (
							<g key={p.key} data-art={p.art} fill={p.farbe}>
								<path
									d={p.d}
									fill="none"
									stroke={p.farbe}
									strokeWidth={p.strich}
									strokeLinejoin="round"
								/>
								<polygon points={p.spitze.map((q) => `${q.x},${q.y}`).join(' ')} />
							</g>
						))}
					</svg>
					{schilder.map((s) => (
						<span
							key={s.key}
							className="board-weg-schild"
							style={{
								left: s.at.x,
								top: s.at.y,
								fontSize: s.fontSize,
								background: s.farbe,
								color: s.schrift,
							}}
						>
							{s.text}
						</span>
					))}
				</Fragment>
			))}
		</div>
	)
})
