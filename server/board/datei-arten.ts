/**
 * server/board/datei-arten.ts — Welche Dateien aufs Board dürfen: Endungen, Gruppen, Grenzen, Auslieferung, Namen.
 *
 * Eine Quelle für Server (assets.ts, asset-files.ts) und Client (Einfügen, Shapes, Download). Sie liegt unter
 * `server/`, weil das Sync-Image nur diesen Ordner enthält, und hat keine Imports, keine Node-APIs (kein `Buffer`)
 * und nur löschbare TypeScript-Syntax (kein `enum`), damit auch tsconfig.app.json und das Browser-Bundle sie annehmen.
 * Der Client liest sie nur, geändert wird sie hier.
 */

export type DateiGruppe = 'bild' | 'pdf' | 'video' | 'text' | 'office'

export interface DateiArt {
	/** Endung, wie sie im Dateinamen steht (klein), z. B. 'jpeg' */
	endung: string
	gruppe: DateiGruppe
	/** Endung der Ablage `<sha256>.<speicherEndung>`; 'jpeg' → 'jpg', sonst gleich */
	speicherEndung: string
	/** Content-Type der Auslieferung */
	contentType: string
	/** immer als Anhang ausliefern (Text, Code, Office) */
	anhang: boolean
	/** Kürzel auf der Karte, z. B. 'XLSX' */
	kuerzel: string
	/** Art für Menschen, z. B. 'Excel-Datei' (englisch: `bezeichnungEn`) */
	bezeichnung: string
	bezeichnungEn: string
}

const MIB = 1024 * 1024
const TEXT_TYP = 'text/plain; charset=utf-8'
const OFFICE_TYP = 'application/octet-stream'

function art(
	endung: string,
	gruppe: DateiGruppe,
	contentType: string,
	kuerzel: string,
	bezeichnungEn: string,
	bezeichnung: string,
	speicherEndung = endung,
): DateiArt {
	return {
		endung,
		gruppe,
		speicherEndung,
		contentType,
		anhang: gruppe === 'text' || gruppe === 'office',
		kuerzel,
		bezeichnung,
		bezeichnungEn,
	}
}

export const DATEI_ARTEN: readonly DateiArt[] = [
	art('png', 'bild', 'image/png', 'PNG', 'PNG image', 'PNG-Bild'),
	art('jpg', 'bild', 'image/jpeg', 'JPG', 'JPEG image', 'JPEG-Bild'),
	art('jpeg', 'bild', 'image/jpeg', 'JPG', 'JPEG image', 'JPEG-Bild', 'jpg'),
	art('gif', 'bild', 'image/gif', 'GIF', 'GIF image', 'GIF-Bild'),
	art('webp', 'bild', 'image/webp', 'WEBP', 'WebP image', 'WebP-Bild'),
	art('pdf', 'pdf', 'application/pdf', 'PDF', 'PDF file', 'PDF-Datei'),
	art('mp4', 'video', 'video/mp4', 'MP4', 'MP4 video', 'MP4-Video'),
	art('webm', 'video', 'video/webm', 'WEBM', 'WebM video', 'WebM-Video'),
	// MOV mit video/mp4: Browser spielen H.264 in MOV nur unter diesem Typ ab (Begründung im Plan, Risiken)
	art('mov', 'video', 'video/mp4', 'MOV', 'MOV video', 'MOV-Video'),
	art('txt', 'text', TEXT_TYP, 'TXT', 'Text file', 'Textdatei'),
	art('md', 'text', TEXT_TYP, 'MD', 'Markdown file', 'Markdown-Datei'),
	art('csv', 'text', TEXT_TYP, 'CSV', 'CSV file', 'CSV-Datei'),
	art('json', 'text', TEXT_TYP, 'JSON', 'JSON file', 'JSON-Datei'),
	art('html', 'text', TEXT_TYP, 'HTML', 'HTML file', 'HTML-Datei'),
	art('htm', 'text', TEXT_TYP, 'HTM', 'HTML file', 'HTML-Datei'),
	art('css', 'text', TEXT_TYP, 'CSS', 'CSS file', 'CSS-Datei'),
	art('js', 'text', TEXT_TYP, 'JS', 'JavaScript file', 'JavaScript-Datei'),
	art('ts', 'text', TEXT_TYP, 'TS', 'TypeScript file', 'TypeScript-Datei'),
	art('py', 'text', TEXT_TYP, 'PY', 'Python file', 'Python-Datei'),
	art('xml', 'text', TEXT_TYP, 'XML', 'XML file', 'XML-Datei'),
	art('yaml', 'text', TEXT_TYP, 'YAML', 'YAML file', 'YAML-Datei'),
	art('yml', 'text', TEXT_TYP, 'YML', 'YAML file', 'YAML-Datei'),
	art('sql', 'text', TEXT_TYP, 'SQL', 'SQL file', 'SQL-Datei'),
	art('svg', 'text', TEXT_TYP, 'SVG', 'SVG file', 'SVG-Datei'),
	art('docx', 'office', OFFICE_TYP, 'DOCX', 'Word file', 'Word-Datei'),
	art('xlsx', 'office', OFFICE_TYP, 'XLSX', 'Excel file', 'Excel-Datei'),
	art('pptx', 'office', OFFICE_TYP, 'PPTX', 'PowerPoint file', 'PowerPoint-Datei'),
]

