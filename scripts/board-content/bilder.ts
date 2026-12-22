/**
 * Rasterbilder der Folien verkleinern und als WebP schreiben. Das spart vor allem dekodierten Speicher im Browser
 * (Breite × Höhe × 4 Byte je Bild), nicht nur Dateigröße. SVG bleibt, wie es ist.
 *
 * Maß: Jedes Bild braucht mindestens die doppelte Größe, in der es auf einer Folie erscheint (CSS-Pixel der Folie,
 * gemessen im gerenderten Fragment, größte Darstellung über alle Folien). Verkleinert wird in Halbierungen des
 * Originals (½, ¼, …), die kleinste, die das Mindestmaß noch erreicht. Chromium zeichnet verkleinerte Bilder aus
 * Mipmaps, also ebenfalls aus Halbierungen; eine Halbierung des Originals erscheint deshalb wie das Original
 * (Treue-Check), ein beliebiges Zwischenmaß zeichnet Text in Screenshots sichtbar anders.
 */
import { existsSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

export const RASTER = /\.(png|jpe?g|webp)$/i
/** Mindestmaß = FAKTOR × dargestellte Größe. */
export const FAKTOR = 2
/** Hoch genug, dass Screenshots mit Text lesbar bleiben; smartSubsample hält farbige Schriftkanten. */
const WEBP = { quality: 88, smartSubsample: true }

export interface Groesse {
	w: number
	h: number
}

/**
 * Wie ein Bild auf einer Folie erscheint: Inhaltsbox in CSS-Pixeln der Folie und `fit` (object-fit, bei SVG
 * <image> aus preserveAspectRatio übersetzt).
 */
export interface Darstellung extends Groesse {
	url: string
	fit: string
}

export interface BildBericht {
	/** Pfad unter assets/ nach der Umwandlung. */
	ziel: string
	vorher: Groesse
	nachher: Groesse
	/** Größte Darstellung (Bildgröße auf der Folie), null wenn das Bild nirgends sichtbar ist. */
	dargestellt: Groesse | null
	/** FAKTOR × größte Darstellung, höchstens das Original; null wie bei `dargestellt`. */
	mindestens: Groesse | null
	dateiVorher: number
	dateiNachher: number
}

/** Dekodierter Speicher eines Bilds (RGBA). */
export function dekodiert({ w, h }: Groesse): number {
	return w * h * 4
}

/**
 * Maßstab des Bilds in seiner Box nach `fit`. 'fill' verzerrt: maßgeblich ist die stärker gestreckte Achse, damit
 * beide Richtungen genug Pixel haben; 'cover' schneidet ab, das Bild ist also größer als die Box.
 */
export function darstellungsMassstab(natur: Groesse, box: Groesse & { fit: string }): number {
	const sx = box.w / natur.w
	const sy = box.h / natur.h
	switch (box.fit) {
		case 'contain':
			return Math.min(sx, sy)
		case 'none':
			return 1
		case 'scale-down':
			return Math.min(1, sx, sy)
		default:
			return Math.max(sx, sy)
	}
}

/** Größter Maßstab über die sichtbaren Darstellungen, null ohne sichtbare. */
function groessterMassstab(
	natur: Groesse,
	darstellungen: (Groesse & { fit: string })[],
): number | null {
	const sichtbar = darstellungen.filter((d) => d.w > 0 && d.h > 0)
	if (!sichtbar.length) return null
	return Math.max(...sichtbar.map((d) => darstellungsMassstab(natur, d)))
}

/**
 * Mindestmaß eines Bilds: min(Original, faktor × größte Darstellung), Seitenverhältnis wie das Original. Ohne
 * sichtbare Darstellung null.
 */
export function mindestGroesse(
	natur: Groesse,
	darstellungen: (Groesse & { fit: string })[],
	faktor = FAKTOR,
): Groesse | null {
	const groesste = groessterMassstab(natur, darstellungen)
	if (groesste === null) return null
	const massstab = Math.min(1, faktor * groesste)
	return {
		w: Math.min(natur.w, Math.max(1, Math.ceil(natur.w * massstab))),
		h: Math.min(natur.h, Math.max(1, Math.ceil(natur.h * massstab))),
	}
}

/**
 * Zielgröße eines Bilds: die kleinste Halbierung des Originals (Original / 2^k), die das Mindestmaß noch erreicht.
 * Ohne sichtbare Darstellung null (dann bleibt das Bild, wie es ist).
 */
export function zielGroesse(
	natur: Groesse,
	darstellungen: (Groesse & { fit: string })[],
	faktor = FAKTOR,
): Groesse | null {
	const groesste = groessterMassstab(natur, darstellungen)
	if (groesste === null) return null
	const noetig = Math.min(1, faktor * groesste)
	let teiler = 1
	while (1 / (teiler * 2) >= noetig && natur.w >= teiler * 4 && natur.h >= teiler * 4) teiler *= 2
	return { w: Math.round(natur.w / teiler), h: Math.round(natur.h / teiler) }
}

/** Größe des dargestellten Bilds (nicht der Box), die größte über alle Darstellungen. */
export function groessteDarstellung(
	natur: Groesse,
	darstellungen: (Groesse & { fit: string })[],
): Groesse | null {
	const m = groessterMassstab(natur, darstellungen)
	return m === null ? null : { w: Math.round(natur.w * m), h: Math.round(natur.h * m) }
}

function regexText(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Adressen in einem Fragment ersetzen (Schlüssel → Wert, ganze Adressen wie '/board-content/…/bild.png'). Eine
 * Adresse zählt nur, wenn sie für sich steht: davor kein Pfadzeichen, dahinter Anführungszeichen, Klammer,
 * Leerraum, Anfrage (?), Sprungmarke (#), Komma (srcset) oder eine HTML-Entität. Anfrage und Sprungmarke bleiben.
 */
export function schreibeReferenzenUm(
	text: string,
	ersetzungen: ReadonlyMap<string, string>,
): string {
	if (!ersetzungen.size) return text
	const muster = [...ersetzungen.keys()]
		.sort((a, b) => b.length - a.length)
		.map(regexText)
		.join('|')
	const ausdruck = new RegExp(`(?<![\\w%.~/-])(?:${muster})(?=["')\\s?#,&<>]|$)`, 'g')
	return text.replace(ausdruck, (adresse) => ersetzungen.get(adresse) ?? adresse)
}

/**
 * Hält das Seitenverhältnis verkleinerter Bilder: Ein <img> mit einer freien Seite (z. B. height: auto) nimmt sie
 * aus dem Seitenverhältnis der Datei, und das weicht nach dem Runden der Zielgröße um Bruchteile ab; alles darunter
 * verrutscht dann um Subpixel. Die Regel setzt das Verhältnis des Originals (`url` → Originalgröße) für die Bilder
 * des Fragments, mit :where() ohne Spezifität, damit eine eigene Angabe der Folie gewinnt. Kommt vor `</style>`.
 */
export function halteSeitenverhaeltnis(
	fragment: string,
	verhaeltnisse: ReadonlyMap<string, Groesse>,
): string {
	const regeln = [...verhaeltnisse]
		.filter(([url]) => fragment.includes(`src="${url}"`))
		.map(
			([url, { w, h }]) =>
				`:where(img[src="${url.replace(/["\\]/g, '\\$&')}"]) { aspect-ratio: ${w} / ${h}; }`,
		)
	if (!regeln.length) return fragment
	const ende = fragment.indexOf('</style>')
	if (ende < 0) throw new Error('Fragment ohne <style>')
	return `${fragment.slice(0, ende)}${regeln.join('\n')}\n${fragment.slice(ende)}`
}

/** Zielpfad unter assets/ als WebP. */
export function webpZiel(ziel: string): string {
	return ziel.replace(RASTER, '.webp')
}

/** URL eines Pfads unter assets/ (segmentweise kodiert wie in urls.ts). */
export function assetUrl(praefix: string, ziel: string): string {
	return praefix + ziel.split('/').map(encodeURIComponent).join('/')
}

/** Pfad unter assets/ aus einer gemessenen Adresse, null wenn sie nicht unter `praefix` liegt. */
export function zielAusUrl(url: string, praefix: string): string | null {
	const pfad = new URL(url, 'http://board.test').pathname
	if (!pfad.startsWith(praefix)) return null
	return pfad.slice(praefix.length).split('/').map(decodeURIComponent).join('/')
}

async function natuerlicheGroesse(datei: string): Promise<Groesse> {
	const {
		width = 0,
		height = 0,
		orientation = 1,
	} = await sharp(datei)
		.metadata()
		.catch((fehler: Error) => {
			throw new Error(`${datei} ist kein lesbares Bild (${fehler.message})`)
		})
	return orientation >= 5 ? { w: height, h: width } : { w: width, h: height }
}

interface Auftrag {
	/** Ordner public/board-content/<modul>/assets, die Originale sind schon dorthin kopiert. */
	assetsOrdner: string
	/** URL-Präfix der Assets, z. B. '/board-content/<modul>/assets/'. */
	praefix: string
	/** Quelldatei → Pfad unter assets/ (AssetSammler.dateien). */
	dateien: ReadonlyMap<string, string>
	darstellungen: Darstellung[]
}

/**
 * Verkleinert alle Rasterbilder unter assets/ auf ihre Zielgröße und schreibt sie als WebP (auch ohne
 * Verkleinerung, außer ein WebP bleibt gleich groß); das Original unter
 * assets/ fällt weg. Liefert die Adressen, die in den Fragmenten zu ersetzen sind, und je Bild einen Bericht.
 * Ein Bild ohne sichtbare Darstellung bleibt unverändert.
 */
export async function verkleinereBilder(auftrag: Auftrag): Promise<{
	ersetzungen: Map<string, string>
	verhaeltnisse: Map<string, Groesse>
	bilder: BildBericht[]
}> {
	const { assetsOrdner, praefix, dateien } = auftrag
	const proZiel = new Map<string, Darstellung[]>()
	for (const d of auftrag.darstellungen) {
		const ziel = zielAusUrl(d.url, praefix)
		if (ziel !== null) proZiel.set(ziel, [...(proZiel.get(ziel) ?? []), d])
	}
	const belegt = new Set(dateien.values())
	const ersetzungen = new Map<string, string>()
	const verhaeltnisse = new Map<string, Groesse>()
	const bilder: BildBericht[] = []
	for (const [quelle, ziel] of dateien) {
		if (!RASTER.test(ziel)) continue
		const natur = await natuerlicheGroesse(quelle)
		const darstellungen = proZiel.get(ziel) ?? []
		const groesse = zielGroesse(natur, darstellungen)
		const dateiVorher = statSync(quelle).size
		const bericht = {
			vorher: natur,
			dargestellt: groessteDarstellung(natur, darstellungen),
			mindestens: mindestGroesse(natur, darstellungen),
		}
		const unveraendert = groesse === null || (/\.webp$/i.test(ziel) && groesse.w === natur.w)
		if (unveraendert) {
			bilder.push({ ...bericht, ziel, nachher: natur, dateiVorher, dateiNachher: dateiVorher })
			continue
		}
		const neu = webpZiel(ziel)
		if (neu !== ziel && belegt.has(neu)) throw new Error(`${neu} gibt es schon (aus ${quelle})`)
		const info = await sharp(quelle)
			.rotate()
			.resize(groesse.w, groesse.h, { fit: 'fill' })
			.webp(WEBP)
			.toFile(join(assetsOrdner, neu))
		if (neu !== ziel && existsSync(join(assetsOrdner, ziel))) rmSync(join(assetsOrdner, ziel))
		ersetzungen.set(assetUrl(praefix, ziel), assetUrl(praefix, neu))
		if (groesse.w * natur.h !== groesse.h * natur.w)
			verhaeltnisse.set(assetUrl(praefix, neu), natur)
		bilder.push({ ...bericht, ziel: neu, nachher: groesse, dateiVorher, dateiNachher: info.size })
	}
	bilder.sort((a, b) => dekodiert(b.vorher) - dekodiert(a.vorher))
	return { ersetzungen, verhaeltnisse, bilder }
}
