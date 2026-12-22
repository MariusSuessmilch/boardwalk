import { useEffect, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'

type PdfJs = typeof import('pdfjs-dist')

/** Höchste Renderbreite einer PDF-Seite (px); darüber bringt mehr Auflösung auf dem Board nichts. */
export const PDF_MAX_RENDER_PX = 1600
/** Renderbreite in diesen Schritten, damit Skalieren nicht bei jedem Zwischenschritt neu rendert. */
const RENDER_STEP_PX = 400
/** Ungenutzte Dokumente bleiben so lange im Speicher (Blättern, kurz aus dem Bild). */
const RELEASE_MS = 30_000

let pdfjs: Promise<PdfJs> | null = null

/** pdf.js erst bei Bedarf laden (eigener Chunk), Parsen in einem echten Worker (eigene Datei, eigener Thread). */
function loadPdfJs(): Promise<PdfJs> {
	pdfjs ??= (async () => {
		const [lib, worker] = await Promise.all([
			import('pdfjs-dist'),
			import('./pdf-worker?worker&url'),
		])
		lib.GlobalWorkerOptions.workerSrc = worker.default
		return lib
	})()
	return pdfjs
}

interface Entry {
	promise: Promise<PDFDocumentProxy>
	/** Ladevorgang; er gibt Dokument und Worker wieder frei */
	task?: PDFDocumentLoadingTask
	refs: number
	timer?: ReturnType<typeof setTimeout>
}

const documents = new Map<string, Entry>()

function acquire(src: string): Promise<PDFDocumentProxy> {
	let entry = documents.get(src)
	if (!entry) {
		const neu: Entry = {
			refs: 0,
			promise: loadPdfJs().then((lib) => (neu.task = lib.getDocument({ url: src })).promise),
		}
		entry = neu
		const { promise } = neu
		documents.set(src, entry)
		promise.catch(() => documents.delete(src))
	}
	entry.refs++
	clearTimeout(entry.timer)
	return entry.promise
}

function release(src: string) {
	const entry = documents.get(src)
	if (!entry) return
	entry.refs--
	if (entry.refs > 0) return
	entry.timer = setTimeout(() => {
		documents.delete(src)
		entry.promise.then(() => entry.task?.destroy()).catch(() => {})
	}, RELEASE_MS)
}

async function renderPage(doc: PDFDocumentProxy, pageNumber: number, widthPx: number) {
	const page = await doc.getPage(pageNumber)
	try {
		const base = page.getViewport({ scale: 1 })
		const viewport = page.getViewport({ scale: widthPx / base.width })
		const canvas = document.createElement('canvas')
		canvas.width = Math.ceil(viewport.width)
		canvas.height = Math.ceil(viewport.height)
		const canvasContext = canvas.getContext('2d')
		if (!canvasContext) throw new Error('Kein Canvas-Kontext')
		await page.render({ canvas, canvasContext, viewport }).promise
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/webp', 0.92),
		)
		// Canvas-Speicher sofort freigeben (nicht auf die Garbage Collection warten).
		canvas.width = 0
		canvas.height = 0
		if (!blob) throw new Error('Seite nicht renderbar')
		return URL.createObjectURL(blob)
	} finally {
		page.cleanup()
	}
}

export interface PdfPageState {
	/** Object-URL des gerenderten Seitenbilds */
	url?: string
	/** Seite, die `url` zeigt (bis die neue fertig ist, bleibt die alte stehen) */
	page?: number
	pages?: number
	error?: boolean
}

/**
 * Rendert nur die gewählte Seite eines PDFs als Bild (Object-URL, beim Wechsel/Entfernen freigegeben). Das
 * Dokument bleibt geteilt im Speicher, solange es eine Ansicht nutzt (plus kurze Nachlaufzeit). Gilt nur für die
 * aktuelle Quelle: Wird `src` ungültig ('') oder ein anderes PDF, steht das alte Seitenbild nicht mehr da.
 */
export function usePdfPage(src: string, page: number, widthUnits: number): PdfPageState {
	const [state, setState] = useState<PdfPageState & { src?: string }>({})
	const widthPx = Math.min(
		PDF_MAX_RENDER_PX,
		Math.max(RENDER_STEP_PX, Math.ceil(widthUnits / RENDER_STEP_PX) * RENDER_STEP_PX),
	)

	useEffect(() => {
		if (!src) return
		let alive = true
		acquire(src)
			.then(async (doc) => {
				const pageNumber = Math.min(Math.max(1, Math.round(page)), doc.numPages)
				const rendered = await renderPage(doc, pageNumber, widthPx)
				if (!alive) {
					URL.revokeObjectURL(rendered)
					return
				}
				setState({ src, url: rendered, page: pageNumber, pages: doc.numPages })
			})
			.catch(() => alive && setState({ src, error: true }))
		return () => {
			alive = false
			release(src)
		}
	}, [src, page, widthPx])

	// Das angezeigte Seitenbild bleibt gültig, bis das nächste steht (oder die Ansicht verschwindet).
	const { url } = state
	useEffect(() => {
		if (!url) return
		return () => URL.revokeObjectURL(url)
	}, [url])

	if (!src || state.src !== src) return {}
	return { url: state.url, page: state.page, pages: state.pages, error: state.error }
}
