/**
 * Marken einer Folie lesen: Maß, Titel, Quellen, Kopiertexte und Dateien zum Herunterladen aus dem Kopf, Links und
 * Code-Elemente aus der gerenderten Seite. Regeln wie im Werkzeug der Quelle (folien_marken.py und aufs_board.py)
 * (soll()).
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, relative, resolve } from 'node:path'
import type { Box, ContentLink, LinkLage } from '../../src/board/content/types'

export const LAGEN: readonly LinkLage[] = ['auf', 'unter', 'fuss']
const ARTEN = ['link', 'code'] as const
const TEXTARTEN = ['code', 'doc'] as const
const STANDARDMASS = { breite: 1200, hoehe: 900 }

/** Erlaubte Endungen einer Datei zum Herunterladen (`kursboard-datei`), klein geschrieben. */
export const DATEI_ENDUNGEN = ['.csv', '.txt', '.xlsx', '.pdf', '.json', '.md'] as const
/** Höchstgröße einer Datei zum Herunterladen: 5 MB. */
export const DATEI_MAX_BYTES = 5 * 1024 * 1024

export interface Mass {
	breite: number
	hoehe: number
}

/** Kopiertext aus einer Datei (`miro-kopiertext`). */
export interface KopfKopiertext {
	art?: 'text'
	datei: string
	titel: string | null
	lage: LinkLage | null
	text: string
}

/** Datei zum Herunterladen (`kursboard-datei`), geprüft: im Ordner der Folie, Endung erlaubt, höchstens 5 MB. */
export interface KopfDatei {
	art: 'datei'
	/** Angabe aus `content`, relativ zum Ordner der Folie. */
	datei: string
	titel: string | null
	/** Absoluter Pfad der Datei. */
	pfad: string
	bytes: number
}

export interface Kopf {
	titel: string | null
	quellen: { url: string; label: string | null; lage: LinkLage | null }[]
	/** Kopiertexte aus Dateien und Dateien zum Herunterladen, in der Reihenfolge des Kopfs. */
	kopiertexte: (KopfKopiertext | KopfDatei)[]
}

/** Ein Element mit data-miro, wie der Browser es in der gerenderten Folie findet. */
export interface RoheMarke {
	art: string
	text: string
	href: string | null
	titel: string | null
	lage: string | null
	/** [x, y, Breite, Höhe] in CSS-Pixeln der Folie. */
	box: number[]
}

export interface Marke {
	art: 'link' | 'code'
	text: string
	href: string | null
	titel: string | null
	lage: LinkLage | null
	box: [number, number, number, number]
}

export interface Kopiertext {
	art?: 'text'
	titel: string
	text: string
	/** Nur Code-Elemente: Nummer des Kopiertexts (1-basiert), die `setzeAnker` als data-kopiertext ins Element schreibt. */
	anker?: number
}

/** Datei zum Herunterladen, fertig für den Import: wird Byte für Byte kopiert. */
export interface Datei {
	art: 'datei'
	titel: string
	/** Absoluter Pfad der Datei in der Quelle. */
	pfad: string
	/** Name, unter dem der Browser speichert: der Dateiname in der Quelle. */
	dateiname: string
	bytes: number
}

/** Attribut, mit dem der Import Code-Elemente im Folien-HTML ihrem Kopiertext zuordnet. */
export const ANKER_ATTRIBUT = 'data-kopiertext'

/**
 * Anker für das Kopier-Symbol des Boards: Jedes Element mit data-miro="code" bekommt in Dokumentreihenfolge
 * data-kopiertext="<n>", beginnend nach den `vorher` Einträgen aus dem Kopf (Kopiertexte aus Dateien und Dateien zum
 * Herunterladen; dieselbe Reihenfolge wie in `baueKopiertexte`). Gibt die Zahl der Anker zurück. Das Attribut ist dem
 * Import vorbehalten.
 */
export function setzeAnker(doc: Document, vorher: number, pfad: string): number {
	if (doc.querySelector(`[${ANKER_ATTRIBUT}]`)) {
		throw new Error(`${ANKER_ATTRIBUT} in ${pfad}: das Attribut setzt der Board-Import selbst`)
	}
	const elemente = Array.from(doc.querySelectorAll('[data-miro="code"]'))
	elemente.forEach((element, i) => element.setAttribute(ANKER_ATTRIBUT, String(vorher + i + 1)))
	return elemente.length
}

/** Text in einer Zeile, null wenn nichts dasteht. */
export function einZeile(text: string | null | undefined): string | null {
	return (text ?? '').split(/\s+/).filter(Boolean).join(' ') || null
}

function gueltig<T extends string>(
	angabe: string,
	wert: string | null,
	erlaubt: readonly T[],
	pfad: string,
): T | null {
	if (wert !== null && !erlaubt.includes(wert as T)) {
		throw new Error(`${angabe} „${wert}“ in ${pfad} (erlaubt: ${erlaubt.join(', ')})`)
	}
	return wert as T | null
}

