// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardContentManifest, ContentFrame, ContentVideo, ContentWeg } from '../content/types'
import type { Box } from '../core'
import { BoardCanvas } from './BoardCanvas'
import { BoardEditorProvider } from './editor/context'
import { setup } from './editor/test-utils'
import { DOC_HEIGHT } from './constants'
import { layoutFrames, navigationBox } from './layout'
import {
	ERSATZ,
	RADIUS,
	SCHILD_PX,
	STRICH_PX,
	VERSATZ,
	folgenAusManifest,
	folgenBild,
	rundweg,
	strichStaerke,
	type Point,
	type WegPfeil,
} from './wege'
import { WegeLayer } from './WegeLayer'

/* Tag 1 eines Moduls mit zwei Wegen: 12 Folien vor der Weiche, vier Paare, 17 danach. */
const W = 3200
const H = 2400
const BLAU = '#659df2'

function frame(
	slug: string,
	x: number,
	y: number,
	extra: Partial<ContentFrame> = {},
): ContentFrame {
	return {
		id: `frame:${slug}`,
		miroFrameId: slug,
		folie: `tag01/${slug}`,
		slug: `tag01-${slug}`,
		gruppe: 'tag01',
		titel: `Folie ${slug}`,
		x,
		y,
		w: W,
		h: H,
		slide: { html: `/s/${slug}.html`, thumb: `/t/${slug}.webp`, width: 1200, height: 900 },
		links: [],
		kopiertexte: [],
		elemente: [],
		...extra,
	}
}

const doc = (slug: string) => [
	{ titel: `Prompt ${slug}`, url: `/d/${slug}.txt`, herkunft: 'quelle' as const },
]
const VIDEO: ContentVideo = {
	baustein: '03-x',
	titel: 'Video: Test',
	laenge: 100,
	video: '/v.mp4',
	poster: '/v.webp',
	untertitel: '/v.vtt',
	breite: 1920,
	hoehe: 1080,
	folien: ['tag01/13a'],
}

const X12 = 42000
const X13 = X12 + 3500 + 3100
const XN = X13 + 3 * 3500 + 3500 + 1200
const FRAMES: ContentFrame[] = [
	frame('11a', X12 - 3500, 0, { kopiertexte: doc('11a') }),
	frame('12', X12, 0, { kopiertexte: doc('12') }),
	frame('13', X13, 0, { kopiertexte: doc('13') }),
	// Video-Karte über der ersten unteren Folie, Kopiertexte unter den letzten beiden: nichts davon darf ein Pfeil treffen.
	frame('13a', X13, 5600, { videos: [VIDEO] }),
	frame('13b', X13 + 3500, 0),
	frame('13c', X13 + 3500, 5600),
	frame('14', X13 + 7000, 0),
	frame('14a', X13 + 7000, 5600),
	frame('15', X13 + 10500, 0, { kopiertexte: doc('15') }),
	frame('16', X13 + 10500, 5600, { kopiertexte: doc('16') }),
	frame('17', XN, 0),
]
const WEG: ContentWeg = {
	vor: 'frame:12',
	nach: 'frame:17',
	oben: {
		frames: ['frame:13', 'frame:13b', 'frame:14', 'frame:15'],
		weg: 'Weg Festanstellung',
		farbe: BLAU,
		schrift: '#212121',
	},
	unten: {
		frames: ['frame:13a', 'frame:13c', 'frame:14a', 'frame:16'],
		weg: 'Weg Selbstständig',
		farbe: '#212121',
		schrift: '#fff',
	},
}
const MANIFEST: BoardContentManifest = {
	version: 1,
	modul: 'trail',
	quelle: {
		repo: 'x',
		commit: '0',
		boardAbgeglichenAm: '2026-11-19',
		importiertAm: '2026-11-19T00:00:00Z',
	},
	page: { id: 'page:trail', name: 'Trail' },
	frames: FRAMES,
	wege: [WEG],
}
const byId = (id: string) => FRAMES.find((f) => f.id === `frame:${id}`)!
const mitteY = (f: ContentFrame) => f.y + f.h / 2

/** Boxen der gezeichneten Linie (bis zum Ansatz der Spitze), quer zur Richtung um die halbe Strichstärke breiter. */
function stueckBoxen(p: WegPfeil): Box[] {
	const [, l, r] = p.spitze
	const linie = [...p.route.slice(0, -1), { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 }]
	const h = p.strich / 2
	return linie.slice(1).map((b, i) => {
		const a = linie[i]
		const [qx, qy] = [a.y === b.y ? 0 : h, a.x === b.x ? 0 : h]
		return {
			x: Math.min(a.x, b.x) - qx,
			y: Math.min(a.y, b.y) - qy,
			w: Math.abs(b.x - a.x) + 2 * qx,
			h: Math.abs(b.y - a.y) + 2 * qy,
		}
	})
}
/** Echte Überlappung (Berühren an der Kante zählt nicht). */
const ueberlappt = (a: Box, b: Box) =>
	a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5

