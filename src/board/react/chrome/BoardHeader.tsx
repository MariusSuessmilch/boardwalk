import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { BoardWahl, BoardZiel } from '../../content/modul'
import { BrandMark, CheckIcon, MenuIcon } from './icons'
import { STATUS_LABEL, STATUS_TITLE, type ConnectionStatus } from './status'
import { useDismiss } from './useDismiss'
import { t } from '../../../i18n'

interface Props {
	/** Name des Boards (Seite im Manifest), z. B. „Automation Modul“ */
	boardName: string
	/** Raum der Anmeldung (`courseId`, z. B. „001“), nur im Tooltip; `null` ohne Anmeldung */
	raum: string | null
	status: ConnectionStatus
	/** Staff (Rolle aus whoami): zusätzliche Menüpunkte */
	staff: boolean
	onShowAll: () => void
	/** Staff: Druckansicht der Reihe `name` in einem neuen Tab, dort öffnet der Browser seinen Druckdialog (PDF) */
	drucken?: { name: string; url: string }
	onHelp: () => void
	/** Dialog „Einstellungen“ (für alle Rollen) */
	onSettings: () => void
	/** Nutzerverwaltung (Staff mit Anmeldung) */
	onOpenAdmin?: () => void
	/** Staff mit Anmeldung: die Module mit Vorlage (Abschnitt „Vorlagen“); ohne Angabe kein Abschnitt */
	boards?: readonly BoardWahl[]
	/** Modul des offenen Boards (im Abschnitt „Vorlagen“ markiert, wenn die Vorlage offen ist) */
	modul?: string
	/** Art des offenen Boards (Standard `raum`): bestimmt Marke, Häkchen und „Gruppenlink kopieren“ */
	art?: BoardZiel['art']
	/** Vorlage nur zum Ansehen (Freelancer) */
	nurLesen?: boolean
	/** Staff mit Anmeldung: Vorlage eines Moduls öffnen (lädt die Seite neu); ohne Angabe kein Abschnitt „Vorlagen“ */
	onSelectVorlage?: (modul: string) => void
	/** Staff mit Anmeldung: Panel „Kurs-Boards“ öffnen */
	onOpenKursBoards?: () => void
	/** Kurs-Board, Staff: Gruppenlink in die Zwischenablage; das Promise meldet Erfolg oder Fehler */
	onCopyGruppenlink?: () => Promise<void>
}

/**
 * Kopf-Panel oben links wie auf Miro: Menü, Marke, Board-Name (der Raum steht nur im Tooltip, die Kennung ist kein
 * Kursname) und ein dezenter Verbindungsstatus.
 * Das Menü sammelt, was keinen eigenen Knopf braucht (Übersicht, Tastenkürzel, Verwaltung). Staff öffnet dort das
 * Panel „Kurs-Boards“ und im Abschnitt „Vorlagen“ die Vorlage eines Moduls; die offene ist markiert.
 */
