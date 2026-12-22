import { t } from '../../../i18n'
import { boxCenter } from '../../core'
import type { Vec } from '../../core'
import type { BoardEditor } from '../editor/BoardEditor'
import { parseClipboard } from '../editor/clipboard'
import { toEmbed } from './embeds'
import { insertEmbed, insertFiles, insertText, type MediaDeps } from './insert'

const isEditable = (t: EventTarget | null) =>
	typeof HTMLElement !== 'undefined' &&
	t instanceof HTMLElement &&
	(t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

function filesOf(data: DataTransfer | null): File[] {
	if (!data) return []
	const files = [...data.files]
	if (files.length > 0) return files
	// Manche Quellen (Screenshots aus der Zwischenablage) liefern die Datei nur als Item.
	return [...data.items]
		.filter((item) => item.kind === 'file')
		.map((item) => item.getAsFile())
		.filter((f): f is File => f !== null)
}

/** Eingefügter Text bis zu dieser Länge wird ein Text auf dem Board */
const PASTE_TEXT_MAX = 5000
const VIDEO_LINK =
	/^https?:\/\/(?:\S+\.)?(?:vimeo\.com|loom\.com|dailymotion\.com|wistia\.com|\S*sharepoint\.com)\/\S+$/

/** So lange (ms) ohne `dragover` gilt ein Zug als beendet (Safari meldet das Verlassen des Fensters nicht immer). */
const DRAG_IDLE_MS = 600

export interface InstallOptions {
	/** Wird gerufen, wenn eine Datei über das Board gezogen wird (`true`) und wenn der Zug endet (`false`) */
	onDragState?: (aktiv: boolean) => void
}

/**
 * Dateien und Links aufs Board bringen: dokumentweit Drag & Drop (Dateien, gezogene Links) und Einfügen
 * (Zwischenablage-Dateien und -Bilder, YouTube-/Drive-Links, sonst Text). Eigene Shapes aus der Zwischenablage behandelt
 * `installClipboard`; Textfelder und die laufende Textbearbeitung behalten ihr eigenes Einfügen. Über `onDragState`
 * erfährt die Oberfläche, wann eine Datei darüber schwebt (für den Ablege-Rahmen; nie bei nur lesenden Nutzern, nie
 * bei bloßen Links). Gibt das Aufräumen zurück.
 */
export function installMediaInput(
	editor: BoardEditor,
	deps: MediaDeps,
	doc: Document = document,
	{ onDragState }: InstallOptions = {},
): () => void {
	let depth = 0
	let aktiv = false
	let idle: ReturnType<typeof setTimeout> | undefined
	const setAktiv = (next: boolean) => {
		if (next === aktiv) return
		aktiv = next
		onDragState?.(next)
	}
	const stopDrag = () => {
		depth = 0
		clearTimeout(idle)
		setAktiv(false)
	}
	const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
	const armIdle = () => {
		clearTimeout(idle)
		idle = setTimeout(stopDrag, DRAG_IDLE_MS)
	}
	const onDragEnter = (e: DragEvent) => {
		if (!hasFiles(e) || editor.state.readOnly) return
		depth++
		setAktiv(true)
		armIdle()
	}
	const onDragLeave = (e: DragEvent) => {
		if (!hasFiles(e)) return
		depth = Math.max(0, depth - 1)
		if (depth === 0) stopDrag()
	}

	/** Seitenpunkt unter einer Client-Position (relativ zum Board-Ausschnitt). */
	const pageAt = (clientX: number, clientY: number): Vec => {
		const viewport = doc.querySelector('.board-viewport')
		const rect = viewport?.getBoundingClientRect() ?? { left: 0, top: 0 }
		return editor.screenToPage({ x: clientX - rect.left, y: clientY - rect.top })
	}
	const pastePoint = () => editor.lastPagePoint ?? boxCenter(editor.getViewportPageBounds())

	const onDragOver = (e: DragEvent) => {
		const types = e.dataTransfer?.types ?? []
		if (!types.includes('Files') && !types.includes('text/uri-list')) return
		e.preventDefault()
		if (e.dataTransfer) e.dataTransfer.dropEffect = editor.state.readOnly ? 'none' : 'copy'
		if (aktiv) armIdle()
		else if (hasFiles(e) && !editor.state.readOnly) {
			setAktiv(true)
			armIdle()
		}
	}

	const onDrop = (e: DragEvent) => {
		stopDrag()
		const data = e.dataTransfer
		if (!data) return
		const files = filesOf(data)
		const at = pageAt(e.clientX, e.clientY)
		if (files.length > 0) {
			e.preventDefault()
			void insertFiles(editor, files, at, deps)
			return
		}
		const embed = toEmbed(data.getData('text/uri-list') || data.getData('text/plain'))
		if (embed) {
			e.preventDefault()
			if (!editor.state.readOnly) insertEmbed(editor, embed, at)
		}
	}

	const onPaste = (e: ClipboardEvent) => {
		if (isEditable(e.target) || editor.state.editingId || editor.state.readOnly) return
		const data = e.clipboardData
		const files = filesOf(data)
		if (files.length > 0) {
			e.preventDefault()
			void insertFiles(editor, files, pastePoint(), deps)
			return
		}
		const text = data?.getData('text/plain') ?? ''
		if (parseClipboard(text)) return
		const embed = toEmbed(text)
		if (embed) {
			e.preventDefault()
			insertEmbed(editor, embed, pastePoint())
			return
		}
		if (!text.trim()) return
		e.preventDefault()
		if (text.length > PASTE_TEXT_MAX) {
			deps.notify(
				t(
					'This text is too long to paste. Save it as a file and drop it on the board.',
					'Der Text ist zum Einfügen zu lang. Speichere ihn als Datei und zieh sie aufs Board.',
				),
			)
			return
		}
		insertText(editor, text, pastePoint())
		if (VIDEO_LINK.test(text.trim())) {
			deps.notify(
				t(
					'Only YouTube and Google Drive videos play on the board. The link was added as text.',
					'Auf dem Board laufen nur Videos von YouTube und Google Drive. Der Link steht jetzt als Text da.',
				),
			)
		}
	}

	const win = doc.defaultView
	doc.addEventListener('dragenter', onDragEnter)
	doc.addEventListener('dragleave', onDragLeave)
	doc.addEventListener('dragover', onDragOver)
	doc.addEventListener('drop', onDrop)
	doc.addEventListener('dragend', stopDrag)
	doc.addEventListener('paste', onPaste)
	win?.addEventListener('blur', stopDrag)
	return () => {
		stopDrag()
		doc.removeEventListener('dragenter', onDragEnter)
		doc.removeEventListener('dragleave', onDragLeave)
		doc.removeEventListener('dragover', onDragOver)
		doc.removeEventListener('drop', onDrop)
		doc.removeEventListener('dragend', stopDrag)
		doc.removeEventListener('paste', onPaste)
		win?.removeEventListener('blur', stopDrag)
	}
}
