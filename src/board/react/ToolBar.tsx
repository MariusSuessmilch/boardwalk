import { t } from '../../i18n'
import { useState, type ReactNode } from 'react'
import { icon as svg } from './chrome/icons'
import { useBoard, useEditorState } from './editor/context'
import { EmojiPicker } from './ui/EmojiPicker'
import { ToolStyleFlyout } from './ui/StyleControls'

/** Icons je Werkzeug-ID. */
export const TOOL_ICONS: Record<string, ReactNode> = {
	select: svg(<path d="M5 3 L5 16 L8.6 12.7 L11 17.6 L13.2 16.6 L10.9 11.8 L15.6 11.8 Z" />),
	hand: svg(
		<path d="M7 10.5 V4.8 a1.3 1.3 0 0 1 2.6 0 V9.5 M9.6 9 V3.8 a1.3 1.3 0 0 1 2.6 0 V9.2 M12.2 9.2 V5 a1.3 1.3 0 0 1 2.6 0 V12 c0 3.3 -2.3 5.4 -5.2 5.4 c-2.2 0 -3.4 -0.9 -4.6 -2.6 L3.4 11.6 a1.3 1.3 0 0 1 2.1 -1.5 L7 11.8" />,
	),
	note: svg(
		<>
			<path d="M4 4 H16 V12 L12 16 H4 Z" />
			<path d="M12 16 V12 H16" />
		</>,
	),
	'note-pad': svg(
		<>
			<rect x="2.5" y="2.5" width="11" height="11" rx="1" />
			<path d="M2.5 5.5 H13.5" />
			<path d="M15.5 5.5 V15.5 H5.5" />
			<path d="M17.5 7.5 V17.5 H7.5" />
		</>,
	),
	text: svg(
		<>
			<path d="M4.5 5 V3.8 H15.5 V5" />
			<path d="M10 3.8 V16.2" />
			<path d="M7.5 16.2 H12.5" />
		</>,
	),
	draw: svg(
		<>
			<path d="M3.5 16.5 L4.4 12.9 L13.2 4.1 a1.6 1.6 0 0 1 2.3 0 l0.4 0.4 a1.6 1.6 0 0 1 0 2.3 L7.1 15.6 Z" />
			<path d="M11.8 5.5 L14.5 8.2" />
		</>,
	),
	rectangle: svg(<rect x="3.5" y="5" width="13" height="10" rx="1.5" />),
	ellipse: svg(<ellipse cx="10" cy="10" rx="6.8" ry="5.3" />),
	arrow: svg(
		<>
			<path d="M4.5 15.5 L15.5 4.5" />
			<path d="M9 4.5 H15.5 V11" />
		</>,
	),
	eraser: svg(
		<>
			<path d="M8.2 16.2 L3.9 11.9 a1.4 1.4 0 0 1 0 -2 L10 3.8 a1.4 1.4 0 0 1 2 0 L16.2 8 a1.4 1.4 0 0 1 0 2 L10 16.2 Z" />
			<path d="M6.6 7.2 L12.8 13.4" />
			<path d="M10 16.2 H16.5" />
		</>,
	),
	// Laserpointer: Gerät mit Knopf schräg von unten links, Strahl, Lichtpunkt mit Hof in der Live-Farbe (wie die Spur)
	laser: svg(
		<>
			<rect
				x="-1.7"
				y="-4.6"
				width="3.4"
				height="9.2"
				rx="1.2"
				transform="translate(5.6 14.4) rotate(45)"
			/>
			<circle cx="5.6" cy="14.4" r="0.5" fill="currentColor" stroke="none" />
			<path d="M9.6 10.4 L12.4 7.6" strokeWidth="1.2" />
			<circle cx="14.8" cy="5.2" r="1.7" stroke="none" style={{ fill: 'var(--ui-live)' }} />
			<circle
				cx="14.8"
				cy="5.2"
				r="3.4"
				strokeWidth="1.2"
				opacity="0.55"
				style={{ stroke: 'var(--ui-live)' }}
			/>
		</>,
	),
}

/** Formen-Werkzeuge im Flyout (Reihenfolge der Auswahl). */
export const SHAPE_TOOLS: readonly string[] = ['rectangle', 'ellipse']
/** Notiz-Werkzeuge im Flyout am Notiz-Knopf (wie Miros Notiz-Bereich mit dem Stapel). */
const NOTE_TOOLS: readonly string[] = ['note', 'note-pad']

/** Reihenfolge der Leiste wie auf Miro; `shapes` steht für das Formen-Flyout. */
const LAYOUT: readonly string[] = [
	'select',
	'hand',
	'note',
	'text',
	'shapes',
	'draw',
	'arrow',
	'eraser',
	'laser',
]

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