/** Folienmaß aus <meta name="folie-mass" content="BxH">, ohne Angabe 1200x900. */
export function folienMass(doc: Document, pfad: string): Mass {
	const meta = doc.querySelector('meta[name="folie-mass"]')
	if (!meta) return { ...STANDARDMASS }
	const inhalt = meta.getAttribute('content') ?? ''
	const treffer = inhalt.match(/^(\d+)x(\d+)$/)
	const breite = treffer ? Number(treffer[1]) : 0
	const hoehe = treffer ? Number(treffer[2]) : 0
	if (!breite || !hoehe)
		throw new Error(`folie-mass „${inhalt}“ in ${pfad} ist kein Maß wie 1200x900`)
	return { breite, hoehe }
}

/** Pfad einer Datei im Ordner der Folie; Fehler, wenn die Angabe hinauszeigt oder die Datei fehlt. */
function dateiImOrdner(angabe: string, datei: string, pfad: string, pruefe?: () => void): string {
	const ordner = dirname(pfad)
	const ziel = resolve(ordner, datei)
	const rel = relative(ordner, ziel)
	if (!rel || rel.startsWith('..')) {
		throw new Error(`${angabe} „${datei}“ in ${pfad} zeigt aus dem Ordner der Folie hinaus`)
	}
	pruefe?.()
	if (!existsSync(ziel) || !statSync(ziel).isFile()) {
		throw new Error(`${angabe} „${datei}“ in ${pfad}: ${ziel} gibt es nicht`)
	}
	return ziel
}

function leseKopiertext(datei: string, pfad: string): string {
	return readFileSync(dateiImOrdner('miro-kopiertext', datei, pfad), 'utf8')
}

/** `kursboard-datei`: im Ordner der Folie, Endung aus DATEI_ENDUNGEN, höchstens DATEI_MAX_BYTES. */
function leseDatei(meta: Element, pfad: string): KopfDatei {
	const datei = (meta.getAttribute('content') ?? '').trim()
	if (!datei) throw new Error(`kursboard-datei ohne Dateinamen in ${pfad}`)
	const endung = extname(datei).toLowerCase()
	const ziel = dateiImOrdner('kursboard-datei', datei, pfad, () => {
		if (!(DATEI_ENDUNGEN as readonly string[]).includes(endung)) {
			throw new Error(
				`kursboard-datei „${datei}“ in ${pfad}: die Endung „${endung || '(keine)'}“ ist nicht erlaubt (erlaubt: ${DATEI_ENDUNGEN.join(', ')})`,
			)
		}
	})
	const bytes = statSync(ziel).size
	if (bytes > DATEI_MAX_BYTES) {
		const de = (n: number) => n.toLocaleString('de-DE')
		throw new Error(
			`kursboard-datei „${datei}“ in ${pfad} ist zu groß: ${de(bytes)} Byte, erlaubt sind höchstens 5 MB (${de(DATEI_MAX_BYTES)} Byte)`,
		)
	}
	return { art: 'datei', datei, titel: meta.getAttribute('data-titel'), pfad: ziel, bytes }
}

/** Titel, Quellen, Kopiertexte und Dateien zum Herunterladen aus dem Kopf, in der Reihenfolge des Dokuments. */
export function leseKopf(doc: Document, pfad: string): Kopf {
	const kopf: Kopf = {
		titel: einZeile(doc.head.querySelector('title')?.textContent),
		quellen: [],
		kopiertexte: [],
	}
	for (const meta of Array.from(doc.head.querySelectorAll('meta'))) {
		const name = meta.getAttribute('name')
		if (name === 'miro-quelle') {
			const url = (meta.getAttribute('content') ?? '').trim()
			if (!url) throw new Error(`miro-quelle ohne Adresse in ${pfad}`)
			kopf.quellen.push({
				url,
				label: meta.getAttribute('data-label'),
				lage: gueltig('data-lage', meta.getAttribute('data-lage'), LAGEN, pfad),
			})
		} else if (name === 'miro-kopiertext') {
			const datei = meta.getAttribute('content') ?? ''
			gueltig('data-art', meta.getAttribute('data-art'), TEXTARTEN, pfad)
			kopf.kopiertexte.push({
				datei,
				titel: meta.getAttribute('data-titel'),
				lage: gueltig('data-lage', meta.getAttribute('data-lage'), LAGEN, pfad),
				text: leseKopiertext(datei, pfad),
			})
		} else if (name === 'kursboard-datei') {
			kopf.kopiertexte.push(leseDatei(meta, pfad))
		} else if (name?.startsWith('kursboard-')) {
			throw new Error(
				`<meta name="${name}"> in ${pfad} is unknown. For a file to download write <meta name="kursboard-datei" content="file.pdf">`,
			)
		}
	}
	return kopf
}

