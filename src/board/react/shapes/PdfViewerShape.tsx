import { t } from '../../../i18n'
import { memo } from 'react'
import { PAGE_UNIT } from '../../core'
import { useBoard } from '../editor/context'
import { downloadDateiname, downloadUrl } from '../media/download'
import { safeAssetSrc } from '../media/embeds'
import { usePdfPage } from '../media/pdf'
import { shapeAttrs } from './attrs'
import { useDruckModus } from './druck-modus'
import { PDF_BAR_HEIGHT } from './media'
import type { ShapeViewProps } from './views'

/**
 * PDF-Viewer (per Drop oder Einfügen angelegt, von allen mit Schreibrecht): zeigt nur die gewählte Seite als Bild,
 * darunter eine Leiste zum Blättern (für alle sichtbar, die Seite ist Teil der Shape) und zum Herunterladen. Klicks auf die Leiste gehen
 * nicht ans Board (Knöpfe und Links behandeln ihre Klicks selbst).
 */
export const PdfViewerShape = memo(function PdfViewerShape({
	shape,
	erasing,
}: ShapeViewProps<'pdf-viewer'>) {
	const editor = useBoard()
	const { w, h, page, name } = shape.props
	const druck = useDruckModus()
	const src = safeAssetSrc(shape.props.src)
	const href = src && !druck ? downloadUrl(src, name) : null
	const pdf = usePdfPage(src ?? '', page, w)
	const pages = pdf.pages ?? 1
	const current = Math.min(Math.max(1, page), pages)
	const goTo = (next: number) => {
		if (next >= 1 && next <= pages && next !== current) {
			editor.updateShape(shape.id, { props: { page: next } })
		}
	}
	const unit = PAGE_UNIT
	return (
		<div
			className="board-shape board-pdf"
			{...shapeAttrs(shape.id, false, erasing)}
			style={{ left: shape.x, top: shape.y, width: w, height: h, borderRadius: 8 * unit }}
		>
			<div className="board-pdf-page" style={{ fontSize: 14 * unit }}>
				{pdf.url ? (
					<img
						src={pdf.url}
						alt={t(`PDF page ${pdf.page}`, `PDF-Seite ${pdf.page}`)}
						data-page={pdf.page}
						draggable={false}
					/>
				) : (
					<span className="board-media-error">
						{!src || pdf.error
							? t('Could not load the PDF', 'PDF nicht ladbar')
							: t('Loading PDF …', 'PDF wird geladen …')}
					</span>
				)}
			</div>
			<div
				className="board-pdf-bar"
				style={{
					height: PDF_BAR_HEIGHT,
					fontSize: 13 * unit,
					gap: 8 * unit,
					padding: `0 ${10 * unit}px`,
				}}
			>
				<span className="board-pdf-title" title={name}>
					{name || 'PDF'}
				</span>
				<button
					type="button"
					aria-label={t('Previous page', 'Vorherige Seite')}
					disabled={current <= 1}
					onClick={() => goTo(current - 1)}
					style={{ width: 28 * unit, height: 28 * unit, borderRadius: 6 * unit }}
				>
					‹
				</button>
				<span className="board-pdf-count" data-testid="pdf-page">
					{current} / {pages}
				</span>
				<button
					type="button"
					aria-label={t('Next page', 'Nächste Seite')}
					disabled={current >= pages}
					onClick={() => goTo(current + 1)}
					style={{ width: 28 * unit, height: 28 * unit, borderRadius: 6 * unit }}
				>
					›
				</button>
				{href && (
					<a
						className="board-pdf-download"
						data-testid="datei-herunterladen"
						href={href}
						download={downloadDateiname(src, name) ?? undefined}
						draggable={false}
						style={{ padding: `${5 * unit}px ${10 * unit}px`, borderRadius: 6 * unit }}
					>
						↓ {t('Download', 'Herunterladen')}
					</a>
				)}
			</div>
		</div>
	)
})
