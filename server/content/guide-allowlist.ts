/**
 * Allowlist für das HTML des Trainer-Leitfadens (aus scripts/board-content/leitfaden.ts hierher verschoben, dort wieder
 * exportiert): Das Sync-Image enthält nur server/, die Prüfung des Leitfadens in der Paketprüfung (check-pack.ts) braucht sie.
 *
 * Geprüft wird der Baum des echten Parsers (parse5, im Kontext eines `div` wie das `innerHTML` der App), nicht der Text mit
 * regulären Ausdrücken: Der Leitfaden kommt per `dangerouslySetInnerHTML` in den Ursprung der App. Die Regeln sind die
 * alten (Elemente und Attribute der Liste unten, doppelte Anführungszeichen, nur die fünf Entitäten, keine Kommentare, keine
 * rohen spitzen Klammern im Text). Dazu die Prüfung der Folie: Die Serialisierung des geprüften Baums ergibt beim erneuten
 * Parsen denselben Baum (`serialization-unstable` sonst, so zeigen sich Mutations-XSS-Fälle).
 */
import { defaultTreeAdapter, html as parse5Html, parseFragment, serialize } from 'parse5'
import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import { prescan, signature } from './fragment-check.js'

export const SICHERE_URL = /^https?:\/\/[^\s"'<>]+$/i

type AttributPruefung = (wert: string) => boolean

/** Erlaubte Tags und je Tag die erlaubten Attribute. Keine Event-Attribute, kein style, keine Skripte. */
export const ERLAUBT: Record<string, Record<string, AttributPruefung>> = {
	h2: {},
	h3: {},
	h4: {},
	h5: {},
	h6: {},
	p: {},
	ul: {},
	ol: { start: (v) => /^\d{1,9}$/.test(v) },
	li: {},
	strong: {},
	em: {},
	code: {},
	a: {
		href: (v) => SICHERE_URL.test(v),
		target: (v) => v === '_blank',
		rel: (v) => v === 'noopener noreferrer',
	},
	span: { class: (v) => v === 'lf-marke' || v === 'lf-leise' },
}

const ENTITAETEN: Record<string, string> = {
	'&amp;': '&',
	'&lt;': '<',
	'&gt;': '>',
	'&quot;': '"',
	'&#39;': "'",
}

/** Mehr Verstöße meldet die Prüfung nicht (dann reicht es). */
const MAX_VERSTOESSE = 100
const KLAMMER = 'rohe spitze Klammer außerhalb eines Tags'
const ATTRIBUT_ROH = /^([^\s=]+)="([^"]*)"$/s

interface Ort {
	startOffset: number
	endOffset: number
}

function ortVon(
	node: Tree.Node,
): { startTag?: Ort & { attrs?: Record<string, Ort> } } & Partial<Ort> {
	return (node as { sourceCodeLocation?: Ort }).sourceCodeLocation ?? {}
}

function parseGuide(html: string): { tree: Tree.DocumentFragment; fehler: string[] } {
	const fehler: string[] = []
	const kontext = defaultTreeAdapter.createElement('div', parse5Html.NS.HTML, [])
	const tree = parseFragment(kontext, html, {
		sourceCodeLocationInfo: true,
		scriptingEnabled: true,
		onParseError: (e) => {
			if (e.code === 'duplicate-attribute') fehler.push('doppeltes Attribut')
			else if (e.code === 'end-tag-with-attributes') fehler.push('Attribute am schließenden Tag')
			else if (e.code === 'end-tag-with-trailing-solidus') fehler.push('</…/>')
		},
	})
	return { tree, fehler }
}

function pruefeElement(html: string, element: Tree.Element, verstoesse: string[]) {
	const tag = element.tagName
	const erlaubt = element.namespaceURI === parse5Html.NS.HTML ? ERLAUBT[tag] : undefined
	if (!erlaubt) {
		verstoesse.push(`Tag <${tag}>`)
		return
	}
	const ort = ortVon(element).startTag
	if (ort && /\/\s*>$/.test(html.slice(ort.startOffset, ort.endOffset)))
		verstoesse.push(`<${tag}/>`)
	for (const attr of element.attrs) {
		const name = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name
		const stelle = ort?.attrs?.[name] ?? ort?.attrs?.[attr.name]
		const roh = stelle ? html.slice(stelle.startOffset, stelle.endOffset) : ''
		const teile = ATTRIBUT_ROH.exec(roh)
		if (!teile) {
			verstoesse.push(`<${tag} ${name}=…> nicht in doppelten Anführungszeichen`)
			continue
		}
		const wert = teile[2].replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITAETEN[e])
		const pruefe = erlaubt[name.toLowerCase()]
		if (!pruefe || /&#?\w+;/.test(wert) || !pruefe(wert)) {
			verstoesse.push(`<${tag} ${name}="${teile[2]}">`)
		}
	}
}

/** Kinder eines Knotens, bei `template` auch dessen Inhalt (der in einem eigenen Fragment steht). */
function kinder(node: Tree.ParentNode): Tree.Node[] {
	return defaultTreeAdapter.isElementNode(node) && node.tagName === 'template'
		? [
				...node.childNodes,
				...defaultTreeAdapter.getTemplateContent(node as Tree.Template).childNodes,
			]
		: node.childNodes
}

/**
 * Verstöße gegen die Allowlist: fremde Tags, fremde oder unsichere Attribute (href nur http(s), ohne versteckte
 * Zeichen-Entitäten), rohe spitze Klammern außerhalb von Tags, Kommentare, eine unbeständige Serialisierung. Leer = sauber.
 */
export function allowlistVerstoesse(html: string): string[] {
	// Vor dem Parser: zu viele Tags und Attribute-Fluten (parse5 braucht dafür quadratische Zeit).
	const frueh = prescan(html, { file: 'leitfaden' })
	if (frueh.length > 0) return frueh.map((f) => f.detail)

	const verstoesse: string[] = []
	const { tree, fehler } = parseGuide(html)
	verstoesse.push(...fehler)
	// Ohne Rekursion: Die Tiefe kommt vom Autor.
	const stapel: Tree.Node[] = [...tree.childNodes].reverse()
	while (stapel.length > 0 && verstoesse.length < MAX_VERSTOESSE) {
		const node = stapel.pop()!
		if (defaultTreeAdapter.isCommentNode(node)) {
			verstoesse.push(KLAMMER)
		} else if (defaultTreeAdapter.isTextNode(node)) {
			const ort = ortVon(node)
			const roh =
				ort.startOffset === undefined ? node.value : html.slice(ort.startOffset, ort.endOffset)
			if (/[<>]/.test(roh)) verstoesse.push(KLAMMER)
		} else if (defaultTreeAdapter.isElementNode(node)) {
			pruefeElement(html, node, verstoesse)
			const unten = kinder(node)
			for (let i = unten.length - 1; i >= 0; i--) stapel.push(unten[i])
		}
	}
	if (verstoesse.length === 0 && signature(parseGuide(serialize(tree)).tree) !== signature(tree)) {
		verstoesse.push(
			'serialization-unstable: der Baum ändert sich, wenn seine Serialisierung erneut geparst wird',
		)
	}
	return verstoesse
}
