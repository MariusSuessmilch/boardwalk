import type { Size } from '../../core'

/** Längste Seite eines hochgeladenen Bildes (px); größere werden vor dem Upload verkleinert. */
export const IMAGE_MAX_PX = 2000
/** Längste Seite der Vorschau (px), die das Board bei kleiner Darstellung zeigt (`previewSrc`). */
export const IMAGE_PREVIEW_PX = 400
const QUALITY = 0.85

export interface PreparedImage {
	/** Was hochgeladen wird: das Original, wenn es klein genug ist, sonst die verkleinerte Fassung */
	file: Blob
	/** Pixelmaß des Originals (Größe auf dem Board wie bisher) */
	natural: Size
	/** Vorschau (höchstens IMAGE_PREVIEW_PX), nur wenn das Bild größer ist */
	preview: Blob | null
}

/** Pixelmaß mit der längsten Seite `max`, im Seitenverhältnis; `null`, wenn das Bild schon klein genug ist. */
export function shrinkTo(size: Size, max: number): Size | null {
	const long = Math.max(size.w, size.h)
	if (long <= max) return null
	const s = max / long
	return { w: Math.max(1, Math.round(size.w * s)), h: Math.max(1, Math.round(size.h * s)) }
}

/**
 * Bild vor dem Upload: einmal dekodieren, bei mehr als IMAGE_MAX_PX auf diese Größe verkleinern, dazu eine Vorschau
 * mit höchstens IMAGE_PREVIEW_PX. Kodiert als WebP (sonst JPEG für JPEG-Quellen, PNG für den Rest). Animierte GIFs
 * gingen über das Canvas verloren und bleiben unverändert, ebenso alles, was der Browser nicht dekodieren kann.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
	const bitmap = await createImageBitmap(file)
	try {
		const natural = { w: bitmap.width, h: bitmap.height }
		if (file.type === 'image/gif') return { file, natural, preview: null }
		const main = shrinkTo(natural, IMAGE_MAX_PX)
		const small = shrinkTo(natural, IMAGE_PREVIEW_PX)
		return {
			file: main ? await encode(bitmap, main, file.type) : file,
			natural,
			preview: small ? await encode(bitmap, small, file.type) : null,
		}
	} finally {
		bitmap.close()
	}
}

async function encode(bitmap: ImageBitmap, size: Size, sourceType: string): Promise<Blob> {
	const canvas = new OffscreenCanvas(size.w, size.h)
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('Kein Canvas-Kontext')
	ctx.imageSmoothingEnabled = true
	ctx.imageSmoothingQuality = 'high'
	ctx.drawImage(bitmap, 0, 0, size.w, size.h)
	const webp = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY })
	if (webp.type === 'image/webp') return webp
	// Ohne WebP-Kodierer (ältere Safari): JPEG nur für JPEG-Quellen, sonst PNG (Transparenz bleibt).
	const fallback = sourceType === 'image/jpeg' ? 'image/jpeg' : 'image/png'
	return canvas.convertToBlob({ type: fallback, quality: QUALITY })
}
