import { t } from '../../../i18n'
import type { Editor as TipTapEditor } from '@tiptap/core'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { pageToScreen } from '../../core'
import type { ColorName, SizeName } from '../../core'
import { useBoard, useEditorState, useShapesVersion } from '../editor/context'
import { paletteFor } from '../shapes/palette'
import { followCamera } from './follow'
import {
	colorLabel,
	fontSizesFor,
	PANEL_COLORS,
	SIZE_LABELS,
	SIZES,
	styleValue,
	swatch,
} from './styles'

/** Abstand über der bearbeiteten Shape (px) und Mindestabstand zum oberen Rand (unter der Steuerleiste). */
const GAP = 10
const EDGE = 72
/** Farbe des Textmarker-Symbols (Standard-Hervorhebung). */
const MARKER_COLOR = '#f1ac4b'

type Menu = 'shape' | 'font' | 'highlight' | 'size' | null

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

/** Rendert neu bei jeder Transaktion/Auswahl im TipTap-Editor (aktive Marks, Größe der Auswahl). */
function useTipTapTick(te: TipTapEditor | null) {
	const [, setTick] = useState(0)
	useEffect(() => {
		if (!te) return
		const tick = () => setTick((t) => t + 1)
		te.on('transaction', tick)
		te.on('selectionUpdate', tick)
		return () => {
			te.off('transaction', tick)
			te.off('selectionUpdate', tick)
		}
	}, [te])
}

/** Größe der Textauswahl: über Marks je Bereich, ohne Mark die der Shape; gemischt = `undefined`. */
function selectionSize(
	te: TipTapEditor,
	sizes: Record<SizeName, number>,
	shapeSize: SizeName | 'gemischt',
): SizeName | undefined {
	const level = shapeSize === 'gemischt' ? undefined : shapeSize
	if (te.state.selection.empty) return level
	const found = new Set<string | null>()
	const { from, to } = te.state.selection
	te.state.doc.nodesBetween(from, to, (node) => {
		if (!node.isText) return true
		const mark = node.marks.find((m) => m.type.name === 'fontSize')
		found.add((mark?.attrs.size as string | undefined) ?? null)
		return false
	})
	if (found.size > 1) return undefined
	const only = [...found][0]
	if (only == null) return level
	return SIZES.find((k) => sizes[k] === parseFloat(only))
}

function Popover({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="board-text-popover" role="dialog" aria-label={label}>
			{children}
		</div>
	)
}

/**
 * Text-Toolbar über der Shape in Bearbeitung (hängt an `editor.textEditor`): Shape-Farbe, Schriftfarbe,
 * Hervorhebung, Schriftgröße (ohne Textauswahl für die ganze Shape, mit Auswahl je Bereich; Cmd/Strg +/−),
 * Fett, Kursiv, Aufzählung. Knöpfe nehmen dem Text nie den Fokus.
 */
