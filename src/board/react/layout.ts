import { t } from '../../i18n'
import type { CSSProperties } from 'react'
import { unionBoxes } from '../core'
import type { Box } from '../core'
import type {
	BoardContentManifest,
	ContentDoc,
	ContentElement,
	ContentFrame,
	ContentLink,
	ContentVerbinder,
	ContentVideo,
	FrameSeite,
} from '../content/types'
import {
	DOC_GAP,
	DOC_HEIGHT,
	DOC_MAX_SCALE,
	DOC_OFFSET_Y,
	DOC_WIDTH,
	PILL_FONT,
	PILL_HEIGHT,
	PILL_INSET,
	VIDEO_GAP,
	VIDEO_HEAD,
	VIDEO_PAD,
} from './constants'

/** Pillen, die gemeinsam in einer Box (frame-lokal) liegen. */
export interface PillGroup {
	key: string
	box: Box
	/** Eine Pille je Feld; ein Feld hat einen Link oder mehrere aus demselben Miro-Textfeld (`ContentLink.feld`). */
	felder: ContentLink[][]
	/** Reihe (fuss/unter) mit mehreren Pillen oder eine Pille genau in ihrer Box. */
	kind: 'row' | 'box'
	/** Schriftgröße in Board-Einheiten. */
	fontSize: number
	/** Zeilen der Beschriftung (nur Box-Pillen brechen um). */
	lines: number
}

export interface DocCard {
	doc: ContentDoc
	/** Frame-lokal. */
	box: Box
}

export interface PlacedElement {
	element: ContentElement
	style: CSSProperties
	textStyle: CSSProperties
}

export interface Point {
	x: number
	y: number
}

/** Verbinder, frame-lokal zum Quell-Frame (dort gerendert). */
export interface PlacedConnector {
	key: string
	/** Linienzug bis zum Ansatz der Spitze. */
	points: Point[]
	/** Pfeilspitze (Dreieck), Spitze auf der Seitenmitte des Ziel-Frames. */
	head: Point[]
	color: string
	width: number
	label?: { text: string; at: Point; fontSize: number }
	/** Umschließt Linie, Spitze und Beschriftung. */
	box: Box
}

/** Video-Karte über dem Frame. */
export interface PlacedVideo {
	video: ContentVideo
	/** Frame-lokal (über dem Frame, also negatives y). */
	box: Box
	/** Bildfläche, lokal zur Karte. */
	screen: Box
	/** z. B. „Erklärvideo: Marktpositionierung · 3:20“. */
	titel: string
	/** z. B. „Zu den Folien „Marktpositionierung“, „Profil mit Unterbau“ und …“; leer ohne bekannte Titel. */
	unterzeile: string
}

/** Alles, was die Darstellung eines Frames braucht; einmal pro Manifest berechnet. */
export interface FrameLayout {
	frame: ContentFrame
	/** Folien-px → Board-Einheiten. */
	scale: number
	pills: PillGroup[]
	docs: DocCard[]
	elements: PlacedElement[]
	/** Verbinder, die von diesem Frame ausgehen. */
	connectors: PlacedConnector[]
	/** Erklärvideos über dem Frame. */
	videos: PlacedVideo[]
	/** Seite: Frame plus alles, was dazugehört. */
	extent: Box
}

export function slideScale(frame: Pick<ContentFrame, 'w' | 'slide'>): number {
	return frame.slide.width > 0 ? frame.w / frame.slide.width : 1
}

/** Geschätzte Zeichenbreite (em) der Pillen-Schrift und Innenabstand + Pfeil (em) einer Zeile. */
const CHAR_EM = 0.55
const PADDING_EM = 2.6

/**
 * Schrift für eine Pille in fester Box (Miro-Linkfeld): so groß wie möglich, bis zu drei Zeilen, damit lange
 * URLs nicht auf wenige Zeichen gekürzt werden. Grobe Schätzung über die Zeichenzahl.
 */
