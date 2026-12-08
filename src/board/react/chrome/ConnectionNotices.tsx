import { useState } from 'react'
import type { BoardLoss, LossReason } from '../../sync'
import { copyText } from '../copy-text'
import { CloseIcon } from './icons'
import type { ConnectionStatus } from './status'

/** Grund der Meldung in einem Satz */
const LOSS_REASON: Record<LossReason, string> = {
	reset: 'Das Board wurde zurückgesetzt (vom Trainer oder planmäßig) und ist jetzt leer.',
	full: 'Das Board ist voll und speichert keine Änderungen mehr; bitte den Trainer informieren.',
	'too-large': 'Eine Änderung war zu groß und wurde nicht gespeichert; bitte die Seite neu laden.',
}

type CopyState = 'bereit' | 'kopiert' | 'fehler'

interface Props {
	status: ConnectionStatus
	/** Lokale Änderungen, die der Server noch nicht bestätigt hat */
	unsent: boolean
	/** Letzte Meldung über verworfene bzw. nicht speicherbare Arbeit; `null` = keine */
	loss: BoardLoss | null
	onDismissLoss: () => void
}

/**
 * Hinweise zur Verbindung oben mittig unter den Panels (das Statuswort im Kopf allein übersieht man): ein Banner, solange
 * die Verbindung fehlt, und eine Meldung, wenn lokale Arbeit verworfen wird (Reset, voll, zu groß), mit den nicht
 * gespeicherten Texten zum Kopieren.
 */
export function ConnectionNotices({ status, unsent, loss, onDismissLoss }: Props) {
	if (status !== 'offline' && !loss) return null
	return (
		<div className="board-conn-notices">
			{status === 'offline' && (
				<div className="board-conn-notice" data-notice="offline" role="status">
					<div className="board-conn-notice-body">
						<p>
							<strong>Keine Verbindung zum Server.</strong> Änderungen werden erst gespeichert, wenn
							die Verbindung wieder steht.
						</p>
						{unsent && (
							<p data-notice-unsent="">
								Es gibt ungespeicherte Änderungen: Seite bitte nicht neu laden oder schließen.
							</p>
						)}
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
			? 'Kopiert'
			: state === 'fehler'
				? 'Bitte von Hand kopieren'
				: count === 1
					? 'Text kopieren'
					: 'Texte kopieren'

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
								? 'Ein Text war noch nicht gespeichert.'
								: `${count} Texte waren noch nicht gespeichert.`}
						</p>
						{state === 'fehler' && (
							<textarea
								className="board-conn-notice-text"
								readOnly
								value={text}
								aria-label="Nicht gespeicherte Texte"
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
				aria-label="Meldung schließen"
				title="Schließen"
				onClick={onDismiss}
			>
				<CloseIcon />
			</button>
		</div>
	)
}
