import { useEffect, useRef, useState } from 'react'
import { CloseIcon } from './icons'

export interface ShortcutTool {
	label: string
	shortcut?: string
}

const MOD = /Mac|iPhone|iPad/.test(typeof navigator === 'undefined' ? '' : navigator.platform)
	? 'Cmd'
	: 'Strg'

/** Feste Kürzel neben den Werkzeugen (die kommen aus dem Editor). */
const GENERAL: readonly [string, string][] = [
	['Folie vor / zurück', '→ / ←'],
	['Board verschieben', 'Leertaste + Ziehen, Rad'],
	['Zoomen', `${MOD} + Rad, Pinch`],
	['Rückgängig / Wiederholen', `${MOD}+Z / ${MOD}+⇧Z`],
	['Kopieren / Einfügen', `${MOD}+C / ${MOD}+V`],
	['Duplizieren', `${MOD}+D`],
	['Löschen', 'Entf'],
	['Text bearbeiten', 'Enter / Doppelklick'],
	['Auswahl aufheben, Werkzeug beenden', 'Esc'],
	['Einrasten aus', `${MOD} beim Ziehen`],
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
				aria-label="Tastenkürzel"
				onPointerDown={(e) => e.stopPropagation()}
			>
				<header>
					<h2>Tastenkürzel</h2>
					<button type="button" className="ui-btn" aria-label="Schließen" onClick={onClose}>
						<CloseIcon />
					</button>
				</header>
				<div className="ui-dialog-columns">
					<dl>
						<dt className="ui-dialog-heading">Werkzeuge</dt>
						{tools.map((t) => (
							<div key={t.label}>
								<dt>{t.label}</dt>
								<dd>{t.shortcut ? <kbd>{t.shortcut.toUpperCase()}</kbd> : '–'}</dd>
							</div>
						))}
					</dl>
					<dl>
						<dt className="ui-dialog-heading">Allgemein</dt>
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
