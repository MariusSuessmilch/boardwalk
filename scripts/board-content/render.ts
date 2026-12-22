/**
 * Rendern mit Playwright (Chromium): das Original folie.html über file:// und das Fragment im Shadow DOM einer
 * Prüfseite. Die Prüfseite und alles unter public/ liefert eine abgefangene Herkunft http://board.test aus, damit
 * die Adressen des Fragments (/board-content/…, /fonts-ofl/…) wie auf dem Board aufgelöst werden.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import sharp from 'sharp'
import { chooseFonts, fontFaceCss } from '../../src/board/content/schriften'
import type { ContentSchrift } from '../../src/board/content/types'
import type { Darstellung } from './bilder'
import { cutTexts, type CutText } from './cut-text'
import { measureSlide, type SlideMeasure } from './slide-quality'
import { applyDrawnAreas, type DrawnArea } from './drawn-areas'
import type { Mass, RoheMarke } from './marken'
import { readThemeFonts } from './schriften'

const HERKUNFT = 'http://board.test'
const VORSCHAU_BREITE = 480
/** Kleine Vorschau für die Übersicht (Frames unter rund 150 CSS-px): dekodiert ein Neuntel der großen. */
export const VORSCHAU_KLEIN_BREITE = 160
const VORSCHAU_QUALITAET = 80

const TYPEN: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.otf': 'font/otf',
	'.ttf': 'font/ttf',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
}

/**
 * Prüfseite: Host-Element mit Shadow Root, das Fragment per innerHTML hinein wie im Board. `schriften`: @font-face der
 * Schriften, die das Board in die Seite legt (Schriften des Moduls, sonst die des Installations-Themes, sonst die der
 * Engine; `Renderer.start`).
 */
export function pruefseite(fragment: string, mass: Mass, schriften = ''): string {
	const json = JSON.stringify(fragment).replace(/</g, '\\u003c')
	return `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><style>
${schriften}
html, body { margin: 0; padding: 0; overflow: hidden; }
#folie-host { display: block; width: ${mass.breite}px; height: ${mass.hoehe}px; }
</style></head><body><div id="folie-host"></div>
<script>document.getElementById('folie-host').attachShadow({ mode: 'open' }).innerHTML = ${json}</script>
</body></html>`
}

// Erzwingt das Layout (erst damit laden die Schriften), wartet auf Schriften und Bilder, meldet fehlende Schriften.
const BEREIT = `async () => {
	const host = document.getElementById('folie-host')
	const wurzel = host ? host.shadowRoot : document
	void document.documentElement.scrollHeight
	if (host) void host.getBoundingClientRect()
	await document.fonts.ready
	const bilder = [...wurzel.querySelectorAll('img')]
	await Promise.all(bilder.map((b) => b.complete ? null : new Promise((fertig) => { b.onload = b.onerror = fertig })))
	await new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig)))
	return [...document.fonts].filter((s) => s.status === 'error' || s.status === 'loading')
		.map((s) => 'Schrift ' + s.family.replace(/["']/g, '') + ' ' + s.weight)
}`

// Wie _MARKEN in folien_render.py des Werkzeugs der Quelle: je Element mit data-miro Angaben, sichtbarer Text, Lage.
const MARKEN = `() => [...document.querySelectorAll('[data-miro]')].map((element) => {
	const lage = element.getBoundingClientRect()
	return {
		art: element.getAttribute('data-miro'),
		text: element.innerText ?? element.textContent,
		href: element.getAttribute('href'),
		titel: element.getAttribute('data-miro-titel'),
		lage: element.getAttribute('data-miro-lage'),
		box: [lage.x, lage.y, lage.width, lage.height],
	}
})`

// Quiz-Bereiche im Original (Plan Quiz, B9): je Element mit data-quiz Lage [x, y, w, h] in CSS-Pixeln der Folie und die
// berechneten Werte von --module-accent und --module-accent-dark (roh, quiz.ts normalisiert sie).
const QUIZ_BEREICHE = `() => [...document.querySelectorAll('[data-quiz]')].map((element) => {
	const lage = element.getBoundingClientRect()
	const stil = getComputedStyle(element)
	return {
		box: [lage.x, lage.y, lage.width, lage.height],
		akzent: stil.getPropertyValue('--module-accent'),
		akzentDunkel: stil.getPropertyValue('--module-accent-dark'),
	}
})`

// Position of the video areas in the original (slide-video.ts), like the quiz areas.
const VIDEO_AREAS = `() => [...document.querySelectorAll('[data-video]')].map((element) => {
	const box = element.getBoundingClientRect()
	return [box.x, box.y, box.width, box.height]
})`

