import type { Size } from '../../core'

/** So lange (ms) darf das Lesen der Metadaten dauern, dann gilt das Maß als unbekannt. */
const META_TIMEOUT_MS = 3000

export interface PreparedVideo {
	/** Bildmaß des Videos oder `null`, wenn der Browser es nicht lesen kann (Codec) oder zu lange braucht */
	natural: Size | null
}

/**
 * Metadaten eines Videos vor dem Upload: nur das Bildmaß für das Seitenverhältnis der Shape. Liest über eine
 * Object-URL und gibt sie wieder frei; kommt keine Antwort in 3 s oder geht es schief, ist das Maß unbekannt.
 */
export function prepareVideo(file: Blob): Promise<PreparedVideo> {
	return new Promise((resolve) => {
		const el = document.createElement('video')
		const url = URL.createObjectURL(file)
		let timer = 0
		const fertig = (natural: Size | null) => {
			window.clearTimeout(timer)
			el.removeAttribute('src')
			el.load()
			URL.revokeObjectURL(url)
			resolve({ natural })
		}
		timer = window.setTimeout(() => fertig(null), META_TIMEOUT_MS)
		el.preload = 'metadata'
		el.muted = true
		el.onloadedmetadata = () =>
			fertig(
				el.videoWidth > 0 && el.videoHeight > 0 ? { w: el.videoWidth, h: el.videoHeight } : null,
			)
		el.onerror = () => fertig(null)
		el.src = url
	})
}
