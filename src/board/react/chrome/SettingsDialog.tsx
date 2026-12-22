import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { LANGUAGES, language, switchLanguage, t } from '../../../i18n'
import type { BetaFeatures } from '../text-edit/beta'
import { ChangedTexts } from '../text-edit/ChangedTexts'
import type { TextEditController } from '../text-edit/controller'
import { AccessKeys } from './AccessKeys'
import { CourseVersions } from './CourseVersions'
import { CloseIcon } from './icons'

interface Props {
	textEdit: TextEditController | null
	/** shown slide; `null` = overview */
	frameId: string | null
	beta: BetaFeatures
	onBeta: (next: BetaFeatures) => void
	onClose: () => void
	/** Show the section „Zugangsschlüssel für Agenten“ (trainers; the role comes from the server's whoami) */
	accessKeys?: boolean
}

const noSubscribe = () => () => {}
const zero = () => 0

/**
 * Dialog „Einstellungen“ (Menü ☰, für alle Rollen). Bisher ein Abschnitt „Beta-Funktionen“ für alle, die Folientexte
 * bearbeiten dürfen (Staff mit Schreibrecht am Kurs-Dokument): der Schalter „Folientext bearbeiten“ (Einstellung dieses
 * Browsers, standardmäßig aus) und, auch bei ausgeschalteter Beta, die Liste der geänderten Texte der gezeigten Folie
 * mit „Original wiederherstellen“, damit Änderungen anderer sichtbar und rücknehmbar bleiben. Oben für alle Rollen die
 * Sprache der Oberfläche (src/i18n.ts); ein Wechsel lädt die Seite neu.
 */
export function SettingsDialog({ textEdit, frameId, beta, onBeta, onClose, accessKeys }: Props) {
	const closeRef = useRef<HTMLButtonElement>(null)
	useEffect(() => {
		closeRef.current?.focus()
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onClose])

	const version = useSyncExternalStore(
		textEdit?.subscribe ?? noSubscribe,
		textEdit?.getVersion ?? zero,
	)
	const mayEdit = textEdit?.mayEdit ?? false
	const list = useMemo(
		() => (mayEdit ? (textEdit?.listFor(frameId) ?? null) : null),
		// the version changes whenever the list can change
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[textEdit, mayEdit, frameId, version],
	)
	const hasEdits = (list?.changed.length ?? 0) + (list?.outdated.length ?? 0) > 0

	return (
		<div className="ui-backdrop" data-settings="" onPointerDown={onClose}>
			<div
				className="ui-dialog ui-dialog-settings"
				role="dialog"
				aria-modal="true"
				aria-label={t('Settings', 'Einstellungen')}
				onPointerDown={(e) => e.stopPropagation()}
			>
				<header>
					<h2>{t('Settings', 'Einstellungen')}</h2>
					<button
						ref={closeRef}
						type="button"
						className="ui-btn"
						aria-label={t('Close', 'Schließen')}
						onClick={onClose}
					>
						<CloseIcon />
					</button>
				</header>
				<div className="ui-dialog-body">
					<section data-settings-language="">
						<h3 className="ui-dialog-heading">Language / Sprache</h3>
						<div className="ui-setting ui-languages" role="group" aria-label="Language / Sprache">
							{LANGUAGES.map(({ id, name }) => (
								<button
									key={id}
									type="button"
									lang={id}
									className="ui-language"
									aria-pressed={id === language}
									onClick={() => id !== language && switchLanguage(id)}
								>
									{name}
								</button>
							))}
						</div>
					</section>
					{mayEdit && textEdit && (
						<section data-settings-beta="">
							<h3 className="ui-dialog-heading">{t('Beta features', 'Beta-Funktionen')}</h3>
							<div className="ui-setting">
								<button
									type="button"
									role="switch"
									className="ui-switch"
									data-setting="folientext"
									aria-checked={beta.folientext}
									aria-describedby="setting-folientext-info"
									onClick={() => onBeta({ ...beta, folientext: !beta.folientext })}
								>
									<span className="ui-switch-track" aria-hidden="true" />
									<span>{t('Edit slide text', 'Folientext bearbeiten')}</span>
								</button>
								<p id="setting-folientext-info" className="ui-setting-info">
									{t(
										'Change text directly on slides. Everyone on the board sees the change.',
										'Texte auf Folien direkt ändern. Alle auf dem Board sehen die Änderung.',
									)}
									<br />
									{t(
										'Beta: not every text can be edited yet, and preview images show the old text.',
										'Beta: noch nicht jeder Text ist bearbeitbar, Vorschaubilder zeigen den alten Text.',
									)}
								</p>
							</div>
							{hasEdits && (
								<ChangedTexts controller={textEdit} frameId={frameId} list={list} inline />
							)}
						</section>
					)}
					{accessKeys && <AccessKeys />}
					{accessKeys && <CourseVersions />}
				</div>
			</div>
		</div>
	)
}
