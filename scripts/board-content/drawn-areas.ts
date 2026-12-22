/**
 * Areas that the import draws itself: an empty element with `data-quiz` or `data-video` gets its picture here, so nobody
 * has to write or paste it. The same change goes into the fragment and into the original that the fidelity check opens.
 */
export interface DrawnArea {
	selector: string
	/** Position among the matches of `selector`, in document order. */
	index: number
	/** Added after the element's own inline style, so position set there stays and size set here wins. */
	style: string
	html: string
}

/** Runs in Node (jsdom) and, as text, in the browser page of the original: no references to anything outside. */
export function applyDrawnAreas(doc: Document, areas: DrawnArea[]): void {
	for (const { selector, index, style, html } of areas) {
		const element = doc.querySelectorAll(selector)[index]
		if (!element) continue
		const own = (element.getAttribute('style') ?? '').trim().replace(/;$/, '')
		element.setAttribute('style', own ? `${own}; ${style}` : style)
		element.innerHTML = html
	}
}
