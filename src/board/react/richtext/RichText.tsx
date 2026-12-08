import { memo } from 'react'
import type { RichText as RichTextDoc } from '../../core'
import { richTextToHtml } from './html'

/** Rich Text als statisches HTML (außerhalb der Bearbeitung). */
export const RichText = memo(function RichText({
	value,
	className,
}: {
	value: RichTextDoc
	className?: string
}) {
	return (
		<div
			className={`board-rich-text${className ? ` ${className}` : ''}`}
			dangerouslySetInnerHTML={{ __html: richTextToHtml(value) }}
		/>
	)
})
