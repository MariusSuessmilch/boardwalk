import { t } from '../../../i18n'
import { useSyncExternalStore } from 'react'
import { artFuerEndung, endungAusName } from '../../../../server/board/datei-arten'
import { useBoard } from '../editor/context'
import { FILE_BASE_W, FILE_HEAD_H, teileName } from '../shapes/file'
import { uploadsFor, type Upload } from './uploads'

/**
 * Platzhalter laufender Uploads in Weltkoordinaten: Kopf der Datei-Karte im Grundmaß (960 × 240, skaliert wie die
 * spätere Karte) mit Name, Fortschrittsbalken und Text. Bei einem Fehler wird er zur Meldung (roter Rand). Rein
 * lokal, ohne Klicks.
 */
export function UploadPlatzhalter() {
	const editor = useBoard()
	const uploads = uploadsFor(editor)
	const list = useSyncExternalStore(uploads.subscribe, uploads.list)
	if (list.length === 0) return null
	return (
		<>
			{list.map((u) => (
				<Platzhalter key={u.id} upload={u} />
			))}
		</>
	)
}

function Platzhalter({ upload }: { upload: Upload }) {
	const { name, at, w, zustand, anteil, meldung } = upload
	const scale = w / FILE_BASE_W
	const h = FILE_HEAD_H * scale
	const prozent = Math.round(anteil * 100)
	const endung = endungAusName(name)
	const art = endung ? artFuerEndung(endung) : undefined
	const { vorn, hinten } = teileName(name)
	const text =
		zustand === 'fehler'
			? meldung
			: zustand === 'vorbereiten'
				? t('Preparing …', 'Wird vorbereitet …')
				: t(`Uploading … ${prozent}%`, `Wird hochgeladen … ${prozent} %`)
	return (
		<div
			className="board-upload"
			data-testid="upload-platzhalter"
			data-zustand={zustand}
			data-anteil={prozent}
			role="status"
			style={{ left: at.x - w / 2, top: at.y - h / 2, width: w, height: h }}
		>
			<div
				className="board-file-card board-upload-card"
				style={{ width: FILE_BASE_W, height: FILE_HEAD_H, transform: `scale(${scale})` }}
			>
				<div className="board-file-head" style={{ height: FILE_HEAD_H }}>
					<span
						className="board-file-kuerzel"
						data-gruppe={art?.gruppe ?? 'text'}
						data-fehler={zustand === 'fehler' ? '' : undefined}
						aria-hidden="true"
					>
						{zustand === 'fehler' ? '!' : (art?.kuerzel ?? t('FILE', 'DATEI'))}
					</span>
					<span className="board-file-text">
						<span className="board-file-name" title={name}>
							{vorn && <span className="board-file-name-vorn">{vorn}</span>}
							<span className="board-file-name-hinten">{hinten}</span>
						</span>
						{zustand !== 'fehler' && (
							<span className="board-upload-balken">
								<span
									className="board-upload-fuellung"
									data-unbestimmt={zustand === 'vorbereiten' ? '' : undefined}
									style={{ width: zustand === 'vorbereiten' ? undefined : `${prozent}%` }}
								/>
							</span>
						)}
						<span className="board-upload-text" data-fehler={zustand === 'fehler' ? '' : undefined}>
							{text}
						</span>
					</span>
				</div>
			</div>
		</div>
	)
}
