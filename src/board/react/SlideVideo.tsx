import { memo, useEffect, useRef, useState } from 'react'
import { isVideoPlayerUrl } from '../../../server/content/video-embed'
import { t } from '../../i18n'
import type { ContentSlideVideo } from '../content/types'
import type { ZoomSource } from './copy-buttons'
import './slide-video.css'

interface Props {
	video: ContentSlideVideo
	/** Only on the slide that is shown: leaving it stops the video and releases the player. */
	active: boolean
	zoom?: ZoomSource
}

/** Limits of the width in which the player is laid out before it is scaled to the area. */
const MIN_PLAYER_WIDTH = 320
const MAX_PLAYER_WIDTH = 1280

/**
 * Video in an area of the slide (`ContentFrame.slideVideos`). Until somebody presses play the slide's own picture shows,
 * and nothing is loaded from YouTube or Google Drive. Everybody plays for themselves, nothing goes into the Y.Doc.
 */
export const SlideVideo = memo(function SlideVideo({ video, active, zoom }: Props) {
	const root = useRef<HTMLDivElement>(null)
	// Width of the player while it plays: the size of the area on the screen at the click, so its controls have the
	// size they have everywhere else, on a phone too. Null: not playing.
	const [playerWidth, setPlayerWidth] = useState<number | null>(null)
	const playing = playerWidth !== null
	const [failed, setFailed] = useState(false)
	if (!active && playing) setPlayerWidth(null)
	const { box, title, url, embed, subtitles } = video
	const width = playerWidth ?? MAX_PLAYER_WIDTH
	const scale = box.w / width
	const player = { width, height: box.h / scale, transform: `scale(${scale})` }

	// Board units per screen pixel, for the close button
	useEffect(() => {
		if (!zoom) return
		const set = (z: number) => root.current?.style.setProperty('--video-inv-z', String(1 / z))
		set(zoom.camera.z)
		return zoom.subscribe((camera) => set(camera.z))
	}, [zoom])

	return (
		<div
			ref={root}
			className="board-slide-video"
			data-slide-video={video.nr}
			data-playing={playing || undefined}
			style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
		>
			{!playing && active && (
				<button
					type="button"
					className="board-slide-video-start"
					aria-label={t(`Play video: ${title}`, `Video abspielen: ${title}`)}
					onClick={() => {
						setFailed(false)
						const onScreen = box.w * (zoom?.camera.z ?? MAX_PLAYER_WIDTH / box.w)
						setPlayerWidth(Math.min(MAX_PLAYER_WIDTH, Math.max(MIN_PLAYER_WIDTH, onScreen)))
					}}
				/>
			)}
			{playing && url && (
				<FilePlayer
					src={url}
					subtitles={subtitles}
					style={player}
					onError={() => {
						setFailed(true)
						setPlayerWidth(null)
					}}
				/>
			)}
			{playing && embed && isVideoPlayerUrl(embed) && (
				<iframe
					src={`${embed}${embed.includes('youtube') ? `${embed.includes('?') ? '&' : '?'}autoplay=1&rel=0` : ''}`}
					title={title}
					allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
					allowFullScreen
					sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
					referrerPolicy="strict-origin-when-cross-origin"
					style={player}
				/>
			)}
			{playing && (
				<button
					type="button"
					className="board-slide-video-close"
					aria-label={t('Close video', 'Video schließen')}
					onClick={() => setPlayerWidth(null)}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path
							d="M6 6l12 12M18 6L6 18"
							stroke="currentColor"
							strokeWidth="2.5"
							strokeLinecap="round"
						/>
					</svg>
				</button>
			)}
			{failed && (
				<p className="board-slide-video-failed" role="status">
					{t('The video is not available here.', 'Das Video ist hier nicht verfügbar.')}
				</p>
			)}
		</div>
	)
})

/** The source is set by hand and taken away again on unmount: that releases buffer and decoder. */
function FilePlayer({
	src,
	subtitles,
	style,
	onError,
}: {
	src: string
	subtitles?: string
	style: React.CSSProperties
	onError: () => void
}) {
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
		<video ref={ref} controls playsInline preload="none" onError={onError} style={style}>
			{subtitles && (
				<track kind="subtitles" src={subtitles} label={t('Subtitles', 'Untertitel')} default />
			)}
		</video>
	)
}
