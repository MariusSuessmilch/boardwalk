/**
 * Public trainer guide of a course (`"leitfadenOeffentlich": true` in board.json).
 *
 * Normally the guide is staff only: the import writes it to `server/board-content/<modul>/leitfaden.json`, never under
 * `public/` (nginx serves `public/` without login). A course may declare its guide public. Then the guide is part of the
 * course content: the import writes it into the pack as `public/board-content/<modul>/leitfaden-oeffentlich.json`,
 * names it in the manifest (`leitfaden: { oeffentlich: true, url }`) and writes no `leitfaden.json` under `server/`
 * (one source, no drift). The file name cannot collide with slides (`slides/<slug>.html`), documents (`docs/`) or other
 * pack files.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ContentLeitfaden } from '../../src/board/content/types'

/** File name of the public guide in the pack. */
export const OEFFENTLICH_DATEI = 'leitfaden-oeffentlich.json'

/** Manifest entry for the public guide of a module. */
export function leitfadenFeld(modul: string): ContentLeitfaden {
	return { oeffentlich: true, url: `/board-content/${modul}/${OEFFENTLICH_DATEI}` }
}

/**
 * Error text if a course declares its guide public but has none to publish (module mode 'keiner'); otherwise `null`.
 * Missing notes for single slides are reported by the guide build itself.
 */
export function oeffentlichFehler(
	modul: string,
	leitfadenModus: 'notizen' | 'adapter' | 'keiner',
	oeffentlich: boolean,
): string | null {
	if (!oeffentlich || leitfadenModus !== 'keiner') return null
	return `Module ${modul} declares leitfadenOeffentlich in board.json, but has no trainer guide (leitfaden: 'keiner' in module.ts). Add trainer notes or remove the flag.`
}

/**
 * Writes the guide to its place and removes the other one: public → `<ausgabe>/leitfaden-oeffentlich.json` and no
 * `serverDatei`; otherwise `serverDatei` and no public file. Returns the path written.
 */
export function legeLeitfadenAb(opts: {
	ausgabe: string
	serverDatei: string
	oeffentlich: boolean
	text: string
}): string {
	const oeffentlich = join(opts.ausgabe, OEFFENTLICH_DATEI)
	const ziel = opts.oeffentlich ? oeffentlich : opts.serverDatei
	const weg = opts.oeffentlich ? opts.serverDatei : oeffentlich
	mkdirSync(dirname(ziel), { recursive: true })
	writeFileSync(ziel, opts.text)
	if (existsSync(weg)) rmSync(weg)
	return ziel
}
