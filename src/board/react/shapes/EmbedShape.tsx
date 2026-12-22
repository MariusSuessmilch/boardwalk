import { t } from '../../../i18n'
import { memo, useEffect, useState } from 'react'
import { boxesIntersect, PAGE_UNIT } from '../../core'
import type { ShapeOf } from '../../core'
import type { BoardEditor } from '../editor/BoardEditor'
import { useBoard } from '../editor/context'
import { isAllowedEmbedUrl, toEmbed } from '../media/embeds'
import { shapeAttrs } from './attrs'
import { EMBED_BAR_HEIGHT, EMBED_LIVE_PX, EMBED_PADDING } from './media'
import type { ShapeViewProps } from './views'

/**
 * Läuft das iframe? Nur, wenn die Einbettung auf dem Bildschirm mindestens EMBED_LIVE_PX groß ist und das Bild
 * schneidet; prüft bei jeder Kamerabewegung (ohne Neurendern, solange sich nichts ändert).
 */
function useLive(editor: BoardEditor, shape: ShapeOf<'embed'>): boolean {
	const [live, setLive] = useState(false)
	useEffect(() => {
		const check = () => {
			const bounds = editor.getPageBounds(shape)
			const big = Math.max(bounds.w, bounds.h) * editor.zoom >= EMBED_LIVE_PX
			setLive(big && boxesIntersect(bounds, editor.getViewportPageBounds()))
		}
		check()
		return editor.camera.subscribe(check)
	}, [editor, shape])
	return live
}

/**
 * Eingebetteter Player (YouTube, Google Drive), bedienbar: Klicks ins iframe bleiben im iframe und werden nie zur
 * Board-Auswahl. Ausgewählt und verschoben wird über die Leiste oben und den schmalen Rahmen (dort liegen auch die
 * Eck-Griffe). Nur bekannte Player-URLs werden geladen, und nur, solange die Einbettung groß genug im Bild ist
 * (`useLive`); sonst steht ein Platzhalter da und das iframe (eigener Renderer-Prozess) ist entladen.
 */
export const EmbedShape = memo(function EmbedShape({ shape, erasing }: ShapeViewProps<'embed'>) {
	const editor = useBoard()
	const { w, h, url } = shape.props
	const allowed = isAllowedEmbedUrl(url)
	const label = (allowed && toEmbed(url)?.label) || t('Embed', 'Einbettung')
	const live = useLive(editor, shape)
	return (
		<div
			className="board-shape board-embed"
			{...shapeAttrs(shape.id, false, erasing)}
			data-live={live ? '' : undefined}
			style={{
				left: shape.x,
				top: shape.y,
				width: w,
				height: h,
				padding: `${EMBED_BAR_HEIGHT}px ${EMBED_PADDING}px ${EMBED_PADDING}px`,
				borderRadius: 8 * PAGE_UNIT,
			}}
		>
			<div
				className="board-embed-bar"
				style={{ height: EMBED_BAR_HEIGHT, fontSize: 13 * PAGE_UNIT, paddingLeft: 10 * PAGE_UNIT }}
			>
				▶ {label}
			</div>
			{!allowed ? (
				<span className="board-media-error" style={{ fontSize: 14 * PAGE_UNIT }}>
					{t('This link cannot be embedded', 'Link kann nicht eingebettet werden')}
				</span>
			) : live ? (
				<iframe
					src={url}
					title={label}
					allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
					allowFullScreen
					sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
					referrerPolicy="strict-origin-when-cross-origin"
				/>
			) : (
				<span className="board-embed-placeholder" style={{ fontSize: 40 * PAGE_UNIT }}>
					<span aria-hidden="true">▶</span>
					<span className="board-embed-placeholder-label" style={{ fontSize: 14 * PAGE_UNIT }}>
						{label} · {t('zoom in to play', 'zum Abspielen heranzoomen')}
					</span>
				</span>
			)}
		</div>
	)
})