export interface RoherQuizBereich {
	box: number[]
	akzent: string
	akzentDunkel: string
}

// Bilder im Shadow Root der Prüfseite: Inhaltsbox (CSS-Pixel der Folie, Transformationen eingerechnet) und
// object-fit; bei SVG-<image> ersetzt preserveAspectRatio das object-fit. Unsichtbare (Box 0) fallen weg.
const MESSUNG = `() => {
	const wurzel = document.getElementById('folie-host').shadowRoot
	const px = (wert) => parseFloat(wert) || 0
	const aus = []
	for (const bild of wurzel.querySelectorAll('img')) {
		const r = bild.getBoundingClientRect()
		if (!r.width || !r.height || !bild.offsetWidth || !bild.offsetHeight) continue
		const s = getComputedStyle(bild)
		const rx = px(s.paddingLeft) + px(s.paddingRight) + px(s.borderLeftWidth) + px(s.borderRightWidth)
		const ry = px(s.paddingTop) + px(s.paddingBottom) + px(s.borderTopWidth) + px(s.borderBottomWidth)
		aus.push({
			url: bild.currentSrc || bild.src,
			w: r.width - rx * (r.width / bild.offsetWidth),
			h: r.height - ry * (r.height / bild.offsetHeight),
			fit: s.objectFit,
		})
	}
	for (const bild of wurzel.querySelectorAll('image')) {
		const r = bild.getBoundingClientRect()
		const href = bild.getAttribute('href') || bild.getAttribute('xlink:href')
		if (!r.width || !r.height || !href) continue
		const verhaeltnis = (bild.getAttribute('preserveAspectRatio') || '').trim()
		const fit = verhaeltnis.startsWith('none') ? 'fill' : verhaeltnis.endsWith('slice') ? 'cover' : 'contain'
		aus.push({ url: new URL(href, document.baseURI).href, w: r.width, h: r.height, fit })
	}
	return aus
}`

export interface Aufnahme {
	png: Buffer
	/** Adressen, die nicht geladen wurden, und Schriften, die nicht geladen sind. */
	fehlend: string[]
}

function beobachteFehlendes(seite: Page): string[] {
	const fehlend: string[] = []
	seite.on('requestfailed', (anfrage) => fehlend.push(anfrage.url()))
	seite.on('response', (antwort) => {
		if (antwort.status() >= 400) fehlend.push(antwort.url())
	})
	return fehlend
}

/**
 * Startet einen Browser für den Import: zuerst den von Playwright geladenen Chromium, fehlt der, den installierten
 * Chrome, dann Edge. Ist keiner da, endet der Import mit einer Meldung, die sagt, was zu installieren ist.
 */
export async function startBrowser(): Promise<Browser> {
	let fehler: unknown
	for (const channel of [undefined, 'chrome', 'msedge']) {
		try {
			return await chromium.launch(channel ? { channel } : {})
		} catch (e) {
			fehler ??= e
		}
	}
	const grund = fehler instanceof Error ? (fehler.message.split('\n')[0] ?? '') : String(fehler)
	throw new Error(
		'No browser found for rendering slides. Install Google Chrome or Microsoft Edge, or let Playwright download its own browser with: ./node_modules/.bin/playwright install chromium' +
			` (first error: ${grund})`,
	)
}

export class Renderer {
	private readonly seiten = new Map<string, string>()
	private readonly browser: Browser
	private readonly kontext: BrowserContext
	/** @font-face der Schriften, die das Board in die Seite legt (Prüfseite und Original). */
	private readonly modulSchriften: string

	private constructor(browser: Browser, kontext: BrowserContext, modulSchriften: string) {
		this.browser = browser
		this.kontext = kontext
		this.modulSchriften = modulSchriften
	}