/**
 * Senkrechte Werkzeugleiste links (wie auf Miro): alle Werkzeuge mit Kürzel im Tooltip, Formen als Flyout,
 * Laser nur für Staff, Emoji als letzter Knopf. Neben dem aktiven Werkzeug liegen seine Stiloptionen,
 * solange nichts ausgewählt ist.
 */
export function ToolBar() {
	const editor = useBoard()
	const toolId = useEditorState((s) => s.toolId)
	const readOnly = useEditorState((s) => s.readOnly)
	const staff = useEditorState((_s, e) => e.isStaff())
	const hasSelection = useEditorState((s) => s.selectedIds.length > 0)
	// Zuletzt genutztes Formen-Werkzeug (auch per Taste gewählt): Symbol des Gruppenknopfs
	const [shape, setShape] = useState(SHAPE_TOOLS[0])
	if (SHAPE_TOOLS.includes(toolId) && shape !== toolId) setShape(toolId)

	/** Werkzeug-Wahl im Flyout einer Gruppe (Formen, Notiz/Notizblock), daneben die Stiloptionen. */
	const choices = (group: string, ids: readonly string[], label: string) => (
		<div
			className="board-tool-flyout ui-panel"
			data-tool-options={group}
			onPointerDown={keepFocus}
			onMouseDown={keepFocus}
		>
			<div className="board-tool-shapes" role="group" aria-label={label}>
				{ids.map((s) => {
					const t = editor.getTool(s)
					if (!t) return null
					const hint = t.shortcut ? ` (${t.shortcut.toUpperCase()})` : ''
					return (
						<button
							key={s}
							type="button"
							className="ui-btn"
							data-tool={s}
							aria-pressed={toolId === s}
							aria-label={t.label}
							title={t.label + hint}
							onClick={() => editor.setTool(s)}
						>
							{TOOL_ICONS[s]}
						</button>
					)
				})}
			</div>
			<ToolStyleFlyout toolId={toolId} inline />
		</div>
	)

	const button = (id: string, extra?: { group?: boolean; label?: string; title?: string }) => {
		const tool = editor.getTool(id)
		if (!tool || (tool.staffOnly && !staff)) return null
		const hint = tool.shortcut ? ` (${tool.shortcut.toUpperCase()})` : ''
		const label = extra?.label ?? tool.label
		const active = extra?.group
			? SHAPE_TOOLS.includes(toolId)
			: id === 'note'
				? NOTE_TOOLS.includes(toolId)
				: toolId === id
		return (
			<button
				type="button"
				className="ui-btn"
				data-tool={extra?.group ? undefined : id}
				data-tool-group={extra?.group ? 'shapes' : undefined}
				aria-pressed={active}
				aria-label={label}
				title={extra?.title ?? label + hint}
				disabled={readOnly && tool.edits}
				// Kein Fokus auf dem Knopf: Tastenkürzel gehen weiter ans Board.
				onPointerDown={keepFocus}
				onClick={() => editor.setTool(id)}
			>
				{TOOL_ICONS[id] ?? tool.label.charAt(0)}
			</button>
		)
	}

	return (
		<div
			className="board-tools ui-panel ui-panel-col"
			role="toolbar"
			aria-label={t('Tools', 'Werkzeuge')}
			aria-orientation="vertical"
		>
			{LAYOUT.map((id) => {
				if (id === 'shapes') {
					const shapesActive = SHAPE_TOOLS.includes(toolId)
					const hints = SHAPE_TOOLS.map((s) => {
						const t = editor.getTool(s)
						return t ? `${t.label} ${t.shortcut?.toUpperCase() ?? ''}`.trim() : s
					})
					return (
						<span key="shapes" className="board-tool">
							{button(shape, {
								group: true,
								label: t('Shapes', 'Formen'),
								title: t(`Shapes (${hints.join(', ')})`, `Formen (${hints.join(', ')})`),
							})}
							{shapesActive && !hasSelection && choices('shapes', SHAPE_TOOLS, t('Shape', 'Form'))}
						</span>
					)
				}
				const b = button(id)
				if (!b) return null
				// Notiz: Flyout mit Notiz / Notizblock und den Stiloptionen, solange eines davon aktiv ist.
				const flyout =
					id === 'note' ? (
						NOTE_TOOLS.includes(toolId) &&
						!hasSelection &&
						!readOnly &&
						choices('note', NOTE_TOOLS, t('Note type', 'Notiz-Art'))
					) : toolId === id && !hasSelection ? (
						<ToolStyleFlyout toolId={id} />
					) : null
				return (
					<span key={id} className="board-tool">
						{b}
						{flyout}
					</span>
				)
			})}
			<EmojiPicker />
		</div>
	)
}
