import { useEffect, useRef, useState } from 'react'
import { CloseIcon } from './icons'
import { t } from '../../../i18n'

export interface ShortcutTool {
	label: string
	shortcut?: string
}

const MOD = /Mac|iPhone|iPad/.test(typeof navigator === 'undefined' ? '' : navigator.platform)
	? 'Cmd'
	: t('Ctrl', 'Strg')

/** Feste Kürzel neben den Werkzeugen (die kommen aus dem Editor). */
const GENERAL: readonly [string, string][] = [
	[t('Slide forward / back', 'Folie vor / zurück'), '→ / ←'],
	[
		t('Move the board', 'Board verschieben'),
		t('Space + drag, mouse wheel', 'Leertaste + Ziehen, Rad'),
	],
	[t('Zoom', 'Zoomen'), t(`${MOD} + mouse wheel, pinch`, `${MOD} + Rad, Pinch`)],
	[t('Undo / redo', 'Rückgängig / Wiederholen'), `${MOD}+Z / ${MOD}+⇧Z`],
	[t('Copy / paste', 'Kopieren / Einfügen'), `${MOD}+C / ${MOD}+V`],
	[t('Duplicate', 'Duplizieren'), `${MOD}+D`],
	[t('Delete', 'Löschen'), t('Delete', 'Entf')],
	[t('Edit text', 'Text bearbeiten'), t('Enter / double click', 'Enter / Doppelklick')],
	[t('Clear selection, put tool away', 'Auswahl aufheben, Werkzeug beenden'), 'Esc'],
	[t('Turn off snapping', 'Einrasten aus'), t(`${MOD} while dragging`, `${MOD} beim Ziehen`)],
]

interface Props {
	tools: readonly ShortcutTool[]
	onClose: () => void
}

const FOCUSABLE =
	'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Wohin der Fokus beim Schließen zurückgeht: an das Element, das den Dialog geöffnet hat. Ein Menüpunkt verschwindet
 * mit seinem Menü, dann an den Knopf des Menüs. Beim ersten Rendern gelesen, solange das Menü noch im DOM steht.
 */
function findOpener(): HTMLElement | null {
	if (typeof document === 'undefined') return null
	const active = document.activeElement
	if (!(active instanceof HTMLElement) || active === document.body) return null
	if (active.closest('[role="menu"]')) {
		return document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]')
	}
	return active
}

/** Tab und Shift+Tab laufen im Dialog um; liegt der Fokus außerhalb, holt Tab ihn hinein. */
function trapTab(e: KeyboardEvent, dialog: HTMLElement) {
	const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]
	const first = items[0]
	const last = items[items.length - 1]
	const active = document.activeElement
	if (!first || !last) {
		e.preventDefault()
		return
	}
	if (!dialog.contains(active) || active === (e.shiftKey ? first : last)) {
		e.preventDefault()
		;(e.shiftKey ? last : first).focus()
	}
}

/**
 * Dialog mit allen Tastenkürzeln (Menü und „?“ in der Zoom-Leiste). Modal: Der Fokus geht beim Öffnen hinein, bleibt
 * dort und beim Schließen zurück an den Auslöser; das Board nimmt solange keine Kürzel an (BoardCanvas).
 */
export function ShortcutHelp({ tools, onClose }: Props) {
	const dialogRef = useRef<HTMLDivElement>(null)
	const [opener] = useState(findOpener)

	useEffect(() => {
		dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
		return () => {
			if (opener?.isConnected) opener.focus()
		}
	}, [opener])

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose()
			else if (e.key === 'Tab' && dialogRef.current) trapTab(e, dialogRef.current)
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onClose])

	return (
		<div className="ui-backdrop" data-shortcut-help="" onPointerDown={onClose}>
			<div
				ref={dialogRef}
				className="ui-dialog"
				role="dialog"
				aria-modal="true"
				aria-label={t('Keyboard shortcuts', 'Tastenkürzel')}
				onPointerDown={(e) => e.stopPropagation()}
			>
				<header>
					<h2>{t('Keyboard shortcuts', 'Tastenkürzel')}</h2>
					<button
						type="button"
						className="ui-btn"
						aria-label={t('Close', 'Schließen')}
						onClick={onClose}
					>
						<CloseIcon />
					</button>
				</header>
				<div className="ui-dialog-columns">
					<dl>
						<dt className="ui-dialog-heading">{t('Tools', 'Werkzeuge')}</dt>
						{tools.map((tool) => (
							<div key={tool.label}>
								<dt>{tool.label}</dt>
								<dd>{tool.shortcut ? <kbd>{tool.shortcut.toUpperCase()}</kbd> : '–'}</dd>
							</div>
						))}
					</dl>
					<dl>
						<dt className="ui-dialog-heading">{t('General', 'Allgemein')}</dt>
						{GENERAL.map(([label, keys]) => (
							<div key={label}>
								<dt>{label}</dt>
								<dd>
									<kbd>{keys}</kbd>
								</dd>
							</div>
						))}
					</dl>
				</div>
			</div>
		</div>
	)
}
