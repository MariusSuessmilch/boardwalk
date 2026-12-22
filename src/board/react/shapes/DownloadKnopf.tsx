import { t } from '../../../i18n'
import { PAGE_UNIT } from '../../core'
import { downloadDateiname, downloadUrl } from '../media/download'
import { useDruckModus } from './druck-modus'

/** Pfeil nach unten auf eine Ablage (wie auf den Karten unter den Folien). */
export function DownloadGlyph() {
	return (
		<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
			<path
				d="M10 3.5 V12.5 M6 8.8 L10 12.8 L14 8.8 M4 16.2 H16"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	)
}

interface Props {
	src: string | null
	name: string | undefined
	/** Breite und Höhe der Shape (Seiten-Einheiten): bestimmt die Größe des Knopfs */
	w: number
	h: number
	/** Abstand der Shape zur Oberkante ihres Frames, `null` bei freien Shapes: Der Frame schneidet ab, was darüber steht */
	imFrameY?: number | null
}

/**
 * Kleiner Knopf „Herunterladen“ an Bildern: oben rechts über dem Bild, damit er nichts verdeckt. Sichtbar bei
 * Auswahl oder Hover (CSS an `.board-image`), die Größe folgt der Shape, nicht dem Zoom (kein Abo je Bild). Nicht bei
 * ungültiger Quelle und nicht in der Druckansicht.
 */
export function DownloadKnopf({ src, name, w, h, imFrameY = null }: Props) {
	const druck = useDruckModus()
	const href = src ? downloadUrl(src, name) : null
	if (druck || !href) return null
	const dateiname = downloadDateiname(src, name) ?? undefined
	const size = Math.min(56 * PAGE_UNIT, Math.max(28 * PAGE_UNIT, 0.08 * Math.min(w, h)))
	// Liegt das Bild bündig an der Oberkante seiner Folie, schnitte der Frame den Knopf ab: dann in die Ecke innen.
	const innen = imFrameY !== null && imFrameY < size * 1.3 + 12
	return (
		<a
			className="board-shape-download"
			data-innen={innen ? '' : undefined}
			data-testid="datei-herunterladen"
			href={href}
			download={dateiname}
			draggable={false}
			title={t('Download', 'Herunterladen')}
			aria-label={t(
				`Download ${dateiname ? `“${dateiname}”` : 'file'}`,
				`${dateiname ? `„${dateiname}“` : 'Datei'} herunterladen`,
			)}
			style={{ width: size, height: size, borderRadius: size / 4 }}
		>
			<DownloadGlyph />
		</a>
	)
}
