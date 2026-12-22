/**
 * Links in content that the board shows on its own origin (slide fragments in a shadow root, the trainer guide).
 *
 * A link may lead to a file of the course pack (a document the slide offers for download) or out of the board. An
 * outside link must never replace the board page: it opens in a new tab with `rel="noopener noreferrer"`, whatever the
 * fragment says. Two lines of defence:
 *
 * 1. `hardenLinks` sets `target` and `rel` when the content is put into the page;
 * 2. `guardLinks` listens for activation (a click, which a keyboard Enter on a focused link also produces) on the
 *    container and stops every same-tab navigation to something outside the pack, so a link that was added later or
 *    missed in 1 still cannot replace the board.
 */

/** Paths that belong to a course pack: the current slides and a frozen slide set of a course board. */
const PACK_PATHS = ['/board-content/', '/board/inhalt/']

/** A link into the pack of this origin (a file of the course). `base` resolves relative references. */
export function isPackLink(href: string, base: string = document.baseURI): boolean {
	let url: URL
	try {
		url = new URL(href, base)
	} catch {
		return false
	}
	const here = new URL(base)
	return url.origin === here.origin && PACK_PATHS.some((path) => url.pathname.startsWith(path))
}

/** A link inside the same page (`#id`): it never leaves, and is never worth a new tab. */
function isFragmentLink(anchor: HTMLAnchorElement): boolean {
	return (anchor.getAttribute('href') ?? '').trim().startsWith('#')
}

function anchorsIn(root: ParentNode): HTMLAnchorElement[] {
	return [...root.querySelectorAll<HTMLAnchorElement>('a[href]')]
}

/**
 * Sets `target="_blank"` and `rel="noopener noreferrer"` on every link that does not lead to a pack file, and makes the
 * links clickable: a slide itself lets every pointer through to the board (`pointer-events: none`).
 */
export function hardenLinks(root: ParentNode): void {
	for (const anchor of anchorsIn(root)) {
		if (isFragmentLink(anchor)) continue
		anchor.style.pointerEvents = 'auto'
		if (isPackLink(anchor.getAttribute('href') ?? '')) continue
		anchor.setAttribute('target', '_blank')
		anchor.setAttribute('rel', 'noopener noreferrer')
	}
}

function opensSafely(anchor: HTMLAnchorElement): boolean {
	if (anchor.getAttribute('target') !== '_blank') return false
	const rel = (anchor.getAttribute('rel') ?? '').toLowerCase().split(/\s+/)
	return rel.includes('noopener') && rel.includes('noreferrer')
}

/**
 * Stops a same-tab navigation to anything outside the pack. A link that leaves the board is opened in a new tab
 * instead (http, https and mail links only); a link inside the page does nothing. Returns the function that removes
 * the listener.
 */
export function guardLinks(container: EventTarget): () => void {
	const onClick = (event: Event) => {
		const target = event.target
		const anchor =
			target instanceof Element ? (target.closest('a[href]') as HTMLAnchorElement | null) : null
		if (!anchor) return
		const href = anchor.getAttribute('href') ?? ''
		if (isPackLink(href)) return
		if (isFragmentLink(anchor)) {
			event.preventDefault()
			return
		}
		if (opensSafely(anchor)) return
		event.preventDefault()
		const url = new URL(href, document.baseURI)
		if (['http:', 'https:', 'mailto:'].includes(url.protocol)) {
			window.open(url.href, '_blank', 'noopener,noreferrer')
		}
	}
	// A press on a link belongs to the link: seen from outside a shadow root it would look like a press on the slide,
	// and the board would start a selection.
	const onPress = (event: Event) => {
		if (event.target instanceof Element && event.target.closest('a[href]')) event.stopPropagation()
	}
	container.addEventListener('click', onClick, true)
	container.addEventListener('pointerdown', onPress)
	return () => {
		container.removeEventListener('click', onClick, true)
		container.removeEventListener('pointerdown', onPress)
	}
}
