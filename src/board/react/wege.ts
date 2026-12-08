import { unionBoxes } from '../core'
import type { Box } from '../core'
import type { BoardContentManifest, ContentFrame, ContentSpur } from '../content/types'

/**
 * Zwei Wege auf dem Board: Folgen von Paarfolien (oben ein Weg, darunter der andere, `manifest.wege`) bekommen
 * Pfeile. An der Weiche gehen von der Folie davor zwei Pfeile aus, einer zur ersten oberen, einer zur ersten unteren
 * Folie, jeder mit dem Namen seines Wegs in dessen Farbe. Zwischen den Paaren läuft jede Spur mit kleinen Pfeilen
 * weiter, nach dem letzten Paar führen zwei Pfeile zur nächsten gemeinsamen Folie. Den Platz dafür schafft das
 * Layout der Quelle (`tools/kursboard_layout.py`, WEICHE_X und ZUSAMMEN_X).
 *
 * Strich, Pfeilspitzen und Beschriftung haben eine feste Größe auf dem Bildschirm (`STRICH_PX`, `SCHILD_PX`), damit
 * man die Weiche schon in der Übersicht erkennt und sie nah herangezoomt nicht klobig wird. Die Beschriftung wird nur
 * so groß, wie die Lücke vor dem ersten Paar erlaubt. Alles hier ist reine Geometrie in Board-Einheiten.
 */

type Rect = Pick<ContentFrame, 'x' | 'y' | 'w' | 'h'>

export interface Point {
	x: number
	y: number
}

/** Eine Spur, aufgelöst: Rechtecke ihrer Folien in Reihenfolge, Name und Farben des Wegs. */
export interface Spur {
	frames: Rect[]
	weg?: string
	farbe: string
	schrift: string
}

/** Eine Folge von Paarfolien mit Folie davor (Weiche) und danach (Zusammenführung), soweit vorhanden. */
export interface Folge {
	key: string
	vor?: Rect
	nach?: Rect
	oben: Spur
	unten: Spur
}

export type PfeilArt = 'weiche' | 'spur' | 'zusammen'

export interface WegPfeil {
	key: string
	art: PfeilArt
	/** SVG-Pfad der Linie (Ecken gerundet) bis zum Ansatz der Spitze. */
	d: string
	/** Pfeilspitze (Dreieck), die erste Ecke liegt auf der Kante der Zielfolie. */
	spitze: Point[]
	farbe: string
	/** Strichstärke in Board-Einheiten. */
	strich: number
	/** Linienzug ohne Rundung, Spitze eingeschlossen (für Tests und die Box). */
	route: Point[]
}

/** Beschriftung eines Pfeils an der Weiche: Pille in der Farbe des Wegs, mittig auf der Linie. */
export interface WegSchild {
	key: string
	text: string
	/** Mittelpunkt. */
	at: Point
	/** Schriftgröße in Board-Einheiten. */
	fontSize: number
	farbe: string
	schrift: string
	/** Geschätzte Box der Pille. */
	box: Box
}

export interface FolgenBild {
	key: string
	pfeile: WegPfeil[]
	schilder: WegSchild[]
	/** Umschließt alle Pfeile (nicht die Schilder, die liegen als HTML darüber). */
	box: Box
}

/** Ersatzfarben, wenn die Spur keine Wegmarke hat. */
export const ERSATZ = {
	oben: { farbe: '#87cdcb', schrift: '#212121' },
	unten: { farbe: '#212121', schrift: '#ffffff' },
} as const

/** Strichstärke auf dem Bildschirm (px) und Grenzen in Board-Einheiten. */
export const STRICH_PX = 3
const STRICH_MIN = 1.5
const STRICH_MAX = 90
/** Länge und halbe Breite der Pfeilspitze je Strichstärke; höchstens die Hälfte des letzten Stücks. */
export const SPITZE_LANG = 4.2
const SPITZE_HALB = 1.9
/** Radius der Ecken (Board-Einheiten). */
export const RADIUS = 280
/** Waagrechtes Stück, bevor die untere Spur an der Weiche abbiegt (und bevor sie in die Zielfolie einbiegt). */
export const KNICK = 2 * RADIUS
/** Abstand der unteren Spur unter der oberen an der Folie davor und danach (Board-Einheiten). */
export const VERSATZ = 320
/** Schrift der Beschriftung auf dem Bildschirm (px). */
export const SCHILD_PX = 13
/** Geschätzte Breite je Zeichen (DIN fett) und Innenabstand links plus rechts, in em; Höhe der Pille in em. */
const ZEICHEN_EM = 0.52
const RAND_EM = 1.9
const HOEHE_EM = 1.7

export function strichStaerke(zoom: number): number {
	return Math.min(STRICH_MAX, Math.max(STRICH_MIN, STRICH_PX / zoom))
}

/** Geschätzte Breite der Pille in em. */
export function schildEm(text: string): number {
	return text.length * ZEICHEN_EM + RAND_EM
}

/**
 * Folgen aus dem Manifest mit den Rechtecken ihrer Folien. Eine Folge mit unbekanntem Frame oder ungleich langen
 * Spuren fällt weg.
 */
