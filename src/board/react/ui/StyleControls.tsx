import { t } from '../../../i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AnyShape, FillStyle } from '../../core'
import { useDismiss } from '../chrome/useDismiss'
import type { EditorStyles, StyleKey } from '../editor/BoardEditor'
import { useBoard, useEditorState } from '../editor/context'
import {
	colorLabel,
	FILL_LABELS,
	FILLS,
	PANEL_COLORS,
	SIZE_LABELS,
	SIZES,
	styleValue,
	swatch,
	TOOL_STYLES,
} from './styles'

/** Darstellung gemischter Farben in der Auswahl. */
const MIXED = 'repeating-linear-gradient(45deg, #cfccc6 0 4px, #fff 4px 8px)'

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

export function FillIcon({ fill }: { fill: FillStyle }) {
	return (
		<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
			<rect
				x="2.5"
				y="2.5"
				width="13"
				height="13"
				rx="2"
				fill={fill === 'solid' ? 'currentColor' : fill === 'semi' ? 'rgba(29,28,26,0.25)' : 'none'}
				stroke="currentColor"
				strokeWidth="1.6"
			/>
		</svg>
	)
}

interface Props {
	/** Shapes, deren Stil gezeigt und geändert wird; leer = Stil für neue Shapes des Werkzeugs */
	shapes: readonly AnyShape[]
	keys: ReadonlySet<StyleKey>
	/** Farbfelder als Note-Füllung statt Linienfarbe zeigen */
	notes: boolean
	/**
	 * `compact` (Kontext-Leiste an der Auswahl, wie Miro): je Stil ein Chip, der eine Palette aufklappt.
	 * `inline` (Flyout neben dem Werkzeug): alle Optionen direkt.
	 */
	variant: 'compact' | 'inline'
}