export function BoardHeader({
	boardName,
	raum,
	status,
	staff,
	onShowAll,
	drucken,
	onHelp,
	onSettings,
	onOpenAdmin,
	boards,
	modul,
	art = 'raum',
	nurLesen = false,
	onSelectVorlage,
	onOpenKursBoards,
	onCopyGruppenlink,
}: Props) {
	const [open, setOpen] = useState(false)
	// Kurs-Board: „… <Trainer> “ und „Gruppe <Nr>“ bzw. „Group <Nr>“ (je nach Sprache beim Anlegen) oder „<Kurs> “ und
	// „· <Gruppe>“ (`npm start`) getrennt, damit beim Kürzen die Gruppe stehen bleibt; das Leerzeichen
	// bleibt im ersten Teil, so ergibt der Text beider Teile den vollen Namen
	const schnitt =
		art === 'kurs-board'
			? Math.max(...[' Gruppe ', ' Group ', ' · '].map((teil) => boardName.lastIndexOf(teil)))
			: -1
	const nameTeile =
		schnitt > 0 ? ([boardName.slice(0, schnitt + 1), boardName.slice(schnitt + 1)] as const) : null
	const vorlagenLabel = useId()
	const menuButton = useRef<HTMLButtonElement>(null)
	const [linkStand, setLinkStand] = useState<'' | 'kopiert' | 'fehler'>('')
	useEffect(() => {
		if (!linkStand) return
		const t = setTimeout(() => setLinkStand(''), 2500)
		return () => clearTimeout(t)
	}, [linkStand])
	const vorlagenWahl = staff && onSelectVorlage && boards && boards.length > 0 ? boards : null
	const kopiereLink = () => {
		if (!onCopyGruppenlink) return
		onCopyGruppenlink().then(
			() => setLinkStand('kopiert'),
			() => setLinkStand('fehler'),
		)
	}
	const ref = useRef<HTMLDivElement>(null)
	const close = useCallback(() => setOpen(false), [])
	useDismiss(ref, open, close)

	const run = (action: () => void) => () => {
		setOpen(false)
		action()
	}

	return (
		<div ref={ref} className="board-header ui-panel">
			<button
				ref={menuButton}
				type="button"
				className="ui-btn"
				data-board-menu=""
				aria-label={t('Menu', 'Menü')}
				aria-haspopup="menu"
				aria-expanded={open}
				title={t('Menu', 'Menü')}
				onClick={() => setOpen((v) => !v)}
			>
				<MenuIcon />
			</button>
			<BrandMark />
			<span
				className="board-header-title"
				title={raum ? t(`${boardName} · Room ${raum}`, `${boardName} · Raum ${raum}`) : boardName}
			>
				{nameTeile ? (
					<>
						<strong className="board-header-name-anfang">{nameTeile[0]}</strong>
						<strong className="board-header-name-ende">{nameTeile[1]}</strong>
					</>
				) : (
					<strong>{boardName}</strong>
				)}
			</span>
			{staff && art !== 'raum' && (
				<span className="board-header-marke" data-marke={art}>
					{art === 'vorlage' ? t('Template', 'Vorlage') : t('Course board', 'Kurs-Board')}
				</span>
			)}
			<span
				className="board-status"
				data-status={status}
				title={STATUS_TITLE[status]}
				role="status"
				aria-label={t(`Connection: ${STATUS_LABEL[status]}`, `Verbindung: ${STATUS_LABEL[status]}`)}
			>
				<span className="board-status-label">{STATUS_LABEL[status]}</span>
			</span>
			<span className="ui-sr-only" role="status" aria-live="polite">
				{linkStand === 'kopiert' ? t('Group link copied', 'Gruppenlink kopiert') : ''}
			</span>
			{linkStand === 'fehler' && (
				<span className="ui-sr-only" role="alert">
					{t('The group link could not be copied.', 'Der Gruppenlink konnte nicht kopiert werden.')}
				</span>
			)}
			{open && (
				<div className="ui-menu board-header-menu" role="menu" aria-label={t('Menu', 'Menü')}>
					<button type="button" role="menuitem" data-menu="show-all" onClick={run(onShowAll)}>
						{t('Show all', 'Alles zeigen')}
					</button>
					{drucken && (
						<button
							type="button"
							role="menuitem"
							data-menu="print"
							onClick={run(() => window.open(drucken.url, '_blank', 'noopener'))}
						>
							{t(`Save “${drucken.name}” as PDF`, `„${drucken.name}“ als PDF speichern`)}
						</button>
					)}
					<button type="button" role="menuitem" data-menu="help" onClick={run(onHelp)}>
						{t('Keyboard shortcuts', 'Tastenkürzel')}
						<kbd>?</kbd>
					</button>
					{staff && (
						<button
							type="button"
							role="menuitem"
							data-menu="guide"
							onClick={run(() => window.open('/guide/index.html', '_blank', 'noopener'))}
						>
							{t('Ideas and prompts', 'Ideen und Prompts (Englisch)')}
						</button>
					)}
					<button type="button" role="menuitem" data-menu="settings" onClick={run(onSettings)}>
						{t('Settings …', 'Einstellungen …')}
					</button>
					{staff && (onOpenKursBoards || (art === 'kurs-board' && onCopyGruppenlink)) && (
						<span className="ui-menu-sep" />
					)}
					{staff && onOpenKursBoards && (
						<button
							type="button"
							role="menuitem"
							data-menu="kurs-boards"
							onClick={() => {
								setOpen(false)
								// Fokus an den Auslöser, damit das Panel ihn beim Schließen zurückgeben kann
								menuButton.current?.focus()
								onOpenKursBoards()
							}}
						>
							{t('Course boards …', 'Kurs-Boards …')}
						</button>
					)}
					{staff && art === 'kurs-board' && onCopyGruppenlink && (
						<button type="button" role="menuitem" data-menu="gruppenlink" onClick={kopiereLink}>
							{linkStand === 'kopiert'
								? t('Group link copied', 'Gruppenlink kopiert')
								: linkStand === 'fehler'
									? t('Copying not possible', 'Kopieren nicht möglich')
									: t('Copy group link', 'Gruppenlink kopieren')}
							{linkStand === 'kopiert' && <CheckIcon />}
						</button>
					)}
					{vorlagenWahl && onSelectVorlage && (
						<>
							<span className="ui-menu-sep" />
							<div className="ui-menu-group" role="group" aria-labelledby={vorlagenLabel}>
								<span className="ui-menu-label" id={vorlagenLabel}>
									{t('Templates', 'Vorlagen')}
								</span>
								{vorlagenWahl.map((b) => {
									const offen = art === 'vorlage' && b.modul === modul
									return (
										<button
											key={b.modul}
											type="button"
											role="menuitemradio"
											aria-checked={offen}
											data-menu="vorlage"
											data-vorlage-modul={b.modul}
											onClick={run(() => {
												if (!offen) onSelectVorlage(b.modul)
											})}
										>
											{b.name}
											{offen && <CheckIcon />}
										</button>
									)
								})}
								{art === 'vorlage' && (
									<span className="ui-menu-hinweis" data-menu-hinweis="vorlage">
										{t(
											'Everything here is added to every new course board.',
											'Was hier liegt, kommt in jedes neue Kurs-Board.',
										)}
										{nurLesen &&
											t(
												' Only trainers can edit the template.',
												' Nur Trainer bearbeiten die Vorlage.',
											)}
									</span>
								)}
							</div>
						</>
					)}
					{staff && onOpenAdmin && <span className="ui-menu-sep" />}
					{staff && onOpenAdmin && (
						<button
							type="button"
							role="menuitem"
							data-menu="admin"
							data-kurs-staff=""
							onClick={run(onOpenAdmin)}
						>
							{t('People and access', 'Nutzerverwaltung')}
						</button>
					)}
				</div>
			)}
		</div>
	)
}
