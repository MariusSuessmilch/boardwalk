import { t } from '../../i18n'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useBoard } from './editor/context'
import { contentDenied } from './fragments'
import { defaultMediaDeps } from './media/insert'
import { installMediaInput } from './media/install'
import { EmojiPreview } from './ui/EmojiPicker'
import { SelectionToolbar } from './ui/SelectionToolbar'
import { TextToolbar } from './ui/TextToolbar'
import './tools.css'

/** So lange (ms) bleibt ein Hinweis (z. B. Datei nicht erlaubt, mit der Liste der Arten) stehen. */
const NOTICE_MS = 6000

/** Bleibt stehen, sobald eine Folie mit 401 abgewiesen wurde (fragments.ts, ContentDenied). */
const DENIED_TEXT = t(
	'You are no longer signed in, so slides no longer load. Please open the link from your trainer again.',
	'Deine Anmeldung gilt nicht mehr, deshalb laden keine Folien mehr. Bitte den Link vom Trainer erneut öffnen.',
)

/**
 * Werkzeug-Oberfläche über dem Board: Kontext-Leiste an der Auswahl, Text-Toolbar an der Bearbeitung, Emoji-Vorschau
 * am Zeiger sowie Drag & Drop/Einfügen von Dateien (Bilder, PDFs, Videos, Text und Code, Office) und Video-Links
 * (Uploads in `raum`, den Raum des offenen Boards). Zieht jemand eine Datei über das Board, zeigt ein gestrichelter
 * Rahmen „Datei hier ablegen“. Die Ebene selbst lässt Zeiger durch.
 */
export function BoardTools({ raum }: { raum?: string }) {
	const editor = useBoard()
	const [notice, setNotice] = useState<string | null>(null)
	const [ablage, setAblage] = useState(false)

	useEffect(
		() =>
			installMediaInput(editor, defaultMediaDeps(setNotice, raum), document, {
				onDragState: setAblage,
			}),
		[editor, raum],
	)
	const denied = useSyncExternalStore(contentDenied.subscribe, contentDenied.get)
	// Bearbeitungssperre und Fangnetz (gesperrte oder gleichzeitig geänderte Shape)
	useEffect(() => editor.subscribeNotices(setNotice), [editor])

	useEffect(() => {
		if (!notice) return
		const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
		return () => window.clearTimeout(timer)
	}, [notice])

	return (
		<div className="board-tools-layer" data-board-tools="">
			<SelectionToolbar />
			<TextToolbar />
			<EmojiPreview />
			{ablage && (
				<div className="board-ablage" data-testid="ablage-rahmen">
					<span className="board-ablage-pille">
						<svg
							viewBox="0 0 20 20"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							aria-hidden="true"
						>
							<path
								d="M10 13.5 V4.5 M6 8.2 L10 4.2 L14 8.2 M4 16.2 H16"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
						{t('Drop file here', 'Datei hier ablegen')}
					</span>
				</div>
			)}
			{denied ? (
				<div className="board-notice" role="alert">
					{DENIED_TEXT}
				</div>
			) : (
				notice && (
					<div className="board-notice" role="status">
						{notice}
					</div>
				)
			)}
		</div>
	)
}
