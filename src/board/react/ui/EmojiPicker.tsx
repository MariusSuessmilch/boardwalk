import { t } from '../../../i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FONT_SIZES, LINE_HEIGHT } from '../../core'
import type { Vec } from '../../core'
import { CloseIcon, SmileIcon } from '../chrome/icons'
import { useDismiss } from '../chrome/useDismiss'
import type { BoardEditor } from '../editor/BoardEditor'
import { useBoard, useEditorState } from '../editor/context'
import { EMOJI_SIZE, textMinWidth } from '../shapes/text'

const EMOJI_GROUPS: { label: string; emojis: string[] }[] = [
	{
		label: t('Reactions', 'Reaktion'),
		emojis: ['👍', '👎', '👏', '🙌', '🙏', '💪', '🤝', '👀', '🫶', '✋', '🤚', '👋'],
	},
	{
		label: t('Feelings', 'Gefühl'),
		emojis: ['😀', '😂', '😍', '🤩', '😎', '🤔', '🤯', '😅', '😢', '😡', '😴', '🥳'],
	},
	{
		label: t('Symbols', 'Symbol'),
		emojis: ['✅', '❌', '⭐', '❗', '❓', '💡', '🔥', '⚡', '🚀', '🎯', '📌', '⏰'],
	},
	{
		label: t('Hearts', 'Herz'),
		emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💖', '💯', '✨'],
	},
	{
		label: t('Learning', 'Lernen'),
		emojis: ['📚', '✏️', '📝', '🧠', '💭', '🎓', '🔍', '📊', '📈', '🛠️', '⚙️', '🤖'],
	},
	{
		label: t('Nature', 'Natur'),
		emojis: ['🌱', '🌳', '🌸', '🌈', '☀️', '⛅', '🌙', '🌟', '🌍', '🌊', '🍀', '🌻'],
	},
]

/**
 * Emoji gewählt: in die laufende Textbearbeitung (am Cursor), sonst Platzier-Modus (`startEmoji`): Das Emoji folgt
 * dem Zeiger, der nächste Klick aufs Board setzt es dort.
 */
export function chooseEmoji(editor: BoardEditor, emoji: string): 'inserted' | 'placing' {
	const te = editor.textEditor
	if (editor.state.editingId && te) {
		te.chain().focus().insertContent({ type: 'text', text: emoji }).run()
		return 'inserted'
	}
	editor.startEmoji(emoji)
	return 'placing'
}

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

/** Liegt das Ziel auf dem Board selbst (nicht auf einer Leiste oder einem Panel darüber)? */
function boardUnder(target: EventTarget | null): Element | null {
	return target instanceof Element ? target.closest('.board-viewport') : null
}

/**
 * Vorschau im Platzier-Modus: das gewählte Emoji halbtransparent am Zeiger, so groß, wie es gesetzt wird (Zoom). Nur
 * über dem Board und nur mit Maus oder Stift; mit Touch setzt das Tippen ohne Vorschau. Position und Zoom gehen pro
 * Bild (requestAnimationFrame) direkt in den Transform, React rendert bei Bewegung nichts neu.
 */
