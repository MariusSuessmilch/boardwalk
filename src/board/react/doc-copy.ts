import { t } from '../../i18n'
import { useSyncExternalStore } from 'react'
import type { ContentDoc } from '../content/types'
import { copyText } from './copy-text'
import { withoutTitleLine } from './layout'

/** Wie lange der Erfolg (grüner Knopf, Meldung) stehen bleibt. */
export const COPY_NOTICE_MS = 2500

export interface CopyNotice {
	url: string
	titel: string
	status: 'ok' | 'fehler'
}

/** Kleiner lokaler Speicher für die letzte Kopier-Rückmeldung: Karte, Panel und Meldung am Bildschirmrand lesen ihn. */
let notice: CopyNotice | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function show(next: CopyNotice | null) {
	notice = next
	clearTimeout(timer)
	if (next) timer = setTimeout(() => show(null), COPY_NOTICE_MS)
	listeners.forEach((l) => l())
}

export function useCopyNotice(): CopyNotice | null {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => listeners.delete(l)
		},
		() => notice,
		() => null,
	)
}

/** Nur für Tests: Rückmeldung und Textspeicher leeren. */
export function resetDocCopy() {
	show(null)
	cache.clear()
	cached.clear()
}

/** Text je Kopiertext-Datei, einmal geladen; genau der Text, den das Panel anzeigt und kopiert. */
const cache = new Map<string, Promise<string>>()
const cached = new Map<string, string>()

export function loadDocText(doc: ContentDoc): Promise<string> {
	let p = cache.get(doc.url)
	if (!p) {
		p = fetch(doc.url)
			.then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
			.then((text) => {
				const out = doc.format === 'markdown' ? withoutTitleLine(text, doc.titel) : text
				cached.set(doc.url, out)
				return out
			})
		p.catch(() => cache.delete(doc.url))
		cache.set(doc.url, p)
	}
	return p
}

/** Vorab laden (Überfahren, Fokus, Berühren), damit der Klick synchron kopieren kann (http: nur so geht execCommand). */
export function prefetchDocText(doc: ContentDoc) {
	loadDocText(doc).catch(() => {})
}

/**
 * Kopiert den Text des Kopiertexts und meldet das Ergebnis. Direkt im Klick aufrufen. Liegt der Text vor, geht es
 * synchron (läuft auch über http und in Safari). Sonst schreibt `ClipboardItem` mit einem Promise noch innerhalb der
 * Nutzergeste (Chrome und Safari); ohne das lädt es und versucht es danach.
 */
export async function copyDoc(doc: ContentDoc, known?: string): Promise<void> {
	try {
		const text = known ?? cached.get(doc.url)
		if (text !== undefined) {
			await copyText(text)
		} else if (
			window.isSecureContext &&
			navigator.clipboard?.write &&
			typeof ClipboardItem !== 'undefined'
		) {
			const blob = loadDocText(doc).then((t) => new Blob([t], { type: 'text/plain' }))
			await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
		} else {
			await copyText(await loadDocText(doc))
		}
		show({ url: doc.url, titel: doc.titel, status: 'ok' })
	} catch {
		show({ url: doc.url, titel: doc.titel, status: 'fehler' })
	}
}

export function copyMessage(n: CopyNotice): string {
	return n.status === 'ok'
		? t(
				`${n.titel} copied. Paste it with Ctrl+V, on a Mac with Cmd+V.`,
				`${n.titel} kopiert. Jetzt mit Strg+V einfügen, auf dem Mac Cmd+V.`,
			)
		: t(
				`Could not copy ${n.titel}. Open the card and select the text yourself.`,
				`${n.titel} konnte nicht kopiert werden. Öffne die Karte und markiere den Text von Hand.`,
			)
}