	/**
	 * Startet Chromium. `publicOrdner` wird unter http://board.test/ ausgeliefert. `schriften`: eigene Schriften des
	 * Moduls (Manifest `schriften`). Die Prüfseite deklariert dieselben Schriften wie das Board: die des Moduls, sonst die
	 * des Installations-Themes (`public/theme/fonts.json`), sonst die der Engine. Das Original bekommt dieselben Regeln
	 * zusätzlich, sodass beide unter denselben Schriften verglichen werden. `ausgabeOrdner`: Ordner `public/` der Ausgabe
	 * (`BOARD_CONTENT_DIR`), aus dem alles unter `/board-content/` kommt.
	 */
	static async start(
		publicOrdner: string,
		schriften: readonly ContentSchrift[] = [],
		ausgabeOrdner: string = publicOrdner,
	): Promise<Renderer> {
		const browser = await startBrowser()
		const kontext = await browser.newContext({ deviceScaleFactor: 1 })
		const renderer = new Renderer(
			browser,
			kontext,
			fontFaceCss(chooseFonts(schriften, readThemeFonts(publicOrdner))),
		)
		await kontext.route(`${HERKUNFT}/**`, async (route) => {
			const pfad = decodeURIComponent(new URL(route.request().url()).pathname)
			const seite = renderer.seiten.get(pfad)
			if (seite !== undefined) {
				return route.fulfill({ status: 200, contentType: TYPEN['.html'], body: seite })
			}
			const ordner = pfad.startsWith('/board-content/') ? ausgabeOrdner : publicOrdner
			const datei = normalize(join(ordner, pfad))
			if (!datei.startsWith(ordner + sep) || !existsSync(datei) || !statSync(datei).isFile()) {
				return route.fulfill({ status: 404, body: '' })
			}
			const typ = TYPEN[extname(datei).toLowerCase()] ?? 'application/octet-stream'
			// Das Original läuft unter file://: seine Schriften von http://board.test brauchen CORS.
			return route.fulfill({
				status: 200,
				contentType: typ,
				body: readFileSync(datei),
				headers: { 'access-control-allow-origin': '*' },
			})
		})
		return renderer
	}

