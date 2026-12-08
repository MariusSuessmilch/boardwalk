import { Editor } from '@tiptap/core'
import { useEffect, useRef } from 'react'
import type { RichText } from '../../core'
import { useBoard } from '../editor/context'
import { richTextExtensions } from './extensions'

interface Props {
	/**
	 * Startinhalt, falls die Bearbeitung noch keinen hat (sonst gilt `getEditingRichText` des Board-Editors); spätere
	 * Änderungen von außen werden während der Bearbeitung nicht übernommen. Dafür sperrt der Board-Editor die Shape für
	 * die anderen und fängt trotzdem eintreffende fremde Textänderungen ab (`checkEditConflict`).
	 */
	initial: RichText
	className?: string
	/** Jede Änderung: JSON sowie Höhe und Breite des Textes (Layout-px, vor Skalierung) */
	onChange: (value: RichText, height: number, width: number) => void
}

/**
 * Rich Text im Editiermodus: TipTap-Editor (gleiche Erweiterungen wie die statische Darstellung), direkt über
 * `@tiptap/core` eingehängt. Fokus ans Ende, Escape beendet über den Board-Editor. Änderungen gibt `onChange`
 * weiter; gedrosselt in den Store schreibt der Board-Editor (`updateEditing`). Der TipTap-Editor wird dem
 * Board-Editor gemeldet (`setTextEditor`), dort hängt sich die Text-Toolbar ein.
 *
 * Fokus synchron: TipTaps `autofocus` setzt den Fokus erst nach `setTimeout` + `requestAnimationFrame`. Wer direkt
 * nach dem Setzen einer Note lostippt, verlor sonst die ersten Zeichen („Hallo“ → „allo“). Die Auswahl steht durch
 * `autofocus: 'end'` schon beim Erzeugen am Ende, `view.focus()` setzt den DOM-Fokus sofort.
 *
 * Bewusst ohne `@tiptap/react`: `@tiptap/core` reicht für einen Editor ohne React-Knoten. TipTap liegt im
 * Board-Chunk des Startpfads (Budget in `.size-limit.json`), die React-Anbindung brächte dort nur mehr Code.
 */
export function RichTextEditor({ initial, className, onChange }: Props) {
	const board = useBoard()
	const hostRef = useRef<HTMLDivElement>(null)
	const initialRef = useRef(initial)
	const onChangeRef = useRef(onChange)
	useEffect(() => {
		onChangeRef.current = onChange
	}, [onChange])

	useEffect(() => {
		const host = hostRef.current
		if (!host) return
		const editor = new Editor({
			element: host,
			extensions: richTextExtensions,
			// Neu eingehängt während der Bearbeitung: mit der noch nicht geschriebenen Eingabe weiter.
			content: board.getEditingRichText() ?? initialRef.current,
			autofocus: 'end',
			editorProps: {
				attributes: { class: `board-rich-text${className ? ` ${className}` : ''}` },
				handleKeyDown: (_view, event) => {
					if (event.key !== 'Escape') return false
					board.stopEditing()
					return true
				},
			},
			onUpdate: ({ editor: e }) => {
				const dom = e.view.dom as HTMLElement
				onChangeRef.current(e.getJSON() as RichText, dom.offsetHeight, dom.offsetWidth)
			},
		})
		editor.view.focus()
		board.setTextEditor(editor)
		return () => {
			board.setTextEditor(null)
			editor.destroy()
		}
	}, [board, className])

	return <div ref={hostRef} className="board-rich-text-editor" />
}
