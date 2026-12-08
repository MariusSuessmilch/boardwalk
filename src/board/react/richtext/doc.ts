import type { RichText } from '../../core'

// Die Geometrie (Mindestgröße leerer Texte) braucht dieselbe Prüfung, deshalb liegt sie im Kern.
export { isRichTextEmpty } from '../../core'

/** Leeres Dokument mit einem Absatz (Startinhalt neuer Texte, Notes, Formen). */
export function emptyDoc(): RichText {
	return { type: 'doc', content: [{ type: 'paragraph' }] }
}

/** Dokument mit einem Absatz aus reinem Text. */
export function textDoc(text: string): RichText {
	return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}
