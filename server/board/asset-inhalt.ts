/**
 * server/board/asset-inhalt.ts — Passt der Inhalt zur Endung? Prüfung für Uploads (assets.ts).
 *
 * Binärformate werden an den ersten Bytes erkannt (kopfPasst), Textformate müssen gültiges UTF-8 ohne NUL-Byte sein
 * (textPruefer, über beliebige Stückgrenzen). So geht kein HTML oder SVG als Bild durch und keine ausführbare Datei
 * als Office-Dokument.
 */

import type { DateiArt } from './datei-arten.js'

/** So viele Anfangsbytes braucht kopfPasst. */
export const KOPF_BYTES = 16

const MP4_BOXEN = new Set(['ftyp'])
const MOV_BOXEN = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free'])

/** Typ aus den ersten Bytes (Magic Bytes) für Bilder und PDF oder `null`. */
export function sniffAssetType(
	buf: Buffer,
): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'application/pdf' | null {
	const ascii = (start: number, end: number) => buf.toString('latin1', start, end)
	if (
		buf.length >= 8 &&
		buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
	) {
		return 'image/png'
	}
	if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
	if (buf.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif'
	if (buf.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
	if (buf.length >= 5 && ascii(0, 5) === '%PDF-') return 'application/pdf'
	return null
}

/** Passen die ersten Bytes zur Art? Für Text immer false (dafür textPruefer). */
export function kopfPasst(art: DateiArt, kopf: Buffer): boolean {
	switch (art.gruppe) {
		case 'bild':
		case 'pdf':
			return sniffAssetType(kopf) === art.contentType
		case 'video':
			if (art.speicherEndung === 'webm') {
				return (
					kopf.length >= 4 &&
					kopf[0] === 0x1a &&
					kopf[1] === 0x45 &&
					kopf[2] === 0xdf &&
					kopf[3] === 0xa3
				)
			}
			if (kopf.length < 8) return false
			// MOV beginnt oft ohne ftyp, etwa mit moov, mdat, wide oder free; mp4 bleibt bei ftyp
			return (art.speicherEndung === 'mov' ? MOV_BOXEN : MP4_BOXEN).has(
				kopf.toString('latin1', 4, 8),
			)
		case 'office':
			return (
				kopf.length >= 4 &&
				kopf[0] === 0x50 &&
				kopf[1] === 0x4b &&
				kopf[2] === 0x03 &&
				kopf[3] === 0x04
			)
		default:
			return false
	}
}

export interface TextPruefer {
	/** Nächstes Stück; false, sobald ein NUL-Byte oder ungültiges UTF-8 vorkam */
	update(chunk: Uint8Array): boolean
	/** Nach dem letzten Stück; false bei abgeschnittener Zeichenfolge oder früherem Fehler */
	ende(): boolean
}

/** Prüft Text auf UTF-8 ohne NUL, Stück für Stück (BOM erlaubt). */
export function textPruefer(): TextPruefer {
	const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
	let ok = true
	return {
		update(chunk) {
			if (!ok) return false
			if (chunk.includes(0)) return (ok = false)
			try {
				decoder.decode(chunk, { stream: true })
			} catch {
				ok = false
			}
			return ok
		},
		ende() {
			if (!ok) return false
			try {
				decoder.decode()
			} catch {
				ok = false
			}
			return ok
		},
	}
}
