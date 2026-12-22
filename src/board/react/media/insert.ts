import { t } from '../../../i18n'
import { bereinigeDateiname, ENDUNG_FUER_MIME, GRUPPEN } from '../../../../server/board/datei-arten'
import { FONT_SIZES, LINE_HEIGHT, PAGE_UNIT } from '../../core'
import type { Box, Size, Vec } from '../../core'
import type { BoardEditor } from '../editor/BoardEditor'
import {
	CSV_ZEILEN,
	fileBaseHeight,
	FILE_BASE_W,
	FILE_START_W,
	vorschauHoehe,
	zaehleZeilen,
} from '../shapes/file'
import { EMBED_BAR_HEIGHT, EMBED_PADDING, PDF_BAR_HEIGHT, VIDEO_BAR_HEIGHT } from '../shapes/media'
import { newTextProps } from '../shapes/text'
import { meldungFuerFehler, pruefeDatei } from './dateien'
import type { EmbedInfo } from './embeds'
import { prepareImage, type PreparedImage } from './image-prep'
import { parseCsv, VORSCHAU_BYTES } from './preview'
import { ladeHoch, UploadError, type Hochgeladen } from './upload'
import { UPLOAD_FEHLER_MS, uploadsFor, type Uploads } from './uploads'
import { prepareVideo, type PreparedVideo } from './video-prep'

/** Neue Medien nehmen höchstens diesen Anteil des sichtbaren Ausschnitts ein … */
const MAX_VIEW_SHARE = 0.5
/** … und werden nie breiter als eine Folie. */
const MAX_WIDTH = 1200 * PAGE_UNIT
/** Ein Video wird höchstens so breit (Seiten-Einheiten), sonst wie die anderen Medien begrenzt. */
const VIDEO_MAX_WIDTH = 1600
/** Seitenverhältnis (Breite / Höhe) eines Videos: begrenzt auf 9:16 bis 21:9, ohne Metadaten 16:9. */
const VIDEO_ASPECT_MIN = 9 / 16
const VIDEO_ASPECT_MAX = 21 / 9
const VIDEO_ASPECT_STANDARD = 16 / 9
/** Grundgröße eines PDF-Viewers (wie im alten Board 800 × 600, in Seiten-Einheiten). */
const PDF_SIZE: Size = { w: 800 * PAGE_UNIT, h: 600 * PAGE_UNIT }
/** Mehrere Dateien auf einmal: Versatz je Datei (Bildschirm-px). */
const STACK_OFFSET_PX = 24

export interface UploadOptionen {
	/** Endung der hochgeladenen Datei (Art), z. B. `csv` oder `webp` */
	endung: string
	/** Name nur für Meldungen */
	name?: string
	/** Anteil 0 bis 1 des gesendeten Rumpfs */
	onProgress?: (anteil: number) => void
	signal?: AbortSignal
}

export interface MediaDeps {
	upload: (blob: Blob, opts: UploadOptionen) => Promise<Hochgeladen>
	/** Bild vor dem Upload: Originalmaß, ggf. verkleinerte Fassung und Vorschau (image-prep.ts) */
	prepareImage: (file: File) => Promise<PreparedImage>
	/** Video: Bildmaß für das Seitenverhältnis der Shape (video-prep.ts), `null` wenn unbekannt */
	prepareVideo: (file: File) => Promise<PreparedVideo>
	/** Anfang einer Textdatei (höchstens 64 KB) als Text, für die Höhe der Karte; Fehler: Karte bleibt voll hoch */
	lesAnfang: (file: Blob) => Promise<string>
	/** Hinweis an die Person, z. B. bei abgelehnten Dateien */
	notify: (message: string) => void
}

export function defaultMediaDeps(
	notify: (message: string) => void = () => {},
	raum?: string,
): MediaDeps {
	return {
		upload: (blob, opts) => ladeHoch(blob, { ...opts, raum }),
		prepareImage,
		prepareVideo,
		lesAnfang,
		notify,
	}
}

/** Größe auf dem Board: Pixel × PAGE_UNIT (wie im alten Board relativ zur Folie), begrenzt auf den Ausschnitt. */
export function fitToView(natural: Size, view: Box): Size {
	const w0 = Math.max(1, natural.w * PAGE_UNIT)
	const h0 = Math.max(1, natural.h * PAGE_UNIT)
	const s = Math.min(
		1,
		(view.w * MAX_VIEW_SHARE) / w0,
		(view.h * MAX_VIEW_SHARE) / h0,
		MAX_WIDTH / w0,
	)
	return { w: w0 * s, h: h0 * s }
}

/** Liest den Anfang einer lokalen Datei (höchstens 64 KB) als UTF-8. */
export async function lesAnfang(file: Blob): Promise<string> {
	return new TextDecoder('utf-8').decode(await file.slice(0, VORSCHAU_BYTES).arrayBuffer())
}

/** Breite der Datei-Karte und des Platzhalters: nie mehr als der halbe Ausschnitt. */
function kartenBreite(view: Box): number {
	return Math.min(FILE_START_W, view.w * MAX_VIEW_SHARE)
}