export function TextToolbar() {
	const editor = useBoard()
	useShapesVersion()
	const editingId = useEditorState((s) => s.editingId)
	const te = useEditorState((_s, e) => e.textEditor)
	useTipTapTick(te)
	const [menu, setMenu] = useState<Menu>(null)
	const ref = useRef<HTMLDivElement>(null)
	const shape = editingId ? editor.getShape(editingId) : undefined
	const bounds = shape ? editor.getPageBounds(shape) : null
	const sizes = fontSizesFor(shape?.type)
	const shapeSize = shape ? styleValue(editor, [shape], 'size') : 'm'
	const active = te ? selectionSize(te, sizes, shapeSize) : undefined

	// Menü schließt bei jedem Wechsel der Bearbeitung.
	useEffect(() => setMenu(null), [editingId])

	// Lage folgt Kamera und Shape; über der Shape, bei zu wenig Platz darunter.
	useLayoutEffect(() => {
		const el = ref.current
		if (!el || !bounds) return
		return followCamera(el, editor.camera, (h) => {
			const camera = editor.camera.camera
			const top = pageToScreen(camera, { x: bounds.x + bounds.w / 2, y: bounds.y })
			const bottom = pageToScreen(camera, { x: 0, y: bounds.y + bounds.h }).y
			const y = top.y - GAP - h >= EDGE ? top.y - GAP - h : bottom + GAP
			return `translate(${Math.round(top.x)}px, ${Math.round(y)}px) translateX(-50%)`
		})
	})

	// Cmd/Strg + / −: Schriftgröße der Textauswahl stufenweise (nur mit Auswahl, sonst Browser-Zoom).
	const stepRef = useRef<(dir: 1 | -1) => void>(() => {})
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || !te || te.state.selection.empty) return
			const bigger = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd'
			const smaller = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract'
			if (!bigger && !smaller) return
			e.preventDefault()
			e.stopPropagation()
			stepRef.current(bigger ? 1 : -1)
		}
		document.addEventListener('keydown', onKey, true)
		return () => document.removeEventListener('keydown', onKey, true)
	}, [te])

	if (!te || !shape || !bounds) return null

	const setShapeColor = (c: ColorName) => {
		editor.setStyle('color', c)
		setMenu(null)
	}
	const setMark = (name: 'textColor' | 'backgroundColor', color: string | null) => {
		const chain = te.chain().focus()
		;(color ? chain.setMark(name, { color }) : chain.unsetMark(name)).run()
		setMenu(null)
	}
	const applySize = (key: SizeName) => {
		if (te.state.selection.empty) editor.setStyle('size', key)
		else
			te.chain()
				.focus()
				.setMark('fontSize', { size: `${sizes[key]}px` })
				.run()
		setMenu(null)
	}
	stepRef.current = (dir) => {
		const index = SIZES.indexOf(active ?? 'm')
		const next = Math.max(0, Math.min(SIZES.length - 1, index + dir))
		if (next !== index)
			te.chain()
				.focus()
				.setMark('fontSize', { size: `${sizes[SIZES[next]]}px` })
				.run()
	}

	const notes = shape.type === 'note' || shape.type === 'note-pad'
	const shapeColor = styleValue(editor, [shape], 'color')
	const hasColor = shapeColor !== 'gemischt' && 'color' in shape.props
	const toggle = (m: Menu) => setMenu(menu === m ? null : m)
	const mark = (name: 'bold' | 'italic' | 'bulletList') => te.isActive(name)

	return (
		<div
			ref={ref}
			className="board-text-toolbar"
			role="toolbar"
			aria-label={t('Format text', 'Text formatieren')}
			data-testid="text-toolbar"
			onPointerDown={keepFocus}
			onMouseDown={keepFocus}
		>
			{hasColor && (
				<span className="board-text-tool">
					<button
						type="button"
						className="board-swatch"
						aria-label={`${t('Shape color', 'Farbe der Shape')}: ${colorLabel(shapeColor as ColorName, notes)}`}
						title={`${t('Color', 'Farbe')}: ${colorLabel(shapeColor as ColorName, notes)}`}
						aria-expanded={menu === 'shape'}
						style={{ background: swatch(shapeColor as ColorName, notes) }}
						onClick={() => toggle('shape')}
					/>
					{menu === 'shape' && (
						<Popover label={t('Choose color', 'Farbe wählen')}>
							{PANEL_COLORS.map((c) => (
								<button
									key={c}
									type="button"
									className="board-swatch"
									data-color={c}
									aria-label={colorLabel(c, notes)}
									title={colorLabel(c, notes)}
									aria-pressed={shapeColor === c}
									style={{ background: swatch(c, notes) }}
									onClick={() => setShapeColor(c)}
								/>
							))}
						</Popover>
					)}
				</span>
			)}
			<span className="board-text-tool">
				<button
					type="button"
					aria-label={t('Text color', 'Schriftfarbe')}
					title={t('Text color', 'Schriftfarbe')}
					aria-expanded={menu === 'font'}
					onClick={() => toggle('font')}
				>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<path d="M5 18 12 5l7 13M8 14h8" stroke="currentColor" strokeWidth="2" />
						<rect x="4" y="20" width="16" height="2.5" fill="currentColor" />
					</svg>
				</button>
				{menu === 'font' && (
					<Popover label={t('Choose text color', 'Schriftfarbe wählen')}>
						{PANEL_COLORS.map((c) => (
							<button
								key={c}
								type="button"
								className="board-swatch"
								data-text-color={c}
								aria-label={`${t('Text color', 'Schriftfarbe')} ${colorLabel(c, false)}`}
								title={colorLabel(c, false)}
								style={{ background: paletteFor(c).solid }}
								onClick={() => setMark('textColor', paletteFor(c).solid)}
							/>
						))}
						<button
							type="button"
							className="board-popover-clear"
							onClick={() => setMark('textColor', null)}
						>
							{t('Remove', 'Entfernen')}
						</button>
					</Popover>
				)}
			</span>
			<span className="board-text-tool">
				<button
					type="button"
					aria-label={t('Highlight', 'Texthervorhebung')}
					title={t('Highlight', 'Texthervorhebung')}
					aria-expanded={menu === 'highlight'}
					onClick={() => toggle('highlight')}
				>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<path d="M9 11 4 16v4h4l5-5" stroke="currentColor" strokeWidth="1.8" />
						<path
							d="m13 15 6-6-4-4-6 6z"
							fill={MARKER_COLOR}
							stroke="currentColor"
							strokeWidth="1.8"
						/>
					</svg>
				</button>
				{menu === 'highlight' && (
					<Popover label={t('Choose highlight', 'Hervorhebung wählen')}>
						{PANEL_COLORS.map((c) => (
							<button
								key={c}
								type="button"
								className="board-swatch"
								data-highlight={c}
								aria-label={`${t('Highlight', 'Hervorhebung')} ${colorLabel(c, true)}`}
								title={colorLabel(c, true)}
								style={{ background: paletteFor(c).noteFill }}
								onClick={() => setMark('backgroundColor', paletteFor(c).noteFill)}
							/>
						))}
						<button
							type="button"
							className="board-popover-clear"
							onClick={() => setMark('backgroundColor', null)}
						>
							{t('Remove', 'Entfernen')}
						</button>
					</Popover>
				)}
			</span>
			<span className="board-text-tool">
				<button
					type="button"
					className="board-text-size"
					aria-label={t('Text size', 'Schriftgröße')}
					title={t('Text size (Cmd/Ctrl + / −)', 'Schriftgröße (Cmd/Strg + / −)')}
					aria-expanded={menu === 'size'}
					onClick={() => toggle('size')}
				>
					{active ? SIZE_LABELS[active] : '–'}
				</button>
				{menu === 'size' && (
					<Popover label={t('Choose text size', 'Schriftgröße wählen')}>
						{SIZES.map((k) => (
							<button
								key={k}
								type="button"
								data-size={k}
								aria-pressed={active === k}
								onClick={() => applySize(k)}
							>
								{SIZE_LABELS[k]}
							</button>
						))}
						{!te.state.selection.empty && (
							<button
								type="button"
								className="board-popover-clear"
								onClick={() => {
									te.chain().focus().unsetMark('fontSize').run()
									setMenu(null)
								}}
							>
								{t('Remove', 'Entfernen')}
							</button>
						)}
					</Popover>
				)}
			</span>
			<span className="board-text-sep" />
			<button
				type="button"
				aria-label={t('Bold', 'Fett')}
				title={t('Bold (Cmd/Ctrl+B)', 'Fett (Cmd/Strg+B)')}
				aria-pressed={mark('bold')}
				onClick={() => te.chain().focus().toggleBold().run()}
			>
				<strong>B</strong>
			</button>
			<button
				type="button"
				aria-label={t('Italic', 'Kursiv')}
				title={t('Italic (Cmd/Ctrl+I)', 'Kursiv (Cmd/Strg+I)')}
				aria-pressed={mark('italic')}
				onClick={() => te.chain().focus().toggleItalic().run()}
			>
				<em>I</em>
			</button>
			<button
				type="button"
				aria-label={t('Bulleted list', 'Aufzählung')}
				title={t('Bulleted list', 'Aufzählung')}
				aria-pressed={mark('bulletList')}
				onClick={() => te.chain().focus().toggleBulletList().run()}
			>
				<svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
					<circle cx="4" cy="5" r="1.5" fill="currentColor" />
					<circle cx="4" cy="10" r="1.5" fill="currentColor" />
					<circle cx="4" cy="15" r="1.5" fill="currentColor" />
					<path d="M8 5h9M8 10h9M8 15h9" stroke="currentColor" strokeWidth="1.8" />
				</svg>
			</button>
		</div>
	)
}
