import { t } from '../../../i18n'
import { memo, useEffect, useRef, useState } from 'react'
import { PAGE_UNIT } from '../../core'
import { groesseText } from '../layout'
import { downloadDateiname, downloadUrl } from '../media/download'
import { safeAssetSrc } from '../media/embeds'
import { shapeAttrs } from './attrs'
import { DownloadGlyph } from './DownloadKnopf'
import { useDruckModus } from './druck-modus'
import { artDerDatei, FILE_BASE_W, FILE_HEAD_H } from './file'
import { DateiKopf } from './FileShape'
import { VIDEO_BAR_HEIGHT } from './media'
import type { ShapeViewProps } from './views'

/**
 * Hochgeladenes Video: dunkle Leiste oben (Griff zum Auswählen und Verschieben, Name, Art und Größe, Link zum
 * Herunterladen), darunter die schwarze Fläche mit Abspielknopf. Erst der Klick hängt den Player ein (Bedienelemente
 * des Browsers, `preload="none"`, Vorbild `VideoCard`); das Video selbst behält seine Klicks, das Board wählt dort nichts
 * aus. Klein auf dem Bildschirm oder außerhalb des Bildes ist der Player weg. Druckansicht: Karte mit Name und Art.
 */
export const VideoShape = memo(function VideoShape({
	shape,
	erasing,
	small,
}: ShapeViewProps<'video'>) {
	const druck = useDruckModus()
	const { w, h, name, bytes } = shape.props
	const src = safeAssetSrc(shape.props.src, { gruppen: ['video'] })
	const [laeuft, setLaeuft] = useState(false)
	const [fehler, setFehler] = useState(false)
	if (small && laeuft) setLaeuft(false)
	const unit = PAGE_UNIT
	const art = artDerDatei(src, name)
	const anzeige = name || 'Video'
	const href = src ? downloadUrl(src, name) : null

	if (druck) {
		const scale = w / FILE_BASE_W
		return (
			<div
				className="board-shape board-videoshape board-videoshape-druck"
				{...shapeAttrs(shape.id, false, erasing)}
				style={{ left: shape.x, top: shape.y, width: w, height: h }}
			>
				<div
					className="board-file-card"
					data-gruppe="video"
					style={{
						width: FILE_BASE_W,
						height: FILE_HEAD_H,
						top: Math.max(0, (h - FILE_HEAD_H * scale) / 2),
						transform: `scale(${scale})`,
					}}
				>
					<DateiKopf src={src} name={anzeige} bytes={bytes} gruppe="video" link={false} />
				</div>
			</div>
		)
	}

	return (
		<div
			className="board-shape board-videoshape"
			{...shapeAttrs(shape.id, false, erasing)}
			style={{ left: shape.x, top: shape.y, width: w, height: h, borderRadius: 8 * unit }}
		>
			<div
				className="board-pdf-bar board-videoshape-bar"
				style={{
					height: VIDEO_BAR_HEIGHT,
					fontSize: 13 * unit,
					gap: 8 * unit,
					padding: `0 ${10 * unit}px`,
				}}
			>
				<span className="board-videoshape-title" title={anzeige}>
					▶ {anzeige}
				</span>
				<span className="board-videoshape-art">
					{art ? t(art.bezeichnungEn, art.bezeichnung) : 'Video'}
					{bytes > 0 ? ` · ${groesseText(bytes)}` : ''}
				</span>
				{href && (
					<a
						className="board-pdf-download board-videoshape-download"
						data-testid="datei-herunterladen"
						href={href}
						download={downloadDateiname(src, name) ?? undefined}
						draggable={false}
						style={{ padding: `${5 * unit}px ${10 * unit}px`, borderRadius: 6 * unit }}
					>
						<DownloadGlyph />
						{t('Download', 'Herunterladen')}
					</a>
				)}
			</div>
			<div className="board-videoshape-stage" style={{ fontSize: 14 * unit }}>
				{!src ? (
					<span className="board-media-error">
						{t('Could not load the video', 'Video nicht ladbar')}
					</span>
				) : laeuft ? (
					<Player src={src} onFehler={() => setFehler(true)} />
				) : small ? null : (
					<button
						type="button"
						className="board-videoshape-start"
						data-testid="video-start"
						aria-label={t(`Play video: ${anzeige}`, `Video abspielen: ${anzeige}`)}
						onClick={() => {
							setFehler(false)
							setLaeuft(true)
						}}
					>
						<span className="board-videoshape-play" aria-hidden="true">
							<svg viewBox="0 0 24 24">
								<path d="M8 5.5v13l11-6.5z" fill="currentColor" />
							</svg>
						</span>
					</button>
				)}
				{fehler && (
					<span className="board-videoshape-fehler">
						{t(
							'This video cannot be played here. You can download it.',
							'Das Video lässt sich hier nicht abspielen. Herunterladen geht.',
						)}
					</span>
				)}
			</div>
		</div>
	)
})

/** Der Player: Quelle im Effekt gesetzt und beim Aushängen entfernt (gibt Puffer und Decoder frei). */
function Player({ src, onFehler }: { src: string; onFehler: () => void }) {
	const ref = useRef<HTMLVideoElement>(null)
	useEffect(() => {
		const el = ref.current
		if (!el) return
		el.src = src
		void el.play()?.catch(() => {})
		return () => {
			el.pause()
			el.removeAttribute('src')
			el.load()
		}
	}, [src])
	return (
		<video
			ref={ref}
			className="board-videoshape-player"
			preload="none"
			controls
			playsInline
			onError={onFehler}
		/>
	)
}
