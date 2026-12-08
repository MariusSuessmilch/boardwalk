import { getSchema } from '@tiptap/core'
import { DOMSerializer, Node, type Schema } from '@tiptap/pm/model'
import type { RichText } from '../../core'
import { richTextExtensions } from './extensions'

let schema: Schema | null = null
let container: HTMLDivElement | null = null
const cache = new WeakMap<object, string>()

function escapeHtml(text: string): string {
	return text.replace(/[&<>"]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`)
}

function plainText(doc: RichText): string {
	if (typeof doc.text === 'string') return doc.text
	return (doc.content ?? []).map(plainText).join(doc.type === 'doc' ? '\n' : '')
}

/**
 * Statisches HTML zu TipTap-JSON (ProseMirror-Dokument). Schema und Serializer entstehen einmal; das Ergebnis
 * wird je Dokument-Objekt gemerkt (Shapes aus dem Store sind eingefroren und bleiben bis zur Änderung gleich).
 * Ungültige Dokumente fallen auf reinen Text zurück.
 */
export function richTextToHtml(doc: RichText | undefined): string {
	if (!doc || typeof doc !== 'object') return ''
	const cached = cache.get(doc)
	if (cached !== undefined) return cached
	let html: string
	try {
		schema ??= getSchema(richTextExtensions)
		container ??= document.createElement('div')
		const node = Node.fromJSON(schema, doc)
		container.replaceChildren(DOMSerializer.fromSchema(schema).serializeFragment(node.content))
		html = container.innerHTML
		container.replaceChildren()
	} catch {
		html = escapeHtml(plainText(doc)).replace(/\n/g, '<br>')
	}
	cache.set(doc, html)
	return html
}