export function EmojiPreview() {
	const editor = useBoard()
	const emoji = useEditorState((s) => (s.toolId === 'emoji' ? s.emoji : null))
	const ref = useRef<HTMLDivElement>(null)

	useEffect(() => {
		const el = ref.current
		if (!emoji || !el) return
		let pointer: Vec | null = null
		let frame = 0
		const apply = () => {
			frame = 0
			if (!pointer) {
				el.style.visibility = 'hidden'
				return
			}
			const { z } = editor.camera.camera
			// Mitte des Emojis auf den Zeiger: erst um die halbe eigene Größe zurück, dann skalieren, dann verschieben.
			el.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0) scale(${z}) translate(-50%, -50%)`
			el.style.visibility = 'visible'
		}
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(apply)
		}
		const onMove = (e: PointerEvent) => {
			const board = e.pointerType === 'touch' ? null : boardUnder(e.target)
			if (board) {
				const rect = board.getBoundingClientRect()
				pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top }
			} else {
				pointer = null
			}
			schedule()
		}
		const onOut = (e: PointerEvent) => {
			if (e.relatedTarget) return
			pointer = null
			schedule()
		}
		window.addEventListener('pointermove', onMove)
		window.addEventListener('pointerout', onOut)
		const unsubscribe = editor.camera.subscribe(schedule)
		return () => {
			window.removeEventListener('pointermove', onMove)
			window.removeEventListener('pointerout', onOut)
			unsubscribe()
			cancelAnimationFrame(frame)
		}
	}, [editor, emoji])

	if (!emoji) return null
	return (
		<div
			ref={ref}
			className="board-emoji-preview"
			data-emoji-preview=""
			aria-hidden="true"
			style={{
				fontSize: FONT_SIZES[EMOJI_SIZE],
				lineHeight: LINE_HEIGHT,
				minWidth: textMinWidth(EMOJI_SIZE),
			}}
		>
			{emoji}
		</div>
	)
}

/**
 * Emoji-Knopf in der Werkzeugleiste (wie Miros Sticker) mit Auswahl-Panel rechts daneben. Ein gewähltes Emoji
 * schließt das Panel und startet den Platzier-Modus (Knopf bleibt gedrückt); ein erneuter Klick auf den Knopf bricht
 * ihn ab.
 */
export function EmojiPicker() {
	const editor = useBoard()
	const readOnly = useEditorState((s) => s.readOnly)
	const placing = useEditorState((s) => s.toolId === 'emoji')
	const [open, setOpen] = useState(false)
	const rootRef = useRef<HTMLDivElement>(null)
	const close = useCallback(() => setOpen(false), [])
	useDismiss(rootRef, open, close)

	if (readOnly) return null
	return (
		<div
			ref={rootRef}
			className="board-tool board-emoji"
			onPointerDown={keepFocus}
			onMouseDown={keepFocus}
		>
			<button
				type="button"
				className="ui-btn board-emoji-fab"
				aria-label={t('Insert emoji', 'Emoji einfügen')}
				aria-expanded={open}
				aria-pressed={open || placing}
				title={
					placing
						? t('Cancel placing (Esc)', 'Platzieren abbrechen (Esc)')
						: t('Insert emoji', 'Emoji einfügen')
				}
				onClick={() => (placing ? editor.setTool('select') : setOpen((o) => !o))}
			>
				<SmileIcon />
			</button>
			{open && (
				<div
					className="board-emoji-panel ui-panel"
					role="dialog"
					aria-label={t('Insert emoji', 'Emoji einfügen')}
				>
					<header>
						<span>{t('Insert emoji', 'Emoji einfügen')}</span>
						<button
							type="button"
							className="ui-btn"
							aria-label={t('Close', 'Schließen')}
							onClick={() => setOpen(false)}
						>
							<CloseIcon />
						</button>
					</header>
					<p>
						{t(
							'Pick an emoji, then click the board: it lands at the pointer. While you edit a text, it goes to the cursor.',
							'Emoji wählen, dann aufs Board klicken: Es landet am Zeiger. Beim Bearbeiten eines Textes kommt es an den Cursor.',
						)}
					</p>
					<div className="board-emoji-groups">
						{EMOJI_GROUPS.map((group) => (
							<div key={group.label}>
								<div className="board-emoji-label">{group.label}</div>
								<div className="board-emoji-row">
									{group.emojis.map((emoji) => (
										<button
											key={emoji}
											type="button"
											title={emoji}
											onClick={() => {
												if (chooseEmoji(editor, emoji) === 'placing') setOpen(false)
											}}
										>
											{emoji}
										</button>
									))}
								</div>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	)
}
