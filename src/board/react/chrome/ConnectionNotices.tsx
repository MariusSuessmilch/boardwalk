import { useState } from 'react'
import type { BoardLoss, LossReason } from '../../sync'
import { copyText } from '../copy-text'
import { CloseIcon } from './icons'
import type { ConnectionStatus } from './status'
import { t } from '../../../i18n'

/** Grund der Meldung in einem Satz */
const LOSS_REASON: Record<LossReason, string> = {
	reset: t(
		'The board was reset (by your trainer or on schedule) and is now empty.',
		'Das Board wurde zurückgesetzt (vom Trainer oder planmäßig) und ist jetzt leer.',
	),
	full: t(
		'The board is full and no longer saves changes. Please tell your trainer.',
		'Das Board ist voll und speichert keine Änderungen mehr; bitte den Trainer informieren.',
	),
	'too-large': t(
		'A change was too large and was not saved. Please reload the page.',
		'Eine Änderung war zu groß und wurde nicht gespeichert; bitte die Seite neu laden.',
	),
}

type CopyState = 'bereit' | 'kopiert' | 'fehler'

interface Props {
	status: ConnectionStatus
	/** Lokale Änderungen, die der Server noch nicht bestätigt hat */
	unsent: boolean
	/** Letzte Meldung über verworfene bzw. nicht speicherbare Arbeit; `null` = keine */
	loss: BoardLoss | null
	onDismissLoss: () => void
	/** Das Board hat neue Folien, die Seite lädt gleich neu (new-slides.ts) */
	newSlides?: boolean
}

/**
 * Hinweise zur Verbindung oben mittig unter den Panels (das Statuswort im Kopf allein übersieht man): ein Banner, solange
 * die Verbindung fehlt, und eine Meldung, wenn lokale Arbeit verworfen wird (Reset, voll, zu groß), mit den nicht
 * gespeicherten Texten zum Kopieren.
 */
export function ConnectionNotices({
	status,
	unsent,
	loss,
	onDismissLoss,
	newSlides = false,
}: Props) {
	if (status !== 'offline' && status !== 'denied' && !loss && !newSlides) return null
	return (
		<div className="board-conn-notices">
			{status === 'denied' && (
				<div className="board-conn-notice" data-notice="denied" role="alert">
					<div className="board-conn-notice-body">
						<p>
							<strong>
								{t(
									'You can no longer write on this board.',
									'Du kannst hier nicht mehr schreiben.',
								)}
							</strong>{' '}
							{t(
								'Your link was replaced or your access ended. Please ask your trainer for the current link.',
								'Dein Link wurde ersetzt oder dein Zugang beendet. Bitte frag im Kurs nach dem aktuellen Link.',
							)}
						</p>
					</div>
				</div>
			)}
			{status === 'offline' && (
				<div className="board-conn-notice" data-notice="offline" role="status">
					<div className="board-conn-notice-body">
						<p>
							<strong>{t('No connection to the server.', 'Keine Verbindung zum Server.')}</strong>{' '}
							{t(
								'Changes will be saved once the connection is back.',
								'Änderungen werden erst gespeichert, wenn die Verbindung wieder steht.',
							)}
						</p>
						{unsent && (
							<p data-notice-unsent="">
								{t(
									'You have unsaved changes: please do not reload or close the page.',
									'Es gibt ungespeicherte Änderungen: Seite bitte nicht neu laden oder schließen.',
								)}
							</p>
						)}
					</div>
				</div>
			)}
			{newSlides && (
				<div className="board-conn-notice" data-notice="new-slides" role="status">
					<div className="board-conn-notice-body">
						<p>
							<strong>{t('The slides were updated.', 'Die Folien wurden aktualisiert.')}</strong>{' '}
							{t(
								'The page reloads by itself as soon as you are not typing. Your notes stay.',
								'Die Seite lädt von selbst neu, sobald du nichts mehr schreibst. Deine Notizen bleiben.',
							)}
						</p>
					</div>
				</div>
			)}
			{loss && <LossNotice loss={loss} onDismiss={onDismissLoss} />}
		</div>
	)
}

function LossNotice({ loss, onDismiss }: { loss: BoardLoss; onDismiss: () => void }) {
	// Kopierstand gilt nur für diese Meldung; eine neue beginnt wieder bei „kopieren“.
	const [copy, setCopy] = useState<{ loss: BoardLoss; state: CopyState } | null>(null)
	const state = copy?.loss === loss ? copy.state : 'bereit'
	const count = loss.texts.length
	const text = loss.texts.join('\n\n')
	const copyLabel =
		state === 'kopiert'
			? t('Copied', 'Kopiert')
			: state === 'fehler'
				? t('Please copy by hand', 'Bitte von Hand kopieren')
				: count === 1
					? t('Copy text', 'Text kopieren')
					: t('Copy texts', 'Texte kopieren')

	const onCopy = () => {
		copyText(text).then(
			() => setCopy({ loss, state: 'kopiert' }),
			() => setCopy({ loss, state: 'fehler' }),
		)
	}

	return (
		<div className="board-conn-notice" data-notice={loss.reason} role="alert">
			<div className="board-conn-notice-body">
				<p>
					<strong>{LOSS_REASON[loss.reason]}</strong>
				</p>
				{count > 0 && (
					<>
						<p>
							{count === 1
								? t('One text had not been saved yet.', 'Ein Text war noch nicht gespeichert.')
								: t(
										`${count} texts had not been saved yet.`,
										`${count} Texte waren noch nicht gespeichert.`,
									)}
						</p>
						{state === 'fehler' && (
							<textarea
								className="board-conn-notice-text"
								readOnly
								value={text}
								aria-label={t('Unsaved texts', 'Nicht gespeicherte Texte')}
								onFocus={(e) => e.currentTarget.select()}
							/>
						)}
						<div>
							<button
								type="button"
								className="board-conn-notice-copy"
								data-notice-copy=""
								onClick={onCopy}
							>
								{copyLabel}
							</button>
						</div>
					</>
				)}
			</div>
			<button
				type="button"
				className="ui-btn"
				data-notice-close=""
				aria-label={t('Close message', 'Meldung schließen')}
				title={t('Close', 'Schließen')}
				onClick={onDismiss}
			>
				<CloseIcon />
			</button>
		</div>
	)
}
