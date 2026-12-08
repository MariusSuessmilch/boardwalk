import { useEffect } from 'react'
import { fontFaceCss } from '../content/schriften'
import type { ContentSchrift } from '../content/types'

/**
 * Fonts of the open module (`BoardContentManifest.schriften`) in the page. Slide fragments live in shadow roots, where
 * @font-face rules do not load, so the import drops them; the page declares them instead, as `fonts.css` declares the
 * engine font. A page shows one module at a time (board and print view): the last installed list is also
 * the one that interactive areas get as data: URLs (`interaktiv.ts`, `ladeSchriften`). Modules without own fonts
 * install nothing, their slides use the fonts of the installation theme (`theme.css`) or the system fallback.
 */

const ATTRIBUTE = 'data-modul-schriften'

let current: readonly ContentSchrift[] = []

/** Fonts of the open module; empty if it has none. */
export function modulSchriften(): readonly ContentSchrift[] {
	return current
}

/** Adds the @font-face rules to the document head; returns the cleanup (removes them again). */
export function installModulSchriften(fonts: readonly ContentSchrift[] | undefined): () => void {
	if (!fonts?.length) return () => {}
	const style = document.createElement('style')
	style.setAttribute(ATTRIBUTE, '')
	style.textContent = fontFaceCss(fonts)
	document.head.append(style)
	current = fonts
	return () => {
		style.remove()
		if (current === fonts) current = []
	}
}

/** Installs the fonts of a manifest while the component is mounted. */
export function useModulSchriften(fonts: readonly ContentSchrift[] | undefined): void {
	useEffect(() => installModulSchriften(fonts), [fonts])
}