/** Die im Browser gefundenen Elemente mit data-miro, geprüft. */
export function pruefeMarken(gefunden: RoheMarke[], pfad: string): Marke[] {
	return gefunden.map((roh) => {
		const art = gueltig('data-miro', roh.art, ARTEN, pfad)!
		const text = art === 'link' ? roh.text.trim() : roh.text
		if (art === 'link' && !(roh.href ?? '').trim()) {
			throw new Error(`data-miro="link" ohne href in ${pfad}: „${einZeile(text) ?? ''}“`)
		}
		if (art === 'code' && !text.trim()) throw new Error(`data-miro="code" ohne Text in ${pfad}`)
		const [x, y, w, h] = roh.box.map((v) => Math.round(v) || 0)
		return {
			art,
			text,
			href: roh.href,
			titel: roh.titel,
			lage: gueltig('data-miro-lage', roh.lage, LAGEN, pfad),
			box: [x, y, w, h],
		}
	})
}

export function skaliere([x, y, w, h]: Marke['box'], skala: number): Box {
	return {
		x: Math.round(x * skala),
		y: Math.round(y * skala),
		w: Math.round(w * skala),
		h: Math.round(h * skala),
	}
}

/** Jede URL nur einmal, der erste Link gewinnt (mit Label und Lage). */
export function ohneDoppelteLinks<T extends { url: string }>(links: T[]): T[] {
	const gesehen = new Set<string>()
	return links.filter((link) => {
		if (gesehen.has(link.url)) return false
		gesehen.add(link.url)
		return true
	})
}

/**
 * Links der Folie: erst die Quellen aus dem Kopf, dann die Anker der Folie. Ohne Angabe liegt ein Link im Fuß.
 * `skala` rechnet CSS-Pixel der Folie in Board-Einheiten um (Frame-Breite / Folienbreite); eine Box bekommt
 * nur ein Link mit der Lage „auf“, sonst folgt der Ort aus der Lage. Eine URL zählt einmal (die erste gewinnt).
 */
export function baueLinks(kopf: Kopf, marken: Marke[], skala: number, pfad: string): ContentLink[] {
	const links: ContentLink[] = []
	for (const quelle of kopf.quellen) {
		if (quelle.lage === 'auf') {
			throw new Error(
				`miro-quelle „${quelle.url}“ in ${pfad}: die Lage „auf“ braucht ein Element der Folie`,
			)
		}
		links.push({
			url: quelle.url,
			label: einZeile(quelle.label) ?? quelle.url,
			lage: quelle.lage ?? 'fuss',
			herkunft: 'quelle',
		})
	}
	for (const marke of marken) {
		if (marke.art !== 'link') continue
		const url = (marke.href ?? '').trim()
		const lage = marke.lage ?? 'fuss'
		const link: ContentLink = { url, label: einZeile(marke.text) ?? url, lage, herkunft: 'quelle' }
		if (lage === 'auf') link.box = skaliere(marke.box, skala)
		links.push(link)
	}
	return ohneDoppelteLinks(links)
}

function pruefeDocLage(lage: LinkLage | null, woher: string, pfad: string): void {
	if (lage === 'auf' || lage === 'fuss') {
		throw new Error(`${woher} in ${pfad}: die Lage „${lage}“ gibt es für einen Kopiertext nicht`)
	}
}

/**
 * Kopiertexte und Dateien zum Herunterladen: erst die Einträge aus dem Kopf (in seiner Reihenfolge), dann die
 * Code-Elemente der Folie. Die Überschrift ist data-titel bzw. data-miro-titel, sonst der Dateiname ohne Endung
 * (Kopiertext), der Dateiname (Datei zum Herunterladen) bzw. der Anfang des Texts (40 Zeichen). Code-Elemente tragen
 * ihre Nummer als `anker` (passend zu `setzeAnker`).
 */
export function baueKopiertexte(kopf: Kopf, marken: Marke[], pfad: string): (Kopiertext | Datei)[] {
	const texte: (Kopiertext | Datei)[] = []
	for (const datei of kopf.kopiertexte) {
		if (datei.art === 'datei') {
			const dateiname = basename(datei.pfad)
			texte.push({
				art: 'datei',
				titel: einZeile(datei.titel) ?? dateiname,
				pfad: datei.pfad,
				dateiname,
				bytes: datei.bytes,
			})
			continue
		}
		pruefeDocLage(datei.lage, `miro-kopiertext „${datei.datei}“`, pfad)
		const text = datei.text.replace(/^\ufeff/, '').trimEnd()
		if (!text) throw new Error(`miro-kopiertext „${datei.datei}“ in ${pfad} ist leer`)
		texte.push({
			titel: einZeile(datei.titel) ?? basename(datei.datei, extname(datei.datei)),
			text,
		})
	}
	for (const marke of marken) {
		if (marke.art !== 'code') continue
		const anfang = Array.from(einZeile(marke.text) ?? '')
			.slice(0, 40)
			.join('')
			.trimEnd()
		const titel = einZeile(marke.titel) ?? anfang
		pruefeDocLage(marke.lage, `Code-Element „${titel}“`, pfad)
		texte.push({
			titel,
			text: marke.text.replace(/\u00a0/g, ' ').trimEnd(),
			anker: texte.length + 1,
		})
	}
	return texte
}
