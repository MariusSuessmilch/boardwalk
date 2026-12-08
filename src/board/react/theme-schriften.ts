import { parseThemeFonts } from '../content/schriften'
import type { ContentSchrift } from '../content/types'

/**
 * Fonts of the installation theme (`public/theme/fonts.json`, format in `parseThemeFonts`). The theme's `theme.css`
 * already declares them for the page; the board reads the list for interactive areas, which run without network and
 * get their fonts as data: URLs (`interaktiv.ts`). Without a theme the server answers with an empty list. A broken file
 * is reported once and counts as empty.
 */
const URL = '/theme/fonts.json'

let pending: Promise<readonly ContentSchrift[]> | null = null

export function themeSchriften(): Promise<readonly ContentSchrift[]> {
	pending ??= fetch(URL)
		.then(async (res): Promise<readonly ContentSchrift[]> => {
			if (!res.ok) return []
			return parseThemeFonts(await res.json())
		})
		.catch((error: unknown) => {
			console.warn(`Ignoring ${URL}: ${error instanceof Error ? error.message : String(error)}`)
			return []
		})
	return pending
}

/** For tests: forget the loaded list. */
export function resetThemeSchriften(): void {
	pending = null
}