export function fitPillText(label: string, box: Box): { fontSize: number; lines: number } {
	let fit = { fontSize: box.h / 4, lines: 3 }
	for (let lines = 3; lines >= 1; lines--) {
		const fontSize = Math.min(box.h * 0.42, box.h / (lines * 1.2 + 0.4))
		const perLine = (box.w - PADDING_EM * fontSize) / (CHAR_EM * fontSize)
		if (perLine * lines >= label.length) fit = { fontSize, lines }
	}
	return { fontSize: Math.max(8, fit.fontSize), lines: fit.lines }
}

/** Trenner zwischen den Links eines Felds. */
export const FIELD_SEPARATOR = ' · '

/** Links nach Feld gruppiert, in der Reihenfolge ihres ersten Auftretens; ohne `feld` ist jeder Link ein Feld. */
export function groupFields(links: ContentLink[]): ContentLink[][] {
	const fields: ContentLink[][] = []
	const byField = new Map<string, ContentLink[]>()
	for (const link of links) {
		const known = link.feld === undefined ? undefined : byField.get(link.feld)
		if (known) {
			known.push(link)
			continue
		}
		const field = [link]
		fields.push(field)
		if (link.feld !== undefined) byField.set(link.feld, field)
	}
	return fields
}

/**
 * Link-Pillen: Links mit `box` liegen genau dort (Vorrang vor `lage`), ein Feld (gleiches `feld`) als eine Pille in
 * der Box seines ersten Links. Sonst als Reihe 'fuss' (im Frame unten) oder 'unter' (unter dem Frame); 'auf' ohne
 * Box fällt auf 'fuss' zurück. Auch in den Reihen bildet ein Feld eine Pille.
 */
export function pillGroups(frame: Pick<ContentFrame, 'w' | 'h' | 'slide' | 'links'>): PillGroup[] {
	const s = slideScale(frame)
	const groups: PillGroup[] = []
	const fuss: ContentLink[] = []
	const unter: ContentLink[] = []
	const boxed: ContentLink[] = []
	for (const link of frame.links) {
		if (link.box) boxed.push(link)
		else if (link.lage === 'unter') unter.push(link)
		else fuss.push(link)
	}
	groupFields(boxed).forEach((field, i) => {
		const box = field[0].box!
		const label = field.map((l) => l.label).join(FIELD_SEPARATOR)
		groups.push({
			key: `box-${i}`,
			box: { ...box },
			felder: [field],
			kind: 'box',
			...fitPillText(label, box),
		})
	})
	const h = PILL_HEIGHT * s
	const inset = PILL_INSET * s
	const fontSize = PILL_FONT * s
	if (fuss.length > 0) {
		groups.push({
			key: 'fuss',
			box: { x: inset, y: frame.h - inset - h, w: frame.w - 2 * inset, h },
			felder: groupFields(fuss),
			kind: 'row',
			fontSize,
			lines: 1,
		})
	}
	if (unter.length > 0) {
		groups.push({
			key: 'unter',
			box: { x: 0, y: frame.h + inset, w: frame.w, h },
			felder: groupFields(unter),
			kind: 'row',
			fontSize,
			lines: 1,
		})
	}
	return groups
}

/**
 * Kopiertext-Karten (auch Dateien zum Herunterladen, `art: 'datei'`): eine Reihe unter der Unterkante, bündig links
 * (`DOC_*` in constants.ts), in der Reihenfolge des Manifests. Kopiertexte, die als Box auf der Folie stehen (`anker`),
 * haben dort ihr Kopier-Symbol und keine Karte.
 */
