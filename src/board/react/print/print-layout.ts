import type { ContentFrame } from '../../content/types'

/**
 * Druckansicht des Backups (/neu/druck/<roomId>/<gruppe>): je Frame eine Druckseite im Seitenverhältnis des Frames.
 * Seitenbreite = logische Folienbreite (folie-mass, meist 1200 CSS-px), damit Schrift und Abstände wie auf der Folie
 * wirken; der Frame (Board-Einheiten) wird mit `scale` darauf gebracht.
 */

export const PRINT_PATH_PREFIX = '/neu/druck/'

const SEGMENT = /^[A-Za-z0-9_-]+$/

export interface PrintTarget {
	roomId: string
	gruppe: string
}

/** `/neu/druck/<roomId>/<gruppe>` → Ziel, sonst `null` (Raum wie courseId: Buchstaben, Ziffern, _ und -). */
export function parsePrintPath(pathname: string): PrintTarget | null {
	if (!pathname.startsWith(PRINT_PATH_PREFIX)) return null
	const parts = pathname.slice(PRINT_PATH_PREFIX.length).replace(/\/$/, '').split('/')
	if (parts.length !== 2 || !parts.every((p) => SEGMENT.test(p))) return null
	return { roomId: parts[0], gruppe: parts[1] }
}

/** Address of the print view; with `drucken=1` the page opens the browser's print dialog as soon as it is ready. */
export function printAddress(
	roomId: string,
	gruppe: string,
	modul: string,
	stand?: string | null,
): string {
	const query = new URLSearchParams({ modul, ...(stand ? { stand } : {}), drucken: '1' })
	return `${PRINT_PATH_PREFIX}${roomId}/${gruppe}?${query}`
}

export interface PrintPageLayout {
	frame: ContentFrame
	/** Seitengröße in CSS-px */
	width: number
	height: number
	/** Board-Einheiten → CSS-px */
	scale: number
	/** Name der @page-Regel (gleiche Größe = gleicher Name) */
	pageName: string
}

export function printPages(frames: readonly ContentFrame[]): PrintPageLayout[] {
	return frames.map((frame) => {
		const width = Math.round(frame.slide.width > 0 ? frame.slide.width : frame.w)
		const height = Math.max(1, Math.round((width * frame.h) / frame.w))
		return { frame, width, height, scale: width / frame.w, pageName: `druck-${width}x${height}` }
	})
}

/** @page-Regeln: Standard ohne Rand, dazu je Seitengröße eine benannte Seite. */
export function pageRules(
	pages: readonly Pick<PrintPageLayout, 'pageName' | 'width' | 'height'>[],
): string {
	const sizes = new Map(pages.map((p) => [p.pageName, p]))
	const rules = ['@page { margin: 0; }']
	for (const [name, p] of sizes)
		rules.push(`@page ${name} { size: ${p.width}px ${p.height}px; margin: 0; }`)
	return rules.join('\n')
}