	/** Das Original im Folienmaß, dazu die Marken (data-miro) der gerenderten Seite. */
	async original(
		pfad: string,
		mass: Mass,
		/** Bereiche, die der Import selbst zeichnet (drawn-areas.ts): im Fragment stehen sie schon. */
		gezeichnet: DrawnArea[] = [],
	): Promise<
		Aufnahme & {
			marken: RoheMarke[]
			quizBereiche: RoherQuizBereich[]
			videoAreas: number[][]
			cut: CutText[]
			quality: SlideMeasure
		}
	> {
		const seite = await this.kontext.newPage()
		try {
			await seite.setViewportSize({ width: mass.breite, height: mass.hoehe })
			const fehlend = beobachteFehlendes(seite)
			await seite.goto(pathToFileURL(pfad).href, { waitUntil: 'load' })
			if (gezeichnet.length) {
				await seite.evaluate(
					`(${applyDrawnAreas.toString()})(document, ${JSON.stringify(gezeichnet)})`,
				)
			}
			// Dieselben Schriften wie auf dem Board (Adressen auf die Prüfherkunft); gleiche Regeln überstimmen die des Originals.
			if (this.modulSchriften) {
				await seite.addStyleTag({
					content: this.modulSchriften.replace(/url\("\//g, `url("${HERKUNFT}/`),
				})
			}
			fehlend.push(...((await seite.evaluate(`(${BEREIT})()`)) as string[]))
			const png = await seite.screenshot()
			const marken = (await seite.evaluate(`(${MARKEN})()`)) as RoheMarke[]
			const quizBereiche = (await seite.evaluate(`(${QUIZ_BEREICHE})()`)) as RoherQuizBereich[]
			const videoAreas = (await seite.evaluate(`(${VIDEO_AREAS})()`)) as number[][]
			const cut = await cutTexts(seite)
			const quality = await measureSlide(seite)
			return { png, fehlend, marken, quizBereiche, videoAreas, cut, quality }
		} finally {
			await seite.close()
		}
	}

	/** Öffnet das Fragment im Shadow DOM der Prüfseite (Folienmaß, alles geladen) und wertet `arbeit` darin aus. */
	private async mitFragment<T>(
		fragment: string,
		mass: Mass,
		name: string,
		arbeit: (seite: Page, fehlend: string[]) => Promise<T>,
	): Promise<T> {
		const pfad = `/__pruefseite/${name}.html`
		this.seiten.set(pfad, pruefseite(fragment, mass, this.modulSchriften))
		const seite = await this.kontext.newPage()
		try {
			await seite.setViewportSize({ width: mass.breite, height: mass.hoehe })
			const fehlend = beobachteFehlendes(seite)
			await seite.goto(HERKUNFT + pfad, { waitUntil: 'load' })
			fehlend.push(...((await seite.evaluate(`(${BEREIT})()`)) as string[]))
			return await arbeit(seite, fehlend)
		} finally {
			await seite.close()
			this.seiten.delete(pfad)
		}
	}

	/** Das Fragment im Shadow DOM der Prüfseite, im Folienmaß. */
	async fragment(fragment: string, mass: Mass, name: string): Promise<Aufnahme> {
		return this.mitFragment(fragment, mass, name, async (seite, fehlend) => ({
			png: await seite.screenshot(),
			fehlend,
		}))
	}

	/** Wie die Bilder des Fragments erscheinen (für die Verkleinerung in bilder.ts). */
	async bildDarstellungen(fragment: string, mass: Mass, name: string): Promise<Darstellung[]> {
		return this.mitFragment(
			fragment,
			mass,
			name,
			async (seite) => (await seite.evaluate(`(${MESSUNG})()`)) as Darstellung[],
		)
	}

	async close(): Promise<void> {
		await this.kontext.close()
		await this.browser.close()
	}
}

const OVERVIEW = { columns: 3, rows: 4, width: 640, gap: 16 }

/** Slides side by side in their order, twelve to a sheet: shows whether they look like one course. */
export async function overviewSheets(slides: readonly Buffer[]): Promise<Buffer[]> {
	const { columns, rows, width, gap } = OVERVIEW
	const small = await Promise.all(
		slides.map((png) => sharp(png).resize({ width }).png().toBuffer({ resolveWithObject: true })),
	)
	const sheets: Buffer[] = []
	for (let at = 0; at < small.length; at += columns * rows) {
		const part = small.slice(at, at + columns * rows)
		const height = Math.max(...part.map((s) => s.info.height))
		const lines = Math.ceil(part.length / columns)
		sheets.push(
			await sharp({
				create: {
					width: columns * (width + gap) + gap,
					height: lines * (height + gap) + gap,
					channels: 3,
					background: '#d5d3ce',
				},
			})
				.composite(
					part.map((s, i) => ({
						input: s.data,
						left: gap + (i % columns) * (width + gap),
						top: gap + Math.floor(i / columns) * (height + gap),
					})),
				)
				.png()
				.toBuffer(),
		)
	}
	return sheets
}

/** Anteil der Pixel, bei denen ein Kanal um mehr als `schwelle` abweicht. Gleich große Rohdaten, gleiche Kanalzahl. */
export function anteilAbweichend(
	a: Uint8Array,
	b: Uint8Array,
	kanaele: number,
	schwelle: number,
): number {
	if (a.length !== b.length) throw new Error('Bilder unterschiedlich groß')
	let abweichend = 0
	for (let i = 0; i < a.length; i += kanaele) {
		for (let k = 0; k < kanaele; k++) {
			if (Math.abs(a[i + k] - b[i + k]) > schwelle) {
				abweichend++
				break
			}
		}
	}
	return a.length === 0 ? 0 : abweichend / (a.length / kanaele)
}

async function rgb(png: Buffer) {
	return sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
}

/** Abweichung zweier Aufnahmen (PNG) als Anteil der Pixel. */
export async function abweichung(a: Buffer, b: Buffer, schwelle: number): Promise<number> {
	const [x, y] = await Promise.all([rgb(a), rgb(b)])
	if (x.info.width !== y.info.width || x.info.height !== y.info.height) return 1
	return anteilAbweichend(x.data, y.data, 3, schwelle)
}

/** Bild zum Nachsehen: Original, Fragment und Unterschied (rot) nebeneinander. */
export async function unterschiedsbild(a: Buffer, b: Buffer, schwelle: number): Promise<Buffer> {
	const [x, y] = await Promise.all([rgb(a), rgb(b)])
	const { width, height } = x.info
	const diff = Buffer.alloc(x.data.length)
	for (let i = 0; i < x.data.length; i += 3) {
		const anders = [0, 1, 2].some((k) => Math.abs(x.data[i + k] - y.data[i + k]) > schwelle)
		const grau = Math.round((x.data[i] + x.data[i + 1] + x.data[i + 2]) / 3 / 3 + 170)
		diff.set(anders ? [255, 0, 0] : [grau, grau, grau], i)
	}
	const roh = (data: Buffer) => ({ input: data, raw: { width, height, channels: 3 as const } })
	return sharp({ create: { width: width * 3, height, channels: 3, background: '#fff' } })
		.composite([
			{ ...roh(x.data), left: 0, top: 0 },
			{ ...roh(y.data), left: width, top: 0 },
			{ ...roh(diff), left: width * 2, top: 0 },
		])
		.png()
		.toBuffer()
}

/** Vorschaubild: 480 px breit (bzw. `breite`), WebP. */
export async function vorschau(png: Buffer, breite = VORSCHAU_BREITE): Promise<Buffer> {
	return sharp(png).resize({ width: breite }).webp({ quality: VORSCHAU_QUALITAET }).toBuffer()
}
