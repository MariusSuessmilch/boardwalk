import { t } from '../../i18n'
import { useEffect, useMemo, useState } from 'react'
import type { ContentDoc } from '../content/types'
import './content.css'
import { copyDoc, useCopyNotice } from './doc-copy'
import { CopyGlyph } from './FrameView'
import { markdownHtml, withoutTitleLine } from './layout'

type Load = { state: 'laden' } | { state: 'ok'; text: string } | { state: 'fehler' }

/**
 * Panel mit dem Text eines Kopiertexts und „Kopieren“-Button. Per `key={doc.url}` neu mounten. Markdown (Miro-Docs)
 * wird gesetzt; wiederholt die erste Zeile nur den Titel, fehlt sie in Anzeige und Kopie.
 */
export function DocPanel({ doc, onClose }: { doc: ContentDoc; onClose: () => void }) {
	const [load, setLoad] = useState<Load>({ state: 'laden' })
	const notice = useCopyNotice()
	const status = notice?.url === doc.url ? notice.status : null
	const markdown = doc.format === 'markdown'
	const text =
		load.state !== 'ok' ? null : markdown ? withoutTitleLine(load.text, doc.titel) : load.text
	const html = useMemo(
		() => (markdown && text !== null ? markdownHtml(text) : null),
		[markdown, text],
	)

	useEffect(() => {
		let alive = true
		fetch(doc.url)
			.then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
			.then(
				(text) => alive && setLoad({ state: 'ok', text }),
				() => alive && setLoad({ state: 'fehler' }),
			)
		return () => {
			alive = false
		}
	}, [doc.url])

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onClose])

	return (
		<aside className="board-panel" role="dialog" aria-label={doc.titel}>
			<header>
				<h2>{doc.titel}</h2>
				<button
					type="button"
					className="board-panel-close"
					onClick={onClose}
					aria-label={t('Close', 'Schließen')}
				>
					×
				</button>
			</header>
			{html !== null ? (
				<div className="board-panel-md" dangerouslySetInnerHTML={{ __html: html }} />
			) : (
				<pre>
					{text ??
						(load.state === 'laden'
							? t('Loading …', 'Lade …')
							: t('Could not load the text.', 'Text nicht ladbar.'))}
				</pre>
			)}
			<footer>
				<button
					type="button"
					className="board-panel-copy"
					data-status={status ?? undefined}
					onClick={() => text !== null && void copyDoc(doc, text)}
					disabled={text === null}
				>
					<CopyGlyph done={status === 'ok'} />
					{status === 'ok'
						? t('Copied', 'Kopiert')
						: status === 'fehler'
							? t('Not copied', 'Nicht kopiert')
							: t('Copy', 'Kopieren')}
				</button>
			</footer>
		</aside>
	)
}