describe('folgenAusManifest', () => {
	it('löst die Frames auf und nimmt Ersatzfarben, wenn die Wegmarke fehlt', () => {
		const ohneMarke: ContentWeg = {
			oben: { frames: ['frame:13'] },
			unten: { frames: ['frame:13a'] },
		}
		const [a, b] = folgenAusManifest({ frames: FRAMES, wege: [WEG, ohneMarke] })
		expect(a.vor).toBe(byId('12'))
		expect(a.nach).toBe(byId('17'))
		expect(a.oben.frames.map((f) => (f as ContentFrame).id)).toEqual(WEG.oben.frames)
		expect([a.oben.weg, a.oben.farbe, a.unten.schrift]).toEqual([
			'Weg Festanstellung',
			BLAU,
			'#fff',
		])
		expect(b.vor).toBeUndefined()
		expect(b.oben.weg).toBeUndefined()
		expect([b.oben.farbe, b.unten.farbe]).toEqual([ERSATZ.oben.farbe, ERSATZ.unten.farbe])
	})

	it('lässt Folgen mit unbekannten Frames oder ungleich langen Spuren weg', () => {
		const wege: ContentWeg[] = [
			{ ...WEG, vor: 'frame:gibt-es-nicht' },
			{ ...WEG, unten: { frames: ['frame:13a'] } },
			{ oben: { frames: [] }, unten: { frames: [] } },
		]
		expect(folgenAusManifest({ frames: FRAMES, wege })).toEqual([])
		expect(folgenAusManifest({ frames: FRAMES })).toEqual([])
	})
})