export function folgenAusManifest(
	manifest: Pick<BoardContentManifest, 'frames' | 'wege'>,
): Folge[] {
	const byId = new Map(manifest.frames.map((f) => [f.id, f]))
	const folgen: Folge[] = []
	for (const [i, w] of (manifest.wege ?? []).entries()) {
		const oben = w.oben.frames.map((id) => byId.get(id))
		const unten = w.unten.frames.map((id) => byId.get(id))
		const vor = w.vor === undefined ? undefined : byId.get(w.vor)
		const nach = w.nach === undefined ? undefined : byId.get(w.nach)
		const fehlt =
			[...oben, ...unten].some((f) => !f) ||
			(w.vor !== undefined && !vor) ||
			(w.nach !== undefined && !nach)
		if (fehlt || oben.length === 0 || oben.length !== unten.length) continue
		const spur = (s: ContentSpur, frames: Rect[], lage: 'oben' | 'unten'): Spur => ({
			frames,
			...(s.weg ? { weg: s.weg } : {}),
			farbe: s.farbe ?? ERSATZ[lage].farbe,
			schrift: s.schrift ?? ERSATZ[lage].schrift,
		})
		folgen.push({
			key: `weg-${i}`,
			...(vor ? { vor } : {}),
			...(nach ? { nach } : {}),
			oben: spur(w.oben, oben as Rect[], 'oben'),
			unten: spur(w.unten, unten as Rect[], 'unten'),
		})
	}
	return folgen
}

const rechts = (r: Rect) => r.x + r.w
const mitteY = (r: Rect) => r.y + r.h / 2
const abstand = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
const richtung = (a: Point, b: Point): Point => {
	const l = abstand(a, b) || 1
	return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}
const r1 = (n: number) => Math.round(n * 10) / 10

/** Mitte der gemeinsamen Höhe zweier Folien nebeneinander, ohne gemeinsame Höhe null. */
function gemeinsameMitte(a: Rect, b: Rect): number | null {
	const oben = Math.max(a.y, b.y)
	const unten = Math.min(a.y + a.h, b.y + b.h)
	return unten > oben ? (oben + unten) / 2 : null
}

/** Rechts aus `a`, links in `b`: gerade bei gemeinsamer Höhe, sonst mit zwei Knicken auf halbem Weg. */
function nebeneinander(a: Rect, b: Rect): Point[] {
	const [x0, x1] = [rechts(a), b.x]
	const y = gemeinsameMitte(a, b)
	if (y !== null)
		return [
			{ x: x0, y },
			{ x: x1, y },
		]
	const mx = (x0 + x1) / 2
	return [
		{ x: x0, y: mitteY(a) },
		{ x: mx, y: mitteY(a) },
		{ x: mx, y: mitteY(b) },
		{ x: x1, y: mitteY(b) },
	]
}

/** SVG-Pfad durch die Punkte, Ecken mit `radius` gerundet (höchstens die halbe Länge eines inneren Stücks). */
export function rundweg(punkte: Point[], radius: number): string {
	if (punkte.length === 0) return ''
	const n = punkte.length
	let d = `M${r1(punkte[0].x)} ${r1(punkte[0].y)}`
	for (let i = 1; i < n - 1; i++) {
		const [a, b, c] = [punkte[i - 1], punkte[i], punkte[i + 1]]
		const vorher = abstand(a, b) / (i === 1 ? 1 : 2)
		const nachher = abstand(b, c) / (i === n - 2 ? 1 : 2)
		const r = Math.min(radius, vorher, nachher)
		const [u, v] = [richtung(a, b), richtung(b, c)]
		d += ` L${r1(b.x - u.x * r)} ${r1(b.y - u.y * r)} Q${r1(b.x)} ${r1(b.y)} ${r1(b.x + v.x * r)} ${r1(b.y + v.y * r)}`
	}
	if (n > 1) d += ` L${r1(punkte[n - 1].x)} ${r1(punkte[n - 1].y)}`
	return d
}

function spitzenLaenge(route: Point[], strich: number): number {
	return Math.min(
		SPITZE_LANG * strich,
		abstand(route[route.length - 2], route[route.length - 1]) / 2,
	)
}

/** Pfeil auf dem Linienzug: Die Linie endet am Ansatz der Spitze, die Spitze auf dem letzten Punkt. */
function pfeil(
	key: string,
	art: PfeilArt,
	route: Point[],
	farbe: string,
	strich: number,
): WegPfeil {
	const tip = route[route.length - 1]
	const u = richtung(route[route.length - 2], tip)
	const lang = spitzenLaenge(route, strich)
	const halb = (lang * SPITZE_HALB) / SPITZE_LANG
	const ansatz = { x: tip.x - u.x * lang, y: tip.y - u.y * lang }
	return {
		key,
		art,
		d: rundweg([...route.slice(0, -1), ansatz], RADIUS),
		spitze: [
			tip,
			{ x: ansatz.x - u.y * halb, y: ansatz.y + u.x * halb },
			{ x: ansatz.x + u.y * halb, y: ansatz.y - u.x * halb },
		],
		farbe,
		strich,
		route,
	}
}