export function docCards(frame: Pick<ContentFrame, 'w' | 'h' | 'kopiertexte'>): DocCard[] {
	const docs = frame.kopiertexte.filter((doc) => doc.anker === undefined)
	const room = (frame.w - (docs.length - 1) * DOC_GAP) / docs.length
	const scale = Math.min(DOC_MAX_SCALE, Math.max(1, room / DOC_WIDTH))
	const w = DOC_WIDTH * scale
	return docs.map((doc, i) => ({
		doc,
		box: { x: i * (w + DOC_GAP), y: frame.h + DOC_OFFSET_Y, w, h: DOC_HEIGHT * scale },
	}))
}

/** Name, unter dem der Browser eine Datei zum Herunterladen speichert: `dateiname`, sonst der Name aus der URL. */
export function dateiName(doc: Pick<ContentDoc, 'dateiname' | 'url'>): string {
	return doc.dateiname || (doc.url.split(/[?#]/)[0].split('/').pop() ?? '')
}

const DATEITYPEN: Record<string, string> = {
	csv: t('CSV file', 'CSV-Datei'),
	txt: t('Text file', 'Textdatei'),
	xlsx: t('Excel file', 'Excel-Datei'),
	pdf: t('PDF file', 'PDF-Datei'),
	json: t('JSON file', 'JSON-Datei'),
	md: t('Markdown file', 'Markdown-Datei'),
}

/** Endung ohne Punkt, klein geschrieben, z. B. 'csv'; leer ohne Endung. */
export function dateiEndung(name: string): string {
	const punkt = name.lastIndexOf('.')
	return punkt > 0 ? name.slice(punkt + 1).toLowerCase() : ''
}

/** Größe für Menschen: unter 1 MB in KB (aufgerundet, mindestens 1 KB), darüber MB mit einer Nachkommastelle. */
export function groesseText(bytes: number): string {
	if (bytes >= 1024 * 1024)
		return `${(bytes / 1024 / 1024).toFixed(1).replace('.', t('.', ','))} MB`
	return `${bytes > 0 ? Math.max(1, Math.ceil(bytes / 1024)) : 0} KB`
}

/** Unterzeile der Karte einer Datei zum Herunterladen, z. B. „CSV-Datei · 1 KB“ (ohne `bytes` nur der Typ). */
export function dateiUnterzeile(doc: Pick<ContentDoc, 'dateiname' | 'url' | 'bytes'>): string {
	const typ = DATEITYPEN[dateiEndung(dateiName(doc))] ?? t('File', 'Datei')
	return doc.bytes === undefined ? typ : `${typ} · ${groesseText(doc.bytes)}`
}

/** Sekunden als m:ss, z. B. 200,5 → „3:20“. */
export function dauerText(sekunden: number): string {
	const s = Math.max(0, Math.floor(sekunden))
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** „„A““, „„A“ und „B““, „„A“, „B“ und „C““. */
function aufzaehlung(namen: string[]): string {
	const q = namen.map((n) => t(`“${n}”`, `„${n}“`))
	return q.length <= 1
		? (q[0] ?? '')
		: `${q.slice(0, -1).join(', ')} ${t('and', 'und')} ${q[q.length - 1]}`
}

/**
 * Video-Karten über dem Frame: so breit wie der Frame, VIDEO_GAP über seiner Oberkante (dort steht sein Titel), mehrere
 * übereinander. `titelVon` nennt den Titel eines Folienordners (für die Zeile „Zu den Folien …“).
 */
export function videoCards(
	frame: Pick<ContentFrame, 'w' | 'videos'>,
	titelVon: (folie: string) => string | undefined = () => undefined,
): PlacedVideo[] {
	let unten = -VIDEO_GAP
	return (frame.videos ?? []).map((video) => {
		const innen = frame.w - 2 * VIDEO_PAD
		const bild = video.breite > 0 ? (innen * video.hoehe) / video.breite : (innen * 9) / 16
		const h = VIDEO_HEAD + bild + VIDEO_PAD
		const box = { x: 0, y: unten - h, w: frame.w, h }
		unten = box.y - VIDEO_PAD
		const kurz = video.titel.split(':')[0].trim() || video.titel
		const namen = video.folien.map(titelVon).filter((t): t is string => !!t)
		return {
			video,
			box,
			screen: { x: VIDEO_PAD, y: VIDEO_HEAD, w: innen, h: bild },
			titel: `${t('Explainer video', 'Erklärvideo')}: ${kurz} · ${dauerText(video.laenge)}`,
			unterzeile: namen.length
				? t(
						`For the ${namen.length === 1 ? 'slide' : 'slides'} ${aufzaehlung(namen)}`,
						`Zu den Folien ${aufzaehlung(namen)}`,
					)
				: '',
		}
	})
}

const SHAPES = new Set(['rectangle', 'round_rectangle', 'circle', 'ellipse'])

const JUSTIFY: Record<string, CSSProperties['justifyContent']> = {
	left: 'flex-start',
	center: 'center',
	right: 'flex-end',
}
const ALIGN: Record<string, CSSProperties['alignItems']> = {
	top: 'flex-start',
	middle: 'center',
	bottom: 'flex-end',
}

function num(value: string | undefined): number | undefined {
	if (value === undefined) return undefined
	const n = Number.parseFloat(value)
	return Number.isFinite(n) ? n : undefined
}

function paint(value: string | undefined): string | undefined {
	return value && value !== 'none' && value !== 'transparent' ? value : undefined
}

/**
 * Stil eines nativen Elements (frame-lokal positioniert) oder `null`, wenn es nicht dargestellt wird:
 * unbekannte Formen (Miro-Bilder ohne Datei, Verbinder, Widget-Stapel …), Bilder ohne `src` und Elemente ohne
 * Fläche. Ein Bild (`art: 'bild'`) füllt seine Box.
 */
export function placeElement(element: ContentElement): PlacedElement | null {
	const { box, art, form } = element
	if (box.w <= 0 || box.h <= 0) return null
	if (art === 'bild') {
		if (!element.src) return null
		return {
			element,
			style: { left: box.x, top: box.y, width: box.w, height: box.h },
			textStyle: {},
		}
	}
	if (art === 'form' && !(form && SHAPES.has(form))) return null
	if (art !== 'form' && art !== 'text') return null
	const stil = element.stil ?? {}
	const textAlign = stil.textAlign ?? (art === 'text' ? 'left' : 'center')
	const vertical = stil.textAlignVertical ?? (art === 'text' ? 'top' : 'middle')
	const style: CSSProperties = {
		left: box.x,
		top: box.y,
		width: box.w,
		height: box.h,
		justifyContent: JUSTIFY[textAlign] ?? 'center',
		alignItems: ALIGN[vertical] ?? 'center',
		color: stil.color ?? '#1d1c1a',
		fontSize: num(stil.fontSize) ?? 24,
		fontWeight: stil.fontWeight === 'bold' ? 700 : (num(stil.fontWeight) ?? 400),
	}
	if (art === 'form') {
		const fill = paint(stil.fill)
		const stroke = paint(stil.stroke)
		if (fill) style.background = fill
		if (stroke) {
			const dashed = stil.strokeDasharray && stil.strokeDasharray !== 'none'
			style.border = `${num(stil.strokeWidth) ?? 2}px ${dashed ? 'dashed' : 'solid'} ${stroke}`
		}
		if (form === 'circle' || form === 'ellipse') style.borderRadius = '50%'
		else if (form === 'round_rectangle') style.borderRadius = num(stil.borderRadius) ?? 20
		style.padding = '0.4em'
	}
	return { element, style, textStyle: { textAlign: textAlign as CSSProperties['textAlign'] } }
}

/** Schrift der Verbinder-Beschriftung und Länge der Pfeilspitze je Strichstärke, in Board-Einheiten. */
export const CONNECTOR_LABEL_FONT = 40
const HEAD_PER_WIDTH = 7

type FrameRect = Pick<ContentFrame, 'x' | 'y' | 'w' | 'h'>

const NORMALS: Record<FrameSeite, Point> = {
	oben: { x: 0, y: -1 },
	unten: { x: 0, y: 1 },
	links: { x: -1, y: 0 },
	rechts: { x: 1, y: 0 },
}

/** Mitte einer Seite des Frames, in Weltkoordinaten. */
export function sideMidpoint(frame: FrameRect, seite: FrameSeite): Point {
	const n = NORMALS[seite]
	return { x: frame.x + (frame.w * (1 + n.x)) / 2, y: frame.y + (frame.h * (1 + n.y)) / 2 }
}

/**
 * Linienzug zwischen zwei Seitenmitten. 'elbowed' (Miro) führt rechtwinklig: aus der Startseite heraus, bei zwei
 * gleich gerichteten Seiten mit dem Knick auf halbem Weg; sonst eine Gerade.
 */
export function connectorRoute(
	start: Point,
	von: FrameSeite,
	end: Point,
	nach: FrameSeite,
	shape: string | undefined,
): Point[] {
	if (shape !== 'elbowed') return [start, end]
	const startFlat = NORMALS[von].x !== 0
	const endFlat = NORMALS[nach].x !== 0
	let route: Point[]
	if (startFlat && endFlat) {
		const mx = (start.x + end.x) / 2
		route = [start, { x: mx, y: start.y }, { x: mx, y: end.y }, end]
	} else if (!startFlat && !endFlat) {
		const my = (start.y + end.y) / 2
		route = [start, { x: start.x, y: my }, { x: end.x, y: my }, end]
	} else if (startFlat) route = [start, { x: end.x, y: start.y }, end]
	else route = [start, { x: start.x, y: end.y }, end]
	return route.filter((p, i) => i === 0 || p.x !== route[i - 1].x || p.y !== route[i - 1].y)
}

/** Punkt auf halber Länge des Linienzugs. */
function midpointAlong(points: Point[]): Point {
	const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
	let rest = lengths.reduce((a, b) => a + b, 0) / 2
	for (let i = 0; i < lengths.length; i++) {
		if (rest <= lengths[i] && lengths[i] > 0) {
			const t = rest / lengths[i]
			const [a, b] = [points[i], points[i + 1]]
			return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
		}
		rest -= lengths[i]
	}
	return points[points.length - 1]
}

/** Verbinder zwischen zwei Frames, frame-lokal zum Quell-Frame `von`. */
export function placeConnector(
	v: ContentVerbinder,
	von: FrameRect,
	nach: FrameRect,
	key: string,
): PlacedConnector {
	const color = v.stil?.stroke ?? '#1d1c1a'
	const width = Number.parseFloat(v.stil?.strokeWidth ?? '') || 4
	const route = connectorRoute(
		sideMidpoint(von, v.von.seite),
		v.von.seite,
		sideMidpoint(nach, v.nach.seite),
		v.nach.seite,
		v.stil?.shape,
	).map((p) => ({ x: p.x - von.x, y: p.y - von.y }))
	const tip = route[route.length - 1]
	const prev = route[route.length - 2]
	const len = Math.hypot(tip.x - prev.x, tip.y - prev.y) || 1
	const [dx, dy] = [(tip.x - prev.x) / len, (tip.y - prev.y) / len]
	const headLength = Math.min(width * HEAD_PER_WIDTH, len)
	const half = headLength / 2
	const base = { x: tip.x - dx * headLength, y: tip.y - dy * headLength }
	const head = [
		tip,
		{ x: base.x - dy * half, y: base.y + dx * half },
		{ x: base.x + dy * half, y: base.y - dx * half },
	]
	const points = [...route.slice(0, -1), base]
	const placed: PlacedConnector = {
		key,
		points,
		head,
		color,
		width,
		box: { x: 0, y: 0, w: 0, h: 0 },
	}
	const boxes = [...route, ...head].map((p) => ({
		x: p.x - width,
		y: p.y - width,
		w: 2 * width,
		h: 2 * width,
	}))
	if (v.label) {
		const fontSize = CONNECTOR_LABEL_FONT
		const at = midpointAlong(route)
		placed.label = { text: v.label, at, fontSize }
		const w = (v.label.length * CHAR_EM + 1.6) * fontSize
		boxes.push({ x: at.x - w / 2, y: at.y - fontSize, w, h: 2 * fontSize })
	}
	placed.box = unionBoxes(boxes) as Box
	return placed
}

/** Layout eines Frames (Pillen, Karten, Elemente, Verbinder, Videos) und die Seiten-Box für das Culling. */
function layoutWith(
	frame: ContentFrame,
	connectors: PlacedConnector[],
	titelVon?: (folie: string) => string | undefined,
): FrameLayout {
	const pills = pillGroups(frame)
	const docs = docCards(frame)
	const elements = frame.elemente.map(placeElement).filter((e): e is PlacedElement => e !== null)
	const videos = videoCards(frame, titelVon)
	const local = [
		{ x: 0, y: 0, w: frame.w, h: frame.h },
		...pills.map((p) => p.box),
		...docs.map((d) => d.box),
		...elements.map((e) => e.element.box),
		...connectors.map((c) => c.box),
		...videos.map((v) => v.box),
	]
	const union = unionBoxes(local) as Box
	return {
		frame,
		scale: slideScale(frame),
		pills,
		docs,
		elements,
		connectors,
		videos,
		extent: { ...union, x: union.x + frame.x, y: union.y + frame.y },
	}
}

/**
 * Ziel beim Sprung auf eine Folie (Navigation, Pfeiltasten, Folienliste): der Frame samt seinen Kopiertext- und
 * Datei-Karten darunter, damit sie ganz im Bild stehen und man sie findet. Ohne Karten genau der Frame. Pillen,
 * Elemente, Verbinder und die Video-Karten darüber zählen nicht mit.
 */
export function navigationBox(layout: Pick<FrameLayout, 'frame' | 'docs' | 'videos'>): Box {
	const { frame } = layout
	// Nur die Kopiertext-Karten zählen. Die Video-Karte darüber ist fast so hoch wie die Folie: Mit ihr stünde die Folie
	// nach dem Sprung bei halbem Zoom und wäre nicht mehr lesbar. Wer das Video will, schiebt oder zoomt hin.
	const karten = layout.docs.map((d) => d.box)
	if (karten.length === 0) return { x: frame.x, y: frame.y, w: frame.w, h: frame.h }
	const u = unionBoxes([{ x: 0, y: 0, w: frame.w, h: frame.h }, ...karten]) as Box
	return { x: u.x + frame.x, y: u.y + frame.y, w: u.w, h: u.h }
}

/** Layout eines Frames ohne Verbinder (die kennt nur das Manifest, siehe `layoutFrames`). */
export function layoutFrame(frame: ContentFrame): FrameLayout {
	return layoutWith(frame, [])
}

/**
 * Layouts aller Frames des Manifests; jeder Verbinder hängt am Layout seines Quell-Frames. Verbinder zu
 * unbekannten Frames fallen weg.
 */
export function layoutFrames(
	manifest: Pick<BoardContentManifest, 'frames' | 'verbinder'>,
): FrameLayout[] {
	const byId = new Map(manifest.frames.map((f) => [f.id, f]))
	const byFolie = new Map(manifest.frames.map((f) => [f.folie, f.titel]))
	const titelVon = (folie: string) => byFolie.get(folie)
	const connectors = new Map<string, PlacedConnector[]>()
	;(manifest.verbinder ?? []).forEach((v, i) => {
		const von = byId.get(v.von.frameId)
		const nach = byId.get(v.nach.frameId)
		if (!von || !nach) return
		const placed = placeConnector(v, von, nach, `verbinder-${i}`)
		connectors.set(von.id, [...(connectors.get(von.id) ?? []), placed])
	})
	return manifest.frames.map((f) => layoutWith(f, connectors.get(f.id) ?? [], titelVon))
}

/**
 * Freier Platz (Board-Einheiten) über jedem Frame bis zum nächsten Inhalt darüber (anderer Frame samt Karten, Pillen
 * und Verbindern, eigene Video-Karten), der ihn waagrecht überlappt; dort steht sein Titel. `Infinity` = nichts darüber,
 * 0 = ein anderer Inhalt reicht bis an die Oberkante.
 */
export function roomAbove(layouts: readonly FrameLayout[]): Map<string, number> {
	const room = new Map<string, number>()
	for (const { frame, videos } of layouts) {
		let free = Infinity
		for (const { box } of videos ?? []) free = Math.min(free, Math.max(0, -(box.y + box.h)))
		for (const { frame: other, extent } of layouts) {
			if (other.id === frame.id || extent.y >= frame.y) continue
			if (extent.x >= frame.x + frame.w || extent.x + extent.w <= frame.x) continue
			free = Math.min(free, Math.max(0, frame.y - (extent.y + extent.h)))
		}
		room.set(frame.id, free)
	}
	return room
}

/**
 * Anzeigename einer Gruppe: der Name aus `namen` (Manifest `gruppenNamen`, dazu die Namen der Installation, siehe
 * content/gruppen-namen.ts), sonst der Schlüssel der Gruppe mit großem Anfangsbuchstaben ('basics' → 'Basics').
 * Die Engine kennt keine Gruppennamen eines bestimmten Kurses.
 */
export function gruppenName(gruppe: string, namen?: Readonly<Record<string, string>>): string {
	const eigener = namen?.[gruppe]
	if (eigener) return eigener
	return gruppe.charAt(0).toUpperCase() + gruppe.slice(1)
}

/** Nennt der Folientitel ihre Gruppe schon („Agenda Tag 1“ in Tag 1, aber nicht „Tag 10“ in Tag 1)? */
export function titelNenntGruppe(
	titel: string,
	gruppe: string,
	namen?: Readonly<Record<string, string>>,
): boolean {
	const name = gruppenName(gruppe, namen).toLowerCase()
	const text = titel.toLowerCase()
	for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
		const before = text.charAt(at - 1)
		const after = text.charAt(at + name.length)
		if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true
	}
	return false
}

/* Kopiertexte im Panel: Titelzeile und Markdown (Miro-Docs) */

/** Eine Zeile ohne Überschriften- und Fett-Auszeichnung, Leerraum zusammengezogen. */
function plainLine(line: string): string {
	let text = line.trim().replace(/^#{1,6}\s+/, '')
	const bold = /^(\*\*|__)(.*)\1$/.exec(text)
	if (bold) text = bold[2]
	return text.split(/\s+/).filter(Boolean).join(' ')
}

/**
 * Text ohne seine erste Zeile, wenn sie nur den Titel wiederholt (`# Titel` oder `**Titel**`, wie Miro-Docs
 * beginnen); Leerzeilen danach fallen mit weg. Sonst unverändert.
 */
export function withoutTitleLine(text: string, title: string): string {
	const lines = text.split(/\r?\n/)
	let i = 0
	while (i < lines.length && !lines[i].trim()) i++
	if (i === lines.length || plainLine(lines[i]) !== plainLine(title)) return text
	i++
	while (i < lines.length && !lines[i].trim()) i++
	return lines.slice(i).join('\n')
}

const HTML_ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
}

export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c])
}