describe('folgenBild: Weiche, Spuren, Zusammenführung', () => {
	const [folge] = folgenAusManifest(MANIFEST)
	const zoom = 0.065
	const bild = folgenBild(folge, zoom)
	const pfeil = (key: string) => bild.pfeile.find((p) => p.key === `weg-0-${key}`)!
	const spitze = (p: WegPfeil) => p.spitze[0]

	it('zwei Pfeile von der Folie davor: gerade zur oberen, mit Knick zur unteren, Spitzen auf der linken Kante', () => {
		const oben = pfeil('weiche-oben')
		const unten = pfeil('weiche-unten')
		const [f12, f13, f13a] = [byId('12'), byId('13'), byId('13a')]
		expect(oben.route).toEqual([
			{ x: X12 + W, y: mitteY(f12) },
			{ x: X13, y: mitteY(f13) },
		])
		expect(spitze(oben)).toEqual({ x: f13.x, y: mitteY(f13) })
		expect(unten.route[0]).toEqual({ x: X12 + W, y: mitteY(f12) + VERSATZ })
		expect(spitze(unten)).toEqual({ x: f13a.x, y: mitteY(f13a) })
		expect(unten.route.every((p) => p.x >= X12 + W && p.x <= X13)).toBe(true)
		expect([oben.farbe, unten.farbe]).toEqual([BLAU, '#212121'])
	})

	it('zwischen den Paaren läuft jede Spur mit kleinen Pfeilen in ihrer Farbe weiter', () => {
		const spur = bild.pfeile.filter((p) => p.art === 'spur')
		expect(spur.map((p) => p.key)).toEqual([
			'weg-0-spur-oben-0',
			'weg-0-spur-oben-1',
			'weg-0-spur-oben-2',
			'weg-0-spur-unten-0',
			'weg-0-spur-unten-1',
			'weg-0-spur-unten-2',
		])
		const erste = spur[3]
		expect(erste.route).toEqual([
			{ x: X13 + W, y: mitteY(byId('13a')) },
			{ x: X13 + 3500, y: mitteY(byId('13c')) },
		])
		expect(erste.farbe).toBe('#212121')
	})

	it('zwei Pfeile zur nächsten gemeinsamen Folie, unten knapp unter oben', () => {
		const oben = pfeil('zusammen-oben')
		const unten = pfeil('zusammen-unten')
		const f17 = byId('17')
		expect(spitze(oben)).toEqual({ x: f17.x, y: mitteY(f17) })
		expect(spitze(unten)).toEqual({ x: f17.x, y: mitteY(f17) + VERSATZ })
		expect(unten.route[0]).toEqual({ x: byId('16').x + W, y: mitteY(byId('16')) })
	})

	it('beschriftet die Weiche mit den Namen der Wege, in deren Farben, übereinander und gleich groß', () => {
		expect(bild.schilder.map((s) => [s.text, s.farbe, s.schrift])).toEqual([
			['Weg Festanstellung', BLAU, '#212121'],
			['Weg Selbstständig', '#212121', '#fff'],
		])
		const [a, b] = bild.schilder
		expect(a.at.x).toBe(b.at.x)
		expect(a.fontSize).toBe(b.fontSize)
		expect(a.at.y).toBe(mitteY(byId('12')))
		expect(b.at.y).toBe(mitteY(byId('13a')))
	})

	it('nichts überlappt: keine Linie, Spitze oder Beschriftung auf Folien, Kopiertext- oder Video-Karten', () => {
		for (const z of [0.03, 0.05, 0.065, 0.1, 0.3, 1]) {
			const b = folgenBild(folge, z)
			const hindernisse: Box[] = layoutFrames(MANIFEST).flatMap((l) => [
				{ x: l.frame.x, y: l.frame.y, w: l.frame.w, h: l.frame.h },
				...l.docs.map((d) => ({ ...d.box, x: d.box.x + l.frame.x, y: d.box.y + l.frame.y })),
				...l.videos.map((v) => ({ ...v.box, x: v.box.x + l.frame.x, y: v.box.y + l.frame.y })),
			])
			expect(hindernisse.some((h) => h.h > DOC_HEIGHT && h.h < 1000)).toBe(true) // Kopiertext-Karten sind dabei
			for (const p of b.pfeile) {
				for (const s of stueckBoxen(p)) {
					for (const h of hindernisse)
						expect(ueberlappt(s, h), `${p.key} bei Zoom ${z}`).toBe(false)
				}
				const spitzenBox = boxUm(p.spitze)
				for (const h of hindernisse)
					expect(ueberlappt(spitzenBox, h), `Spitze ${p.key}`).toBe(false)
			}
			expect(b.schilder).toHaveLength(2)
			for (const s of b.schilder) {
				for (const h of hindernisse)
					expect(ueberlappt(s.box, h), `${s.text} bei Zoom ${z}`).toBe(false)
				// Die Beschriftung liegt nur auf ihrer eigenen Linie, nicht auf einem anderen Pfeil.
				for (const p of b.pfeile.filter((q) => q.farbe !== s.farbe || q.art !== 'weiche'))
					for (const st of stueckBoxen(p))
						expect(ueberlappt(s.box, st), `${s.text} auf ${p.key}`).toBe(false)
			}
		}
	})

	it('Strich und Schrift bleiben auf dem Bildschirm gleich groß; in der Übersicht begrenzt die Lücke die Schrift', () => {
		expect(strichStaerke(0.3)).toBeCloseTo(STRICH_PX / 0.3)
		expect(strichStaerke(1)).toBe(STRICH_PX)
		expect(folgenBild(folge, 0.3).schilder[0].fontSize).toBeCloseTo(SCHILD_PX / 0.3)
		expect(folgenBild(folge, 0.1).schilder[0].fontSize).toBeCloseTo(SCHILD_PX / 0.1)
		const uebersicht = folgenBild(folge, 0.05).schilder[0]
		expect(uebersicht.fontSize).toBeLessThan(SCHILD_PX / 0.05)
		// in der Übersicht von 12 bis 17 (Zoom um 6 %) noch mindestens 11 px Schrift
		expect(folgenBild(folge, 0.063).schilder[0].fontSize * 0.063).toBeGreaterThan(11)
		expect(uebersicht.box.x).toBeGreaterThan(X12 + W)
		expect(uebersicht.box.x + uebersicht.box.w).toBeLessThan(X13)
	})

	it('am Zeilenanfang keine Weiche und keine Beschriftung, am Zeilenende keine Zusammenführung', () => {
		const [nurSpur] = folgenAusManifest({
			frames: FRAMES,
			wege: [{ ...WEG, vor: undefined, nach: undefined }],
		})
		const b = folgenBild(nurSpur, zoom)
		expect(new Set(b.pfeile.map((p) => p.art))).toEqual(new Set(['spur']))
		expect(b.schilder).toEqual([])
		const [ohneNamen] = folgenAusManifest({
			frames: FRAMES,
			wege: [{ ...WEG, oben: { frames: WEG.oben.frames }, unten: { frames: WEG.unten.frames } }],
		})
		const c = folgenBild(ohneNamen, zoom)
		expect(c.pfeile.filter((p) => p.art === 'weiche')).toHaveLength(2)
		expect(c.schilder).toEqual([])
	})

	it('rundet die Ecken mit dem Radius, höchstens bis zur halben Länge eines inneren Stücks', () => {
		const d = rundweg(
			[
				{ x: 0, y: 0 },
				{ x: 1000, y: 0 },
				{ x: 1000, y: 300 },
				{ x: 2000, y: 300 },
			],
			RADIUS,
		)
		// das kurze Stück in der Mitte (300) lässt je Ecke nur 150 zu
		expect(d).toBe('M0 0 L850 0 Q1000 0 1000 150 L1000 150 Q1000 300 1150 300 L2000 300')
		expect(
			rundweg(
				[
					{ x: 0, y: 0 },
					{ x: 1000, y: 0 },
					{ x: 1000, y: 2000 },
				],
				RADIUS,
			),
		).toBe(`M0 0 L${1000 - RADIUS} 0 Q1000 0 1000 ${RADIUS} L1000 2000`)
	})
})

