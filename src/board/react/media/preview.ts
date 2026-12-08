import { useEffect, useState } from 'react'

/** So viele Bytes holt die Vorschau höchstens (Anfang der Datei). */
export const VORSCHAU_BYTES = 65536
/** So viele Vorschauen hält der Zwischenspeicher; die älteste fliegt zuerst. */
const CACHE_MAX = 50

export interface Vorschau {
	text: string
	/** Die Datei ist länger als das, was geholt wurde */
	abgeschnitten: boolean
}

/**
 * Holt den Anfang einer Textdatei (höchstens 64 KB) und liest ihn als UTF-8-Text. Fragt mit `Range` an und liest den
 * Rumpf in Stücken, bis genug da ist, dann bricht es ab: Das gilt auch, wenn der Server den ganzen Rumpf schickt oder
 * eine Object-URL `Range` ignoriert. Ein am Ende abgeschnittenes Zeichen fällt weg.
 */
export async function ladeVorschau(
	src: string,
	fetchFn: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<Vorschau> {
	const res = await fetchFn(src, {
		headers: { Range: `bytes=0-${VORSCHAU_BYTES - 1}` },
		signal,
	})
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	const chunks: Uint8Array[] = []
	let total = 0
	let ganz = true
	const reader = res.body?.getReader()
	if (reader) {
		for (;;) {
			const { done, value } = await reader.read()
			if (done) break
			chunks.push(value)
			total += value.length
			if (total >= VORSCHAU_BYTES) {
				ganz = false
				await reader.cancel().catch(() => {})
				break
			}
		}
	} else {
		const all = new Uint8Array(await res.arrayBuffer())
		chunks.push(all)
		total = all.length
		ganz = total < VORSCHAU_BYTES
	}
	const bytes = new Uint8Array(Math.min(total, VORSCHAU_BYTES))
	let at = 0
	for (const chunk of chunks) {
		const rest = bytes.length - at
		if (rest <= 0) break
		bytes.set(chunk.length > rest ? chunk.subarray(0, rest) : chunk, at)
		at += Math.min(chunk.length, rest)
	}
	const abgeschnitten = !ganz || total > VORSCHAU_BYTES
	let text = new TextDecoder('utf-8').decode(bytes)
	if (abgeschnitten && text.endsWith('�')) text = text.slice(0, -1)
	return { text, abgeschnitten }
}

const cache = new Map<string, Vorschau>()

function merke(src: string, vorschau: Vorschau) {
	cache.delete(src)
	cache.set(src, vorschau)
	if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
}

/** Nur für Tests: leert den Zwischenspeicher. */
export function leereVorschauCache() {
	cache.clear()
}

export type VorschauZustand =
	| { zustand: 'laedt' }
	| { zustand: 'fehler' }
	| ({ zustand: 'fertig' } & Vorschau)

/**
 * Anfang einer Textdatei für die Vorschau der Karte. Holt nur, wenn `aktiv` und die Quelle gültig ist (`null` ergibt
 * keinen Request); je Quelle wird nur einmal geholt.
 */
export function useTextVorschau(src: string | null, aktiv: boolean): VorschauZustand {
	const [zustand, setZustand] = useState<VorschauZustand>(() => {
		const hit = src ? cache.get(src) : undefined
		return hit ? { zustand: 'fertig', ...hit } : { zustand: 'laedt' }
	})
	useEffect(() => {
		if (!src || !aktiv) return
		const hit = cache.get(src)
		if (hit) {
			setZustand({ zustand: 'fertig', ...hit })
			return
		}
		setZustand({ zustand: 'laedt' })
		const controller = new AbortController()
		ladeVorschau(src, fetch, controller.signal).then(
			(v) => {
				merke(src, v)
				if (!controller.signal.aborted) setZustand({ zustand: 'fertig', ...v })
			},
			() => {
				if (!controller.signal.aborted) setZustand({ zustand: 'fehler' })
			},
		)
		return () => controller.abort()
	}, [src, aktiv])
	return zustand
}

const TRENNER = [';', ',', '\t'] as const

/** Trennzeichen aus der ersten Zeile: das häufigste außerhalb von Anführungszeichen, sonst Komma. */
function trennzeichen(text: string): string {
	const zaehler: Record<string, number> = { ';': 0, ',': 0, '\t': 0 }
	let quoted = false
	for (const c of text) {
		if (c === '"') quoted = !quoted
		else if (!quoted && (c === '\n' || c === '\r')) break
		else if (!quoted && c in zaehler) zaehler[c]++
	}
	let best = ','
	let max = 0
	for (const t of TRENNER) {
		if (zaehler[t] > max) {
			max = zaehler[t]
			best = t
		}
	}
	return best
}

/**
 * Liest CSV-Text in Zeilen und Zellen (Anführungszeichen, `""` als Anführungszeichen, Zeilenumbrüche in Zellen).
 * Liefert höchstens `maxZeilen` Zeilen mit je höchstens `maxSpalten` Zellen. War der Text abgeschnitten, ist die
 * letzte Zeile womöglich unvollständig und fällt weg. Leere Zeilen fallen weg.
 */
export function parseCsv(
	text: string,
	maxZeilen: number,
	maxSpalten: number,
	abgeschnitten = false,
): string[][] {
	const trenner = trennzeichen(text)
	const rows: string[][] = []
	let row: string[] = []
	let cell = ''
	let quoted = false
	const endeZelle = () => {
		row.push(cell)
		cell = ''
	}
	const endeZeile = () => {
		endeZelle()
		rows.push(row)
		row = []
	}
	for (let i = 0; i < text.length; i++) {
		const c = text[i]
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					cell += '"'
					i++
				} else quoted = false
			} else cell += c
		} else if (c === '"') quoted = true
		else if (c === trenner) endeZelle()
		else if (c === '\n') endeZeile()
		else if (c === '\r') {
			if (text[i + 1] === '\n') i++
			endeZeile()
		} else cell += c
	}
	const offen = cell !== '' || row.length > 0
	if (offen) endeZeile()
	if (abgeschnitten && rows.length > 0 && (offen || !/[\r\n]$/.test(text))) rows.pop()
	return rows
		.filter((r) => !(r.length === 1 && r[0] === ''))
		.slice(0, maxZeilen)
		.map((r) => r.slice(0, maxSpalten))
}
