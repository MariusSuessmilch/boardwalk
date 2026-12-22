import { t } from '../../i18n'
import { memo, useEffect, useRef, useState } from 'react'
import { VIDEO_PLAYER_WIDTH } from './constants'
import type { PlacedVideo } from './layout'

interface Props {
	card: PlacedVideo
	/**
	 * Darf die Karte ein Bild zeigen und spielen? Nein in der Übersicht (kleines Vorschaubild des Frames) und wenn der
	 * Frame aus dem Bild gecullt ist: Dann steht nur die Fläche, ein laufendes Video wird angehalten und freigegeben.
	 */
	active: boolean
}

/**
 * Erklärvideo über den Folien eines Onlinekurs-Bausteins (`ContentFrame.videos`): Kopf mit Titel und Folien, darunter
 * das Standbild mit Abspielknopf. Erst der Klick hängt den Player ein (`preload="none"`, Bedienelemente des Browsers,
 * Untertitel aus der VTT-Datei zuschaltbar); jede Person spielt für sich, nichts geht ins Y.Doc. Wie die Kopiertext-Karten
 * gehört die Karte zum Inhalt: nicht verschiebbar, nicht löschbar.
 */
export const VideoCard = memo(function VideoCard({ card, active }: Props) {
	const { video, box, screen, titel, unterzeile } = card
	const [laeuft, setLaeuft] = useState(false)
	const [fehler, setFehler] = useState(false)
	if (!active && laeuft) setLaeuft(false)

	return (
		<div
			className="board-video"
			data-board-video={video.baustein}
			style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
		>
			<div className="board-video-kopf">
				<span className="board-video-titel" title={video.titel}>
					{titel}
				</span>
				{unterzeile && <span className="board-video-zeile">{unterzeile}</span>}
			</div>
			<div
				className="board-video-bild"
				style={{ left: screen.x, top: screen.y, width: screen.w, height: screen.h }}
			>
				{laeuft ? (
					<Player card={card} onFehler={() => setFehler(true)} />
				) : active ? (
					<button
						type="button"
						className="board-video-start"
						aria-label={t(`Play video: ${video.titel}`, `Video abspielen: ${video.titel}`)}
						onClick={() => {
							setFehler(false)
							setLaeuft(true)
						}}
					>
						<img src={video.poster} alt="" loading="lazy" decoding="async" draggable={false} />
						<span className="board-video-play" aria-hidden="true">
							<svg viewBox="0 0 24 24">
								<path d="M8 5.5v13l11-6.5z" fill="currentColor" />
							</svg>
						</span>
					</button>
				) : null}
				{fehler && (
					<span className="board-video-fehler">
						{t('This video is not available here.', 'Das Video ist hier nicht verfügbar.')}
					</span>
				)}
			</div>
		</div>
	)
})

/** Der Player: in fester CSS-Breite gesetzt und auf die Bildfläche skaliert; beim Aushängen angehalten und freigegeben. */
function Player({ card, onFehler }: { card: PlacedVideo; onFehler: () => void }) {
	const { video, screen } = card
	const ref = useRef<HTMLVideoElement>(null)
	const scale = screen.w / VIDEO_PLAYER_WIDTH

	// Quelle von Hand setzen und beim Aushängen wieder nehmen (gibt Puffer und Decoder frei); im StrictMode läuft der
	// Effekt zweimal, die Quelle kommt deshalb hier und nicht als Attribut.
	useEffect(() => {
		const el = ref.current
		if (!el) return
		el.src = video.video
		void el.play()?.catch(() => {})
		return () => {
			el.pause()
			el.removeAttribute('src')
			el.load()
		}
	}, [video.video])

	return (
		<video
			ref={ref}
			className="board-video-player"
			poster={video.poster}
			preload="none"
			controls
			playsInline
			onError={onFehler}
			style={{
				width: VIDEO_PLAYER_WIDTH,
				height: screen.h / scale,
				transform: `scale(${scale})`,
			}}
		>
			<track kind="subtitles" src={video.untertitel} srcLang="de" label="Deutsch" />
		</video>
	)
}
