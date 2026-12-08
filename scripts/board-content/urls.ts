/**
 * Adressen der Folien auf die Assets des Boards umschreiben und die referenzierten Dateien sammeln.
 *
 * Relative Adressen werden gegen den Ordner der Datei aufgelöst, in der sie stehen (folie.html oder
 * Stylesheet). Ziel unter `assets/`: Dateien aus dem Modul behalten ihren Pfad relativ zum Modul
 * (`bilder/…`), Dateien aus weiteren Asset-Ordnern (Adapter, adapter.ts `assetRoots`) liegen unter `<ziel>/…`. Andere
 * Orte sind ein Fehler.
 */
import { existsSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

export interface AssetOrte {
	/** Modulordner (absolut). */
	modul: string
	/** URL-Präfix der Assets, z. B. '/board-content/<modul>/assets/'. */
	praefix: string
	/** Weitere Ordner außerhalb des Moduls, deren Dateien Folien einbinden dürfen (Adapter). */
	weitere?: { ordner: string; ziel: string }[]
}

/** Adressen, die nicht auf eine Datei der Quelle zeigen: Fragment, Schema (https:, data:, mailto: …), //host. */
export function istExtern(url: string): boolean {
	const u = url.trim()
	return u === '' || u.startsWith('#') || u.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(u)
}

function innerhalb(basis: string, pfad: string): string | null {
	const rel = relative(basis, pfad)
	return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep) ? rel : null
}

/** Zielpfad unter assets/ (mit /) für eine Datei der Quelle. */
export function assetZiel(datei: string, orte: AssetOrte): string {
	for (const { ordner, ziel } of orte.weitere ?? []) {
		const darin = innerhalb(ordner, datei)
		if (darin) return [ziel, ...darin.split(sep)].join('/')
	}
	const imModul = innerhalb(orte.modul, datei)
	if (imModul) return imModul.split(sep).join('/')
	const weitere = (orte.weitere ?? []).map((w) => w.ordner)
	throw new Error(
		`${datei} liegt nicht im Modul${weitere.length ? ` und nicht unter ${weitere.join(', ')}` : ''}`,
	)
}

/** Sammelt die referenzierten Dateien: absoluter Quellpfad → Zielpfad unter assets/. */
export class AssetSammler {
	readonly dateien = new Map<string, string>()
	private readonly orte: AssetOrte

	constructor(orte: AssetOrte) {
		this.orte = orte
	}

	/** Die Adresse für das Board. Externe Adressen und #id-Verweise bleiben, wie sie sind. */
	url(roh: string, basisOrdner: string): string {
		if (istExtern(roh)) return roh
		const adresse = roh.trim()
		if (adresse.startsWith('/')) {
			throw new Error(
				`Adresse „${adresse}“ zeigt auf die Wurzel des Dateisystems (in ${basisOrdner})`,
			)
		}
		const [, pfad, rest] = adresse.match(/^([^?#]*)(.*)$/)!
		const datei = resolve(basisOrdner, decodeURIComponent(pfad))
		if (!existsSync(datei) || !statSync(datei).isFile()) {
			throw new Error(`Datei fehlt: ${datei} (Adresse „${adresse}“ in ${basisOrdner})`)
		}
		const ziel = assetZiel(datei, this.orte)
		this.dateien.set(datei, ziel)
		return this.orte.praefix + ziel.split('/').map(encodeURIComponent).join('/') + rest
	}
}
