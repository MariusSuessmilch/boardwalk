import type { BoardStatus } from '../../sync'

/** Verbindungsstatus im Kopf-Panel; `lokal` = Dev ohne Anmeldung, nichts wird synchronisiert. */
export type ConnectionStatus = BoardStatus | 'lokal'

export const STATUS_LABEL: Record<ConnectionStatus, string> = {
	connecting: 'verbindet …',
	synced: 'verbunden',
	offline: 'offline',
	denied: 'abgewiesen',
	full: 'Board voll',
	'too-large': 'Änderung zu groß',
	lokal: 'lokal',
}

export const STATUS_TITLE: Record<ConnectionStatus, string> = {
	connecting: 'Verbindung zum Board wird aufgebaut',
	synced: 'Verbunden: Änderungen werden live geteilt',
	offline: 'Keine Verbindung; Änderungen werden nachgereicht, sobald sie wieder steht',
	denied: 'Der Server hat die Anmeldung abgewiesen; das Board ist schreibgeschützt',
	full: 'Das Board ist voll und nimmt keine Änderungen mehr an; du kannst nur noch lesen. Bitte Trainer informieren.',
	'too-large':
		'Eine Änderung war zu groß und wurde nicht gespeichert; das Board ist schreibgeschützt. Bitte Seite neu laden.',
	lokal: 'Dev ohne Anmeldung: nichts wird gespeichert oder geteilt',
}