function boxUm(punkte: Point[]): Box {
	const xs = punkte.map((p) => p.x)
	const ys = punkte.map((p) => p.y)
	return {
		x: Math.min(...xs),
		y: Math.min(...ys),
		w: Math.max(...xs) - Math.min(...xs),
		h: Math.max(...ys) - Math.min(...ys),
	}
}

describe('WegeLayer und BoardCanvas', () => {
	beforeEach(() => {
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		)
	})
	afterEach(() => {
		cleanup()
		vi.unstubAllGlobals()
	})

	it('zeichnet je Folge ein SVG mit allen Pfeilen und die Beschriftung als Pillen in den Farben der Wege', () => {
		const { container } = render(<WegeLayer folgen={folgenAusManifest(MANIFEST)} zoom={0.1} />)
		const ebene = container.querySelector('.board-wege')!
		expect(ebene.getAttribute('aria-hidden')).toBe('true')
		expect(ebene.querySelectorAll('svg')).toHaveLength(1)
		expect(ebene.querySelectorAll('g[data-art="weiche"]')).toHaveLength(2)
		expect(ebene.querySelectorAll('g[data-art="spur"]')).toHaveLength(6)
		expect(ebene.querySelectorAll('g[data-art="zusammen"]')).toHaveLength(2)
		expect(ebene.querySelectorAll('path')).toHaveLength(10)
		const schilder = [...ebene.querySelectorAll<HTMLElement>('.board-weg-schild')]
		expect(schilder.map((s) => s.textContent)).toEqual(['Weg Festanstellung', 'Weg Selbstständig'])
		expect(schilder[0].style.background).toBe('rgb(101, 157, 242)')
		expect(schilder[1].style.color).toBe('rgb(255, 255, 255)')
		expect(schilder[0].style.fontSize).toBe(`${SCHILD_PX / 0.1}px`)
	})

	it('liegt in der Weltebene vor (also unter) den Folien; der Sprung auf eine Folie bleibt wie ohne Pfeile', () => {
		const { editor } = setup()
		editor.camera.viewport = { w: 1512, h: 806 }
		const layouts = layoutFrames(MANIFEST)
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<BoardCanvas
					layouts={layouts}
					editor={editor}
					onOpenDoc={() => {}}
					wege={folgenAusManifest(MANIFEST)}
				/>
			</BoardEditorProvider>,
		)
		const welt = container.querySelector('.board-world')!
		expect(welt.firstElementChild?.classList.contains('board-wege')).toBe(true)
		// Sprungziel aus den Layouts, die die Pfeile nicht kennen: Frame samt Kopiertext-Karten
		const l12 = layouts.find((l) => l.frame.id === 'frame:12')!
		expect(navigationBox(l12)).toEqual({
			x: X12,
			y: 0,
			w: W,
			h: l12.docs[0].box.y + l12.docs[0].box.h,
		})
		expect(navigationBox(layouts.find((l) => l.frame.id === 'frame:17')!)).toEqual({
			x: XN,
			y: 0,
			w: W,
			h: H,
		})
	})

	it('ohne Wege keine Ebene', () => {
		const { editor } = setup()
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<BoardCanvas
					layouts={layoutFrames(MANIFEST)}
					editor={editor}
					onOpenDoc={() => {}}
					wege={[]}
				/>
			</BoardEditorProvider>,
		)
		expect(container.querySelector('.board-wege')).toBeNull()
	})
})