/** Lokal (Dev ohne Anmeldung, keine Presence): Object-URL statt Upload, wird nicht geteilt. */
async function assetUrl(
	editor: BoardEditor,
	blob: Blob,
	deps: MediaDeps,
	opts: UploadOptionen,
): Promise<Hochgeladen> {
	if (!editor.presence) return { url: URL.createObjectURL(blob), bytes: blob.size }
	return deps.upload(blob, opts)
}

/** Endung des Blobs, der hochgeladen wird: bei verkleinerten Bildern nach MIME-Typ, sonst die der Datei. */
const endungVon = (blob: Blob, fallback: string) => ENDUNG_FUER_MIME[blob.type] ?? fallback

function errorText(err: unknown, name: string): string {
	return err instanceof UploadError
		? err.message
		: t(
				`Could not add ${name ? `“${name}”` : 'the file'}.`,
				`„${name || 'Die Datei'}“ konnte nicht eingefügt werden.`,
			)
}

interface Auftrag {
	file: File
	endung: string
	gruppe: 'bild' | 'pdf' | 'video' | 'text' | 'office'
	/** Mitte des Platzhalters und der entstehenden Shape */
	at: Vec
	/** bereinigter Name, leer möglich */
	name: string
	uploadId: string
}

/** Wirft sie nicht, ergibt die ID der neuen Shape; Fehler landen im Platzhalter. */
async function legeAn(
	editor: BoardEditor,
	job: Auftrag,
	deps: MediaDeps,
	uploads: Uploads,
): Promise<string | null> {
	const { file, endung, gruppe, at, name, uploadId } = job
	const onProgress = (anteil: number) => uploads.fortschritt(uploadId, anteil)
	const anzeige = name || t('File', 'Datei')
	try {
		const view = editor.getViewportPageBounds()
		let id: string | null
		if (gruppe === 'bild') {
			// Verkleinert hochladen (lange Seite ≤ 2000 px) plus Vorschau; die Größe auf dem Board folgt dem Original.
			const prepared = await deps.prepareImage(file)
			// Erst die vorbereitete Datei misst sich an der Grenze (pruefeDatei lässt Fotos bis zum Dekodierlimit durch)
			if (prepared.file.size > GRUPPEN.bild.grenzeBytes) {
				throw new UploadError(
					meldungFuerFehler('zu-gross', anzeige, { endung, groesse: prepared.file.size }),
					'zu-gross',
				)
			}
			const main = await assetUrl(editor, prepared.file, deps, {
				endung: endungVon(prepared.file, endung),
				name: anzeige,
				onProgress,
			})
			// Ohne Vorschau (z. B. Upload-Grenze erreicht) funktioniert das Bild trotzdem.
			const preview = prepared.preview
				? await assetUrl(editor, prepared.preview, deps, {
						endung: endungVon(prepared.preview, endung),
						name: anzeige,
					}).catch(() => undefined)
				: undefined
			const { w, h } = fitToView(prepared.natural, view)
			id = editor.createShape({
				type: 'image',
				x: at.x - w / 2,
				y: at.y - h / 2,
				props: {
					w,
					h,
					src: main.url,
					...(preview && { previewSrc: preview.url }),
					...(name && { name }),
					bytes: main.bytes,
				},
			})
		} else if (gruppe === 'pdf') {
			const { url, bytes } = await assetUrl(editor, file, deps, {
				endung,
				name: anzeige,
				onProgress,
			})
			const s = Math.min(
				1,
				(view.w * MAX_VIEW_SHARE) / PDF_SIZE.w,
				(view.h * MAX_VIEW_SHARE) / PDF_SIZE.h,
			)
			const w = PDF_SIZE.w * s
			const h = PDF_SIZE.h * s + PDF_BAR_HEIGHT
			id = editor.createShape({
				type: 'pdf-viewer',
				x: at.x - w / 2,
				y: at.y - h / 2,
				props: { w, h, src: url, page: 1, ...(name && { name }), bytes },
			})
		} else if (gruppe === 'video') {
			const meta = deps.prepareVideo(file).catch(() => ({ natural: null }))
			const { url, bytes } = await assetUrl(editor, file, deps, {
				endung,
				name: anzeige,
				onProgress,
			})
			const natural = (await meta).natural
			const aspect = natural
				? Math.min(VIDEO_ASPECT_MAX, Math.max(VIDEO_ASPECT_MIN, natural.w / natural.h))
				: VIDEO_ASPECT_STANDARD
			const w = Math.max(
				1,
				Math.min(
					VIDEO_MAX_WIDTH,
					view.w * MAX_VIEW_SHARE,
					(view.h * MAX_VIEW_SHARE - VIDEO_BAR_HEIGHT) * aspect,
				),
			)
			const h = w / aspect + VIDEO_BAR_HEIGHT
			id = editor.createShape({
				type: 'video',
				x: at.x - w / 2,
				y: at.y - h / 2,
				props: { w, h, src: url, name, bytes },
			})
		} else {
			const { url, bytes } = await assetUrl(editor, file, deps, {
				endung,
				name: anzeige,
				onProgress,
			})
			const w = kartenBreite(view)
			let vorschauH: number | undefined
			if (gruppe === 'text') {
				// Höhe nach dem Inhalt: Anfang der lokalen Datei lesen, Zeilen zählen (Fehler: volle Höhe)
				const text = await deps.lesAnfang(file).catch(() => null)
				if (text !== null) {
					const csv = endung === 'csv'
					const abgeschnitten = file.size > VORSCHAU_BYTES
					const zeilen = csv
						? parseCsv(text, CSV_ZEILEN + 1, 1, abgeschnitten).length
						: zaehleZeilen(text)
					vorschauH = vorschauHoehe(zeilen, csv, abgeschnitten)
				}
			}
			const h = (w / FILE_BASE_W) * fileBaseHeight(gruppe === 'text', vorschauH)
			id = editor.createShape({
				type: 'file',
				x: at.x - w / 2,
				y: at.y - h / 2,
				props: { w, h, src: url, name, bytes },
			})
		}
		uploads.entferne(uploadId)
		return id
	} catch (err) {
		uploads.fehler(uploadId, errorText(err, name))
		setTimeout(() => uploads.entferne(uploadId), UPLOAD_FEHLER_MS)
		return null
	}
}

