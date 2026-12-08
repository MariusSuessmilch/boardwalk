import { copyMessage, useCopyNotice } from './doc-copy'

/** Meldung am unteren Bildschirmrand nach dem Kopieren: skaliert nicht mit dem Board, bleibt für Screenreader hörbar. */
export function CopyNotice() {
	const notice = useCopyNotice()
	return (
		<div className="board-copy-notice-host" role="status" aria-live="polite">
			{notice && (
				<div
					className="board-copy-notice"
					data-status={notice.status}
					key={notice.url + notice.status}
				>
					<span className="board-copy-notice-icon" aria-hidden="true">
						{notice.status === 'ok' ? '✓' : '!'}
					</span>
					<span>{copyMessage(notice)}</span>
				</div>
			)}
		</div>
	)
}
