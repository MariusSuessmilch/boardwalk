/**
 * Board-lokale Zusatzfolien: `content-lokal/<modul>/<name>/folie.html` mit `lokal.json` daneben, nur in diesem Repo
 * gepflegt (nicht Teil der Kursquellen und ihres Leitfadens, z. B. Test- und Beispielfolien). Der Import
 * übernimmt sie wie Folien der Quelle in Manifest, Folien-HTML, Vorschaubilder und Kopiertexte (samt Treue-Check), mit
 * `lokal: true`, der ID 'frame:lokal-<name>' und am Ende ihrer Gruppe. Entfernen: Ordner löschen, dann
 * `import.ts --nur-lokal` (oder ein voller Import).
 *
 * lokal.json: { "titel": "…", "gruppe": "main", "x": 60300, "y": 145500, "w": 3200, "h": 2400 } – Board-Koordinaten
 * der linken oberen Ecke und Frame-Größe wie in board.json, dazu optional "hinweis" (nur für Menschen).
 * Die Folie bindet keine Dateien ein (Bilder, Stylesheets im Ordner): alles inline. @font-face darf auf
 * eine Schriftdatei unter `public/` zeigen; im Fragment fällt es weg, dort stellt das Board die Schrift (Theme, Engine).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { slugVon, type QuellFrame } from './frames'
import { istExtern, type AssetSammler } from './urls'

export interface LokalJson {
	titel: string
	gruppe: string
	x: number
	y: number
	w: number
	h: number
	hinweis?: string
}

const NAME = /^[a-z0-9][a-z0-9-]*$/

function zahl(wert: unknown, angabe: string, pfad: string, positiv: boolean): number {
	if (typeof wert !== 'number' || !Number.isFinite(wert) || (positiv && wert <= 0)) {
		throw new Error(`${pfad}: „${angabe}“ muss eine ${positiv ? 'positive ' : ''}Zahl sein`)
	}
	return wert
}

/** Eine lokal.json lesen und prüfen. */
export function leseLokalJson(pfad: string, gruppen: readonly string[]): LokalJson {
	const roh = JSON.parse(readFileSync(pfad, 'utf8')) as Record<string, unknown>
	const titel = typeof roh.titel === 'string' ? roh.titel.trim() : ''
	if (!titel) throw new Error(`${pfad}: „titel“ fehlt`)
	const gruppe = String(roh.gruppe ?? '')
	if (!gruppen.includes(gruppe)) {
		throw new Error(`${pfad}: Gruppe „${gruppe}“ gibt es nicht (erlaubt: ${gruppen.join(', ')})`)
	}
	return {
		titel,
		gruppe,
		x: zahl(roh.x, 'x', pfad, false),
		y: zahl(roh.y, 'y', pfad, false),
		w: zahl(roh.w, 'w', pfad, true),
		h: zahl(roh.h, 'h', pfad, true),
	}
}

/**
 * Die Zusatzfolien eines Modulordners (content-lokal/<modul>) als Frames wie aus board.json, nach Ordnername
 * sortiert. Fehlt der Ordner, gibt es keine.
 */
export function lokaleFrames(ordner: string, gruppen: readonly string[]): QuellFrame[] {
	if (!existsSync(ordner)) return []
	return readdirSync(ordner)
		.filter((name) => statSync(join(ordner, name)).isDirectory())
		.sort()
		.map((name) => {
			if (!NAME.test(name)) {
				throw new Error(`Lokale Folie „${name}“: Ordnername nur aus a-z, 0-9 und -`)
			}
			const folie = join(ordner, name, 'folie.html')
			if (!existsSync(folie)) throw new Error(`Lokale Folie „${name}“ ohne folie.html`)
			const json = leseLokalJson(join(ordner, name, 'lokal.json'), gruppen)
			return {
				frame: `lokal-${name}`,
				titel: json.titel,
				x: json.x,
				y: json.y,
				breite: json.w,
				höhe: json.h,
				gruppe: json.gruppe,
				folie: `lokal/${name}`,
				lokal: true as const,
			}
		})
}

/** Ordner einer lokalen Folie relativ zum Modulordner von content-lokal ('lokal/<name>' → '<name>'). */
export function lokalerOrdner(folie: string): string {
	return folie.replace(/^lokal\//, '')
}

/**
 * Frames der Quelle und lokale Frames in Kursreihenfolge: nach Gruppe, in der Gruppe erst die der Quelle (ihre
 * Reihenfolge bleibt), dann die lokalen. Doppelte Slugs sind ein Fehler.
 */
export function mitLokalen<T extends { gruppe: string; lokal?: true; folie: string }>(
	frames: readonly T[],
	lokale: readonly T[],
	gruppen: readonly string[],
): T[] {
	const rang = new Map(gruppen.map((g, i) => [g, i]))
	const slugs = new Set<string>()
	for (const f of [...frames, ...lokale]) {
		const slug = slugVon(f.folie)
		if (slugs.has(slug)) throw new Error(`Folie „${f.folie}“ steht doppelt im Manifest`)
		slugs.add(slug)
	}
	return [...frames, ...lokale]
		.map((frame, i) => ({ frame, i }))
		.sort(
			(a, b) =>
				(rang.get(a.frame.gruppe) ?? gruppen.length) -
					(rang.get(b.frame.gruppe) ?? gruppen.length) ||
				Number(!!a.frame.lokal) - Number(!!b.frame.lokal) ||
				a.i - b.i,
		)
		.map(({ frame }) => frame)
}

/** Adressen einer lokalen Folie: externe bleiben, Dateien sind nicht erlaubt (keine Assets aus content-lokal). */
export function ohneDateien(pfad: string): Pick<AssetSammler, 'url'> {
	return {
		url(roh: string): string {
			if (istExtern(roh)) return roh
			throw new Error(
				`Lokale Folie ${pfad}: „${roh.trim()}“ – lokale Folien binden keine Dateien ein, alles inline`,
			)
		},
	}
}

/**
 * Lokale Zusatzfolien binden keine Dateien ein, auch keine interaktiven Bereiche (`data-interaktiv`). Quiz-Bereiche
 * (`data-quiz`) sind erlaubt: Ihre Fragedatei liegt im Ordner der Folie und geht in `quiz/` der Ausgabe.
 */
export function pruefeLokaleFolie(pfad: string, interaktivAnzahl: number): void {
	if (interaktivAnzahl > 0) {
		throw new Error(
			`${pfad}: Lokale Zusatzfolien binden keine Dateien ein, auch keine interaktiven Bereiche`,
		)
	}
}
