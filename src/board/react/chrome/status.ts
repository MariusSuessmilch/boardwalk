import type { BoardStatus } from '../../sync'
import { t } from '../../../i18n'

/** Verbindungsstatus im Kopf-Panel; `lokal` = Dev ohne Anmeldung, nichts wird synchronisiert. */
export type ConnectionStatus = BoardStatus | 'lokal'

export const STATUS_LABEL: Record<ConnectionStatus, string> = {
	connecting: t('connecting …', 'verbindet …'),
	synced: t('connected', 'verbunden'),
	offline: 'offline',
	denied: t('rejected', 'abgewiesen'),
	full: t('board full', 'Board voll'),
	'too-large': t('change too large', 'Änderung zu groß'),
	lokal: t('local', 'lokal'),
}

export const STATUS_TITLE: Record<ConnectionStatus, string> = {
	connecting: t('Connecting to the board', 'Verbindung zum Board wird aufgebaut'),
	synced: t('Connected: changes are shared live', 'Verbunden: Änderungen werden live geteilt'),
	offline: t(
		'No connection. Changes will be sent once it is back',
		'Keine Verbindung; Änderungen werden nachgereicht, sobald sie wieder steht',
	),
	denied: t(
		'The server rejected your sign in. The board is read only',
		'Der Server hat die Anmeldung abgewiesen; das Board ist schreibgeschützt',
	),
	full: t(
		'The board is full and accepts no more changes. You can only read. Please tell your trainer.',
		'Das Board ist voll und nimmt keine Änderungen mehr an; du kannst nur noch lesen. Bitte Trainer informieren.',
	),
	'too-large': t(
		'A change was too large and was not saved. The board is read only. Please reload the page.',
		'Eine Änderung war zu groß und wurde nicht gespeichert; das Board ist schreibgeschützt. Bitte Seite neu laden.',
	),
	lokal: t(
		'Dev mode without sign in: nothing is saved or shared',
		'Dev ohne Anmeldung: nichts wird gespeichert oder geteilt',
	),
}