/** Farbe, Größe, Füllung; Werte aus der Auswahl (gemeinsam oder gemischt) bzw. für das aktive Werkzeug. */
export function StyleControls({ shapes, keys, notes, variant }: Props) {
	const editor = useBoard()
	useEditorState((_s, e) => `${e.styles.color}|${e.styles.size}|${e.styles.fill}`)
	const [menu, setMenu] = useState<StyleKey | null>(null)
	const ref = useRef<HTMLDivElement>(null)
	const close = useCallback(() => setMenu(null), [])
	useDismiss(ref, menu !== null, close)
	// Andere Auswahl: offene Palette schließen
	const selectionKey = shapes.map((s) => s.id).join(',')
	useEffect(() => setMenu(null), [selectionKey])

	const color = styleValue(editor, shapes, 'color')
	const size = styleValue(editor, shapes, 'size')
	const fill = styleValue(editor, shapes, 'fill')
	const set = <K extends StyleKey>(key: K, value: EditorStyles[K]) => {
		editor.setStyle(key, value)
		setMenu(null)
	}
	const toggle = (key: StyleKey) => setMenu((m) => (m === key ? null : key))
	const inline = variant === 'inline'
	const colorTitle = `${t('Color', 'Farbe')}: ${color === 'gemischt' ? t('mixed', 'gemischt') : colorLabel(color, notes)}`

	const colors = (
		<div className="board-style-colors" role="group" aria-label={t('Color', 'Farbe')}>
			{PANEL_COLORS.map((c) => (
				<button
					key={c}
					type="button"
					className="board-swatch"
					data-color={c}
					aria-label={colorLabel(c, notes)}
					aria-pressed={color === c}
					title={colorLabel(c, notes)}
					style={{ background: swatch(c, notes) }}
					onClick={() => set('color', c)}
				/>
			))}
		</div>
	)
	const sizes = (
		<div className="board-style-row" role="group" aria-label={t('Size', 'Größe')}>
			{SIZES.map((s) => (
				<button
					key={s}
					type="button"
					data-size={s}
					aria-pressed={size === s}
					aria-label={t(`Size ${SIZE_LABELS[s]}`, `Größe ${SIZE_LABELS[s]}`)}
					onClick={() => set('size', s)}
				>
					{SIZE_LABELS[s]}
				</button>
			))}
		</div>
	)
	const fills = (
		<div className="board-style-row" role="group" aria-label={t('Fill', 'Füllung')}>
			{FILLS.map((f) => (
				<button
					key={f}
					type="button"
					data-fill={f}
					aria-pressed={fill === f}
					aria-label={FILL_LABELS[f]}
					title={FILL_LABELS[f]}
					onClick={() => set('fill', f)}
				>
					<FillIcon fill={f} />
				</button>
			))}
		</div>
	)

	if (inline) {
		return (
			<div className="board-style board-style-inline" role="group" aria-label={t('Style', 'Stil')}>
				{keys.has('color') && colors}
				{keys.has('size') && sizes}
				{keys.has('fill') && fills}
			</div>
		)
	}

	const popover = (key: StyleKey, label: string, body: React.ReactNode) =>
		menu === key && (
			<div className="ui-popover board-style-popover" role="dialog" aria-label={label}>
				{body}
			</div>
		)

	return (
		<div
			ref={ref}
			className="board-style board-style-compact"
			role="group"
			aria-label={t('Style', 'Stil')}
			onPointerDown={keepFocus}
			onMouseDown={keepFocus}
		>
			{keys.has('color') && (
				<span className="board-style-item">
					<button
						type="button"
						className="ui-btn board-style-chip"
						data-style="color"
						aria-label={colorTitle}
						aria-haspopup="dialog"
						aria-expanded={menu === 'color'}
						title={colorTitle}
						onClick={() => toggle('color')}
					>
						<span
							className="board-swatch"
							style={{ background: color === 'gemischt' ? MIXED : swatch(color, notes) }}
						/>
					</button>
					{popover('color', t('Choose color', 'Farbe wählen'), colors)}
				</span>
			)}
			{keys.has('size') && (
				<span className="board-style-item">
					<button
						type="button"
						className="ui-btn board-style-chip board-style-size"
						data-style="size"
						aria-label={t('Size', 'Größe')}
						aria-haspopup="dialog"
						aria-expanded={menu === 'size'}
						title={t('Size', 'Größe')}
						onClick={() => toggle('size')}
					>
						{size === 'gemischt' ? '–' : SIZE_LABELS[size]}
					</button>
					{popover('size', t('Choose size', 'Größe wählen'), sizes)}
				</span>
			)}
			{keys.has('fill') && (
				<span className="board-style-item">
					<button
						type="button"
						className="ui-btn board-style-chip"
						data-style="fill"
						aria-label={t('Fill', 'Füllung')}
						aria-haspopup="dialog"
						aria-expanded={menu === 'fill'}
						title={t('Fill', 'Füllung')}
						onClick={() => toggle('fill')}
					>
						<FillIcon fill={fill === 'gemischt' ? 'none' : fill} />
					</button>
					{popover('fill', t('Choose fill', 'Füllung wählen'), fills)}
				</span>
			)}
		</div>
	)
}

/**
 * Stiloptionen des aktiven Werkzeugs als Flyout neben seinem Knopf (wie Miros Stift- und Formen-Optionen);
 * nur ohne Auswahl und ohne Schreibschutz. `inline` = nur der Inhalt (der Aufrufer stellt das Panel).
 */
export function ToolStyleFlyout({ toolId, inline = false }: { toolId: string; inline?: boolean }) {
	const readOnly = useEditorState((s) => s.readOnly)
	const keys = TOOL_STYLES[toolId]
	if (!keys || readOnly) return null
	const controls = (
		<StyleControls
			shapes={[]}
			keys={new Set(keys)}
			notes={toolId === 'note' || toolId === 'note-pad'}
			variant="inline"
		/>
	)
	if (inline) return controls
	return (
		<div
			className="board-tool-flyout ui-panel"
			data-tool-options={toolId}
			onPointerDown={keepFocus}
			onMouseDown={keepFocus}
		>
			{controls}
		</div>
	)
}
