/**
 * Interaktive Bereiche einer Folie (Board: src/board/react/interaktiv.ts).
 *
 * In folie.html zeichnet ein Element mit data-interaktiv="<datei>" den Bereich aus; die Datei ist eine HTML-Seite im
 * Ordner der Folie, optional nennt data-interaktiv-titel den Titel. Im Bereich steht das Standbild und ein Knopf mit
 * data-interaktiv-start. Der Import nummeriert die Bereiche in Dokumentreihenfolge (data-interaktiv="<n>", wie
 * data-kopiertext bei Kopiertexten), prüft die Datei und kopiert sie nach interaktiv/<slug>-<n>.html; das Manifest nennt
 * sie in ContentFrame.interaktiv. Der Treue-Check bleibt gültig: Das Standbild ist gewöhnlicher Folieninhalt.
 *
 * data-interaktiv-dateien nennt weitere Dateien, Pfade relativ zur Quelle und nur unter ihrem build/ (erzeugt, nicht im
 * Git, etwa eine Engine als WebAssembly und ihre Spieldaten). Der Import kopiert sie nach interaktiv/<slug>-<n>/<name>
 * (auch dort nicht im Git); fehlt eine, meldet er es und bricht nicht ab: Das Manifest nennt sie trotzdem, das Board
 * meldet der Datei dann, dass sie fehlt. data-interaktiv-esc="spiel": Esc gehört der Datei. Beide Angaben stehen danach
 * nur im Manifest, nicht im Fragment.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { interactiveViolations } from '../../server/content/interactive-check'
import { einZeile } from './marken'
import { SIZE_LIMITS } from '../../server/content/files-check'

export const BEREICH_ATTRIBUT = 'data-interaktiv'
export const START_ATTRIBUT = 'data-interaktiv-start'
export const TITEL_ATTRIBUT = 'data-interaktiv-titel'
export const DATEIEN_ATTRIBUT = 'data-interaktiv-dateien'
export const ESC_ATTRIBUT = 'data-interaktiv-esc'

export interface InteraktivQuelle {
	nr: number
	/** Absoluter Pfad der HTML-Datei. */
	datei: string
	titel: string
	/** Weitere Dateien: Name im iframe und absoluter Pfad in build/ der Quelle; `bytes` setzt kopiereDateien. */
	dateien: { name: string; pfad: string; bytes?: number }[]
	escImSpiel: boolean
}

/** Weitere Dateien eines Bereichs: Pfade relativ zur Quelle, nur unter build/, Namen eindeutig und schlicht. */
function dateienVon(angabe: string, quelle: string | undefined, was: string) {
	const liste = angabe.split(/\s+/).filter(Boolean)
	if (!liste.length) return []
	if (!quelle) throw new Error(`${was}: ${DATEIEN_ATTRIBUT} geht nur bei Folien der Quelle`)
	const build = resolve(quelle, 'build')
	const namen = new Set<string>()
	return liste.map((eintrag) => {
		const pfad = resolve(quelle, eintrag)
		const rel = relative(build, pfad)
		if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
			throw new Error(`${was}: ${eintrag} liegt nicht unter build/ der Quelle`)
		}
		const name = basename(pfad)
		if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || namen.has(name)) {
			throw new Error(`${was}: Dateiname ${name} unzulässig oder doppelt`)
		}
		namen.add(name)
		return { name, pfad }
	})
}

/**
 * Bereiche nummerieren und ihre Dateien finden. `ersatzTitel` gilt ohne data-interaktiv-titel (Titel der Folie);
 * `quelle` ist das Wurzelverzeichnis der Quelle (für data-interaktiv-dateien). Fehler: Datei fehlt, liegt außerhalb des
 * Folienordners oder ist kein .html, Bereich ohne Knopf, Bereich im Bereich, weitere Datei außerhalb von build/.
 */