/** Eingefügter Text als Text-Shape: umbrochen auf höchstens die halbe Bildbreite, je Zeile ein Absatz. */
export function insertText(editor: BoardEditor, text: string, center: Vec): string | null {
	const { color, size } = editor.styles
	const zeilen = text.replace(/\r\n?/g, '\n').trimEnd().split('\n')
	const laengste = Math.max(...zeilen.map((zeile) => zeile.length))
	const w = Math.min(
		editor.getViewportPageBounds().w * MAX_VIEW_SHARE,
		Math.max(4, laengste) * FONT_SIZES[size] * 0.62,
	)
	return editor.createShape({
		type: 'text',
		x: center.x - w / 2,
		y: center.y - (FONT_SIZES[size] * LINE_HEIGHT) / 2,
		props: {
			...newTextProps(color, size),
			w,
			autoSize: false,
			richText: {
				type: 'doc',
				content: zeilen.map((zeile) => ({
					type: 'paragraph',
					...(zeile ? { content: [{ type: 'text', text: zeile }] } : {}),
				})),
			},
		},
	})
}

/** Player (YouTube, Drive) im Seitenverhältnis des Inhalts plus Griffleiste und Rahmen. */
export function insertEmbed(editor: BoardEditor, embed: EmbedInfo, center: Vec): string | null {
	const view = editor.getViewportPageBounds()
	const inner = Math.min(view.w * MAX_VIEW_SHARE, MAX_WIDTH)
	const w = inner + 2 * EMBED_PADDING
	const h = inner / embed.aspect + EMBED_BAR_HEIGHT + EMBED_PADDING
	return editor.createShape({
		type: 'embed',
		x: center.x - w / 2,
		y: center.y - h / 2,
		props: { w, h, url: embed.url },
	})
}

/**
 * Dateien an einer Stelle einfügen: Bilder, PDFs, Videos, Text und Code sowie Office, jede Art für alle mit
 * Schreibrecht. Erst werden alle geprüft (Art, Größe): Abgelehntes ergibt eine Meldung je Vorgang, nicht eine je
 * Datei. Für jede angenommene Datei steht sofort ein Platzhalter mit Fortschritt da, dann geht es der Reihe nach
 * hoch; die Shape entsteht in der Mitte des Platzhalters, danach fällt er weg. Ein Fehler beim Hochladen bleibt als
 * Meldung im Platzhalter stehen.
 */
export async function insertFiles(
	editor: BoardEditor,
	files: readonly File[],
	center: Vec,
	deps: MediaDeps,
): Promise<string[]> {
	if (editor.state.readOnly) return []
	const angenommen: { file: File; endung: string; gruppe: Auftrag['gruppe'] }[] = []
	const abgelehnt: string[] = []
	for (const file of files) {
		const r = pruefeDatei(file)
		if ('meldung' in r) abgelehnt.push(r.meldung)
		else angenommen.push({ file, endung: r.endung, gruppe: r.art.gruppe })
	}
	if (abgelehnt.length > 0) {
		const mehr = abgelehnt.length - 1
		deps.notify(mehr > 0 ? `${abgelehnt[0]} (dazu ${mehr} weitere)` : abgelehnt[0])
	}

	const uploads = uploadsFor(editor)
	const step = STACK_OFFSET_PX / editor.zoom
	const breite = kartenBreite(editor.getViewportPageBounds())
	const jobs: Auftrag[] = angenommen.map((a, i) => {
		const at = { x: center.x + i * step, y: center.y + i * step }
		const name = bereinigeDateiname(a.file.name)
		return {
			...a,
			at,
			name,
			uploadId: uploads.start({ name: name || t('File', 'Datei'), at, w: breite }),
		}
	})

	const ids: string[] = []
	for (const job of jobs) {
		const id = await legeAn(editor, job, deps, uploads)
		if (id) ids.push(id)
	}
	if (ids.length > 1) editor.select(ids)
	return ids
}
