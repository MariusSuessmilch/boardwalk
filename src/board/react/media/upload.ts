import { t } from '../../../i18n'
import { ALLE_GRUPPEN, safeAssetSrc } from './embeds'
import { meldungFuerFehler } from './dateien'

export const ASSETS_PATH = '/board/assets'

/** Fehler beim Hochladen; `message` ist die fertige Meldung für die Person, `grund` der Grund des Servers. */
export class UploadError extends Error {
	readonly grund?: string
	constructor(message: string, grund?: string) {
		super(message)
		this.grund = grund
	}
}

/**
 * Adresse des Uploads: `?endung=` nennt die Art (der Dateiname geht nicht an den Server), mit `raum` der Raum des
 * offenen Boards (`?raum=`, Kurs-Board oder Vorlage).
 */
export function uploadAdresse(endung: string, raum?: string): string {
	const raumTeil = raum ? `&raum=${encodeURIComponent(raum)}` : ''
	return `${ASSETS_PATH}?endung=${encodeURIComponent(endung)}${raumTeil}`
}

export interface LadeOptionen {
	/** Endung der Datei (Art), z. B. `csv` */
	endung: string
	/** Name nur für Meldungen */
	name?: string
	raum?: string
	/** Anteil 0 bis 1 des gesendeten Rumpfs */
	onProgress?: (anteil: number) => void
	signal?: AbortSignal
	/** Für Tests: eigene XMLHttpRequest-Fabrik */
	xhr?: () => XMLHttpRequest
}

export interface Hochgeladen {
	url: string
	bytes: number
}

/**
 * Lädt eine Datei in den Raum des offenen Boards hoch (Session-Cookie; ohne `raum` der Raum des Nutzers). Der Rumpf
 * ist die Datei selbst als `application/octet-stream`, die Art steht in `?endung=`. Per XMLHttpRequest, weil `fetch`
 * keinen Upload-Fortschritt kennt. Die Antwort-URL wird geprüft; Fehler werden zu `UploadError` mit deutscher Meldung.
 */
export function ladeHoch(blob: Blob, opts: LadeOptionen): Promise<Hochgeladen> {
	const name = opts.name ?? t('File', 'Datei')
	const fehler = (grund?: string, extra: Parameters<typeof meldungFuerFehler>[2] = {}) =>
		new UploadError(
			meldungFuerFehler(grund, name, { endung: opts.endung, groesse: blob.size, ...extra }),
			grund,
		)
	return new Promise<Hochgeladen>((resolve, reject) => {
		if (opts.signal?.aborted) {
			return reject(
				new UploadError(
					t('The upload was cancelled.', 'Das Hochladen wurde abgebrochen.'),
					'abgebrochen',
				),
			)
		}
		const xhr = opts.xhr?.() ?? new XMLHttpRequest()
		const abbrechen = () => xhr.abort()
		xhr.open('POST', uploadAdresse(opts.endung, opts.raum))
		xhr.setRequestHeader('Content-Type', 'application/octet-stream')
		xhr.upload.onprogress = (e) => {
			if (e.lengthComputable && e.total > 0) opts.onProgress?.(Math.min(1, e.loaded / e.total))
		}
		xhr.onerror = xhr.ontimeout = () => reject(fehler())
		xhr.onabort = () =>
			reject(
				new UploadError(
					t('The upload was cancelled.', 'Das Hochladen wurde abgebrochen.'),
					'abgebrochen',
				),
			)
		xhr.onload = () => {
			opts.signal?.removeEventListener('abort', abbrechen)
			if (xhr.status >= 200 && xhr.status < 300) {
				const data = parse(xhr.responseText)
				const url = safeAssetSrc(data.url, { allowBlob: false, gruppen: ALLE_GRUPPEN })
				if (!url) return reject(fehler('unerwartet'))
				opts.onProgress?.(1)
				return resolve({ url, bytes: typeof data.bytes === 'number' ? data.bytes : blob.size })
			}
			const data = parse(xhr.responseText)
			const retry = Number(xhr.getResponseHeader('Retry-After'))
			reject(
				fehler(typeof data.grund === 'string' ? data.grund : undefined, {
					status: xhr.status,
					...(typeof data.grenzeBytes === 'number' && { grenzeBytes: data.grenzeBytes }),
					...(Number.isFinite(retry) && retry > 0 && { retryAfter: retry }),
				}),
			)
		}
		if (opts.signal) {
			opts.signal.addEventListener('abort', abbrechen, { once: true })
		}
		xhr.send(blob)
	})
}

function parse(text: string): Record<string, unknown> {
	try {
		const data: unknown = JSON.parse(text)
		return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
	} catch {
		return {}
	}
}
