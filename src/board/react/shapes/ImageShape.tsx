import { t } from '../../../i18n'
import { memo, useState } from 'react'
import { PAGE_UNIT } from '../../core'
import { safeAssetSrc } from '../media/embeds'
import { shapeAttrs } from './attrs'
import { DownloadKnopf } from './DownloadKnopf'
import type { ShapeViewProps } from './views'

/**
 * Hochgeladenes Bild (Asset-URL), auf die Shape-Größe gestreckt; Seitenverhältnis halten die Griffe. Nur geprüfte
 * Quellen werden geladen (`safeAssetSrc`), sonst steht ein Platzhalter da. Klein auf dem Bildschirm (`small`) zeigt
 * es nur die Vorschau (`previewSrc`, höchstens 400 px), damit nicht jedes Bild voll dekodiert im Speicher liegt;
 * beim Heranzoomen liegt die Vorschau unter dem großen Bild, bis es geladen ist. Bei Auswahl oder Hover steht oben
 * rechts ein kleiner Knopf zum Herunterladen mit dem ursprünglichen Namen.
 */
export const ImageShape = memo(function ImageShape({
	shape,
	erasing,
	small,
	selected,
}: ShapeViewProps<'image'>) {
	const { w, h } = shape.props
	const src = safeAssetSrc(shape.props.src)
	const preview = safeAssetSrc(shape.props.previewSrc)
	const [failed, setFailed] = useState(false)
	const onlyPreview = !!preview && !!small
	const [fullLoaded, setFullLoaded] = useState(false)
	if (onlyPreview && fullLoaded) setFullLoaded(false)
	return (
		<div
			className="board-shape board-image"
			{...shapeAttrs(shape.id, false, erasing, selected)}
			style={{ left: shape.x, top: shape.y, width: w, height: h }}
		>
			<div className="board-image-clip">
				{failed || !src ? (
					<span className="board-media-error" style={{ fontSize: 14 * PAGE_UNIT }}>
						{t('Could not load the image', 'Bild nicht ladbar')}
					</span>
				) : (
					<>
						{preview && !fullLoaded && (
							<img src={preview} alt="" draggable={false} decoding="async" />
						)}
						{!onlyPreview && (
							<img
								className={preview ? 'board-image-full' : undefined}
								src={src}
								alt=""
								draggable={false}
								decoding="async"
								onLoad={() => setFullLoaded(true)}
								onError={() => setFailed(true)}
							/>
						)}
					</>
				)}
			</div>
			{src && !failed && (
				<DownloadKnopf
					src={src}
					name={shape.props.name}
					w={w}
					h={h}
					imFrameY={shape.parentId ? shape.y : null}
				/>
			)}
		</div>
	)
})