export const GRUPPEN: Readonly<
	Record<
		DateiGruppe,
		{
			grenzeBytes: number
			/** Name in Meldungen, Mehrzahl im Dativ */
			inMeldung: string
			inMeldungEn: string
			/** Stamm des Download-Namens ohne eigenen Namen */
			standardName: string
			standardNameEn: string
		}
	>
> = {
	bild: {
		grenzeBytes: 20 * MIB,
		inMeldung: 'Bildern',
		inMeldungEn: 'images',
		standardName: 'Bild',
		standardNameEn: 'Image',
	},
	pdf: {
		grenzeBytes: 20 * MIB,
		inMeldung: 'PDFs',
		inMeldungEn: 'PDFs',
		standardName: 'Dokument',
		standardNameEn: 'Document',
	},
	video: {
		grenzeBytes: 50 * MIB,
		inMeldung: 'Videos',
		inMeldungEn: 'videos',
		standardName: 'Video',
		standardNameEn: 'Video',
	},
	text: {
		grenzeBytes: 5 * MIB,
		inMeldung: 'Text- und Code-Dateien',
		inMeldungEn: 'text and code files',
		standardName: 'Datei',
		standardNameEn: 'File',
	},
	office: {
		grenzeBytes: 20 * MIB,
		inMeldung: 'Office-Dateien',
		inMeldungEn: 'Office files',
		standardName: 'Datei',
		standardNameEn: 'File',
	},
}

/** Alle Speicherendungen, längste zuerst (für Suchmuster) */
export const SPEICHER_ENDUNGEN: readonly string[] = [
	...new Set(DATEI_ARTEN.map((a) => a.speicherEndung)),
].sort((a, b) => b.length - a.length || a.localeCompare(b))

export const DATEINAME_MAX_ZEICHEN = 120

/** MIME → Endung für Blobs ohne Namen (Zwischenablage, verkleinerte Bilder) und den Altweg des Servers */
export const ENDUNG_FUER_MIME: Readonly<Record<string, string>> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp',
	'application/pdf': 'pdf',
}

/** Art zu einer Endung aus dem Dateinamen (Groß/Klein egal). */
export function artFuerEndung(endung: string): DateiArt | undefined {
	const klein = endung.toLowerCase()
	return DATEI_ARTEN.find((a) => a.endung === klein)
}

/** Art zu einer Endung der Ablage (die Art mit endung === speicherEndung). */
export function artFuerSpeicherEndung(endung: string): DateiArt | undefined {
	return DATEI_ARTEN.find((a) => a.endung === endung && a.speicherEndung === endung)
}

/** Endung nach dem letzten Punkt, klein; null ohne Punkt. */
export function endungAusName(name: string): string | null {
	const i = name.lastIndexOf('.')
	if (i === -1) return null
	return name.slice(i + 1).toLowerCase()
}