function schild(key: string, text: string, at: Point, fontSize: number, spur: Spur): WegSchild {
	const w = schildEm(text) * fontSize
	const h = HOEHE_EM * fontSize
	return {
		key,
		text,
		at,
		fontSize,
		farbe: spur.farbe,
		schrift: spur.schrift,
		box: { x: at.x - w / 2, y: at.y - h / 2, w, h },
	}
}

/**
 * Pfeile und Beschriftungen einer Folge für eine Zoomstufe (`zoom` = Bildschirm-Pixel je Board-Einheit). Die
 * Spitzen treffen die Kante der Zielfolie, die Linien laufen nur durch die Lücken zwischen den Folien.
 */
export function folgenBild(folge: Folge, zoom: number): FolgenBild {
	const strich = strichStaerke(zoom)
	const { vor, nach, oben, unten } = folge
	const pfeile: WegPfeil[] = []
	const schilder: WegSchild[] = []

	if (vor) {
		const [t1, b1] = [oben.frames[0], unten.frames[0]]
		const blau = nebeneinander(vor, t1)
		const xL = rechts(vor)
		// Die untere Spur verlässt die Folie davor knapp unter der oberen und biegt gleich nach unten ab.
		const yS = Math.min(blau[0].y + VERSATZ, vor.y + vor.h - RADIUS)
		const xV = Math.min(xL + KNICK, (xL + b1.x) / 2)
		const yB = mitteY(b1)
		const dunkel = [
			{ x: xL, y: yS },
			{ x: xV, y: yS },
			{ x: xV, y: yB },
			{ x: b1.x, y: yB },
		]
		const pOben = pfeil(`${folge.key}-weiche-oben`, 'weiche', blau, oben.farbe, strich)
		const pUnten = pfeil(`${folge.key}-weiche-unten`, 'weiche', dunkel, unten.farbe, strich)
		pfeile.push(pOben, pUnten)

		// Beide Schilder übereinander und gleich groß auf dem gemeinsamen freien Stück ihrer Linien (rechts vom Knick
		// der unteren Spur, links der Spitzen), möglichst mittig in der Lücke.
		const rand = Math.max(120, 2 * strich)
		const blauGerade = blau.length === 2
		const lo = Math.max(blauGerade ? xL : -Infinity, xV + RADIUS) + rand
		const hi =
			Math.min(t1.x - spitzenLaenge(blau, strich), b1.x - spitzenLaenge(dunkel, strich)) - rand
		const texte = [oben.weg, unten.weg].filter((t): t is string => !!t)
		if (texte.length && hi > lo) {
			const em = Math.max(...texte.map(schildEm))
			const fontSize = Math.min(SCHILD_PX / zoom, (hi - lo) / em)
			const halb = (em * fontSize) / 2
			const cx = Math.min(Math.max((xL + t1.x) / 2, lo + halb), hi - halb)
			if (oben.weg && blauGerade)
				schilder.push(
					schild(`${folge.key}-schild-oben`, oben.weg, { x: cx, y: blau[0].y }, fontSize, oben),
				)
			if (unten.weg)
				schilder.push(
					schild(`${folge.key}-schild-unten`, unten.weg, { x: cx, y: yB }, fontSize, unten),
				)
		}
	}

	for (const [lage, spur] of [
		['oben', oben],
		['unten', unten],
	] as const) {
		for (let i = 0; i + 1 < spur.frames.length; i++) {
			const route = nebeneinander(spur.frames[i], spur.frames[i + 1])
			pfeile.push(pfeil(`${folge.key}-spur-${lage}-${i}`, 'spur', route, spur.farbe, strich))
		}
	}

	if (nach) {
		const [tn, bn] = [oben.frames[oben.frames.length - 1], unten.frames[unten.frames.length - 1]]
		const blau = nebeneinander(tn, nach)
		const xR = nach.x
		// Die untere Spur steigt kurz vor der Folie danach auf und kommt knapp unter der oberen an.
		const yE = Math.min(blau[blau.length - 1].y + VERSATZ, nach.y + nach.h - RADIUS)
		const xV = Math.max(xR - KNICK, (rechts(bn) + xR) / 2)
		const yB = mitteY(bn)
		const dunkel = [
			{ x: rechts(bn), y: yB },
			{ x: xV, y: yB },
			{ x: xV, y: yE },
			{ x: xR, y: yE },
		]
		pfeile.push(
			pfeil(`${folge.key}-zusammen-oben`, 'zusammen', blau, oben.farbe, strich),
			pfeil(`${folge.key}-zusammen-unten`, 'zusammen', dunkel, unten.farbe, strich),
		)
	}

	const pad = SPITZE_HALB * strich + strich
	const box = (unionBoxes(
		pfeile
			.flatMap((p) => [...p.route, ...p.spitze])
			.map((p) => ({ x: p.x - pad, y: p.y - pad, w: 2 * pad, h: 2 * pad })),
	) ?? { x: 0, y: 0, w: 0, h: 0 }) as Box
	return { key: folge.key, pfeile, schilder, box }
}