const SAFE_URL = /^(https?:|mailto:)/i

function anchor(url: string, labelHtml: string): string {
	return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`
}

/** Fett (** und __) und kursiv (* und _, Unterstrich nur an Wortgrenzen) in bereits escaptem HTML. */
function emphasis(html: string): string {
	return html
		.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/gu, '<strong>$1</strong>')
		.replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, '<strong>$1</strong>')
		.replace(/(?<!\*)\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?!\*)/gu, '<em>$1</em>')
		.replace(/(?<![\p{L}\p{N}_])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}_])/gu, '<em>$1</em>')
}

/**
 * Eine Zeile: Escapes (\*), Links [Text](URL) und nackte http(s)-Adressen, dann fett/kursiv. Alles andere wird
 * escaped; Links nur mit http(s) oder mailto, sonst bleiben sie Text.
 */
function inline(text: string): string {
	// Fertiges HTML wartet hinter Platzhaltern \uE000<n>\uE000 (privater Bereich, aus dem Text entfernt).
	const parts: string[] = []
	const keep = (html: string) => `\uE000${parts.push(html) - 1}\uE000`
	let t = text.replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, (_, c: string) => keep(escapeHtml(c)))
	t = t.replace(/\[([^\]\n]+)\]\(([^()\s]+)\)/g, (all, label: string, url: string) =>
		SAFE_URL.test(url) ? keep(anchor(url, emphasis(escapeHtml(label)))) : all,
	)
	t = t.replace(/https?:\/\/[^\s<>"'\uE000]+[^\s<>"'\uE000.,;:!?)\]]/g, (url) =>
		keep(anchor(url, escapeHtml(url))),
	)
	t = emphasis(escapeHtml(t))
	// Platzhalter können verschachtelt sein (Escape im Link-Text), daher mehrmals.
	for (let tiefe = 0; tiefe < 3 && t.includes('\uE000'); tiefe++) {
		t = t.replace(/\uE000(\d+)\uE000/g, (_, i: string) => parts[Number(i)] ?? '')
	}
	return t
}

interface MdList {
	tag: 'ul' | 'ol'
	start: number
	items: string[][]
}

/**
 * Minimales Markdown für die Miro-Docs: Überschriften (# → h3 …), Absätze (Zeilenumbrüche bleiben), Listen
 * (-, *, +, 1.), Zitate (>), fett, kursiv, Links. Der Text wird vollständig escaped; nur diese Auszeichnungen
 * erzeugen HTML.
 */
export function markdownHtml(text: string): string {
	const out: string[] = []
	let para: string[] = []
	let quote: string[] = []
	let list: MdList | null = null
	const flush = () => {
		if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`)
		if (quote.length) out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`)
		if (list) {
			const start = list.tag === 'ol' && list.start !== 1 ? ` start="${list.start}"` : ''
			const items = list.items.map((item) => `<li>${item.map(inline).join('<br>')}</li>`)
			out.push(`<${list.tag}${start}>${items.join('')}</${list.tag}>`)
		}
		para = []
		quote = []
		list = null
	}
	for (const raw of text.replace(/\uE000/g, '').split(/\r?\n/)) {
		const line = raw.trimEnd()
		if (!line.trim()) {
			flush()
			continue
		}
		const heading = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?$/.exec(line)
		if (heading) {
			flush()
			const level = Math.min(6, heading[1].length + 2)
			out.push(`<h${level}>${inline(heading[2])}</h${level}>`)
			continue
		}
		const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
		const number = /^\s*(\d{1,9})[.)]\s+(.*)$/.exec(line)
		if (bullet || number) {
			const tag = bullet ? 'ul' : 'ol'
			if (!list || list.tag !== tag) {
				flush()
				list = { tag, start: number ? Number(number[1]) : 1, items: [] }
			}
			list.items.push([bullet ? bullet[1] : number![2]])
			continue
		}
		const zitat = /^\s*>\s?(.*)$/.exec(line)
		if (zitat) {
			if (!quote.length) flush()
			quote.push(zitat[1])
			continue
		}
		if (list) {
			list.items[list.items.length - 1].push(line.trim())
			continue
		}
		if (quote.length) flush()
		para.push(line.trim())
	}
	flush()
	return out.join('\n')
}