export function setzeInteraktiv(
	doc: Document,
	pfad: string,
	ersatzTitel: string,
	quelle?: string,
): InteraktivQuelle[] {
	const ordner = dirname(pfad)
	return Array.from(doc.querySelectorAll(`[${BEREICH_ATTRIBUT}]`)).map((el, i) => {
		const angabe = (el.getAttribute(BEREICH_ATTRIBUT) ?? '').trim()
		const was = `${BEREICH_ATTRIBUT}="${angabe}" in ${pfad}`
		if (!angabe) throw new Error(`${BEREICH_ATTRIBUT} ohne Datei in ${pfad}`)
		const datei = resolve(ordner, angabe)
		const rel = relative(ordner, datei)
		if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
			throw new Error(`${was}: zeigt aus dem Ordner der Folie hinaus`)
		}
		if (extname(datei).toLowerCase() !== '.html') throw new Error(`${was}: keine .html-Datei`)
		if (!existsSync(datei) || !statSync(datei).isFile())
			throw new Error(`${was}: ${datei} gibt es nicht`)
		if (!el.querySelector(`[${START_ATTRIBUT}]`)) {
			throw new Error(`${was}: im Bereich fehlt der Knopf mit ${START_ATTRIBUT}`)
		}
		if (el.querySelector(`[${BEREICH_ATTRIBUT}]`)) throw new Error(`${was}: Bereich im Bereich`)
		const titel = einZeile(el.getAttribute(TITEL_ATTRIBUT)) ?? ersatzTitel
		const dateien = dateienVon(el.getAttribute(DATEIEN_ATTRIBUT) ?? '', quelle, was)
		const esc = el.getAttribute(ESC_ATTRIBUT)
		if (esc !== null && esc !== 'spiel')
			throw new Error(`${was}: ${ESC_ATTRIBUT} kennt nur "spiel"`)
		el.removeAttribute(DATEIEN_ATTRIBUT)
		el.removeAttribute(ESC_ATTRIBUT)
		el.setAttribute(BEREICH_ATTRIBUT, String(i + 1))
		return { nr: i + 1, datei, titel, dateien, escImSpiel: esc === 'spiel' }
	})
}

/**
 * Weitere Dateien eines Bereichs nach `ziel` kopieren und ihre Größe eintragen. Gibt für jede fehlende Datei eine
 * Meldung zurück; abgebrochen wird nicht.
 */
export function kopiereDateien(bereich: InteraktivQuelle, ziel: string): string[] {
	const meldungen: string[] = []
	for (const d of bereich.dateien) {
		if (!existsSync(d.pfad) || !statSync(d.pfad).isFile()) {
			meldungen.push(`${d.pfad} fehlt, die Folie zeigt statt des Spiels ihren Hinweis`)
			continue
		}
		mkdirSync(ziel, { recursive: true })
		copyFileSync(d.pfad, join(ziel, d.name))
		d.bytes = statSync(d.pfad).size
	}
	return meldungen
}

/**
 * Die Datei eines Bereichs: eine eigenständige Seite, die nichts einbindet (auf dem Board läuft sie ohne Netz). Erlaubt
 * sind Verweise im Dokument (#…) und data:-Adressen; verboten sind <link>, <base>, eingebettete Rahmen und ein
 * Meta-Refresh. Skripte prüft das nicht: Was sie im Netz versuchen, blockt auf dem Board die Content-Security-Policy.
 * Die Prüfung selbst liegt unter server/content/interactive-check.ts (Content-Prüfung im Sync-Image).
 */
export function pruefeSpieldatei(html: string, datei: string): void {
	const fehler = interactiveViolations(html).map((v) => v.label)
	if (fehler.length) {
		throw new Error(
			`${datei}: bindet etwas ein, auf dem Board läuft die Datei ohne Netz (${[...new Set(fehler)].join(', ')})`,
		)
	}
}

/** Datei lesen und prüfen; gibt den Inhalt zurück. */
export function leseSpieldatei(datei: string): string {
	const { size } = statSync(datei)
	const max = SIZE_LIMITS['interactive-page']
	if (size > max) {
		throw new Error(
			`${datei}: ${(size / 1024 / 1024).toFixed(1)} MB, erlaubt sind ${max / 1024 / 1024} MB. Ein Video gehört mit data-video auf die Folie, andere große Dateien nennt ${DATEIEN_ATTRIBUT}`,
		)
	}
	const html = readFileSync(datei, 'utf8')
	pruefeSpieldatei(html, datei)
	return html
}