/** Erlaubte Endung einer Datei: aus dem Namen; nur wenn der Name keine erlaubte trägt, aus dem MIME-Typ; sonst null. */
export function endungFuerDatei(name: string, mime: string): string | null {
	const ausName = endungAusName(name)
	if (ausName !== null && artFuerEndung(ausName)) return ausName
	const typ = mime.split(';')[0].trim().toLowerCase()
	return ENDUNG_FUER_MIME[typ] ?? null
}

// Steuerzeichen (C0, DEL, C1) und Bidi-Steuerzeichen
const STEUERZEICHEN = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g

/** Kürzt auf `max` Codepoints; die Endung bleibt, gekürzt wird der Stamm. */
function kuerzeName(name: string, max: number): string {
	const zeichen = Array.from(name)
	if (zeichen.length <= max) return name
	const punkt = name.lastIndexOf('.')
	const endung = punkt > 0 ? Array.from(name.slice(punkt)) : []
	if (endung.length === 0 || endung.length >= max) return zeichen.slice(0, max).join('')
	const stamm = Array.from(name.slice(0, punkt)).slice(0, max - endung.length)
	return (stamm.join('').replace(/[. ]+$/, '') || stamm.join('')) + endung.join('')
}

/**
 * Anzeigename: Pfadteile weg, Steuer- und Bidi-Zeichen weg, <>:"|?* zu _, Leerraum zu einem Leerzeichen, Punkte und
 * Leerzeichen an den Enden weg, höchstens DATEINAME_MAX_ZEICHEN Zeichen mit erhaltener Endung. Leer möglich.
 */
export function bereinigeDateiname(name: string): string {
	const ohnePfad = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
	const sauber = ohnePfad
		.replace(/\s+/g, ' ')
		.replace(STEUERZEICHEN, '')
		.replace(/[<>:"|?*]/g, '_')
		.replace(/^[. ]+|[. ]+$/g, '')
	return kuerzeName(sauber, DATEINAME_MAX_ZEICHEN)
}

/**
 * Name für den Download: bereinigt; gleichwertige Endung (jpeg ≙ jpg) bleibt, eine andere erlaubte wird ersetzt,
 * sonst wird die Speicherendung angehängt. Leer → `<Standardname der Gruppe>.<speicherEndung>`.
 */
export function downloadName(
	wunsch: string | undefined,
	speicherEndung: string,
	sprache: 'en' | 'de' = 'de',
): string {
	const sauber = bereinigeDateiname(wunsch ?? '')
	if (!sauber) {
		const gruppe = artFuerSpeicherEndung(speicherEndung)?.gruppe
		const { standardName, standardNameEn } = GRUPPEN[gruppe ?? 'text']
		return `${sprache === 'de' ? standardName : standardNameEn}.${speicherEndung}`
	}
	const endung = endungAusName(sauber)
	const bekannt = endung !== null ? artFuerEndung(endung) : undefined
	let name: string
	if (bekannt && bekannt.speicherEndung === speicherEndung) name = sauber
	else if (bekannt) name = `${sauber.slice(0, sauber.lastIndexOf('.'))}.${speicherEndung}`
	else name = `${sauber}.${speicherEndung}`
	return bereinigeDateiname(name)
}

/** Für Meldungen: die erlaubten Arten in einem Satzteil. */
export function erlaubteArtenText(sprache: 'en' | 'de' = 'de'): string {
	if (sprache === 'en') {
		return 'images (PNG, JPEG, GIF, WebP), PDF, videos (MP4, WebM, MOV), text and code (TXT, MD, CSV, JSON, HTML, CSS, JS, TS, PY, XML, YAML, SQL, SVG) and Office (DOCX, XLSX, PPTX)'
	}
	return 'Bilder (PNG, JPEG, GIF, WebP), PDF, Videos (MP4, WebM, MOV), Text und Code (TXT, MD, CSV, JSON, HTML, CSS, JS, TS, PY, XML, YAML, SQL, SVG) und Office (DOCX, XLSX, PPTX)'
}
