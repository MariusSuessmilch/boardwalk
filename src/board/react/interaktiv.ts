import { t } from '../../i18n'
import { chooseFonts, fontFaceCss, fontMediaType } from '../content/schriften'
import type {
	ContentFrame,
	ContentInteraktiv,
	ContentInteraktivDatei,
	ContentSchrift,
} from '../content/types'
import { modulSchriften } from './modul-schriften'
import { themeSchriften } from './theme-schriften'

/**
 * Interaktive Bereiche auf Folien (`ContentFrame.interaktiv`, Import: scripts/board-content/interaktiv.ts). Im Folien-HTML
 * trägt der Bereich `data-interaktiv="<nr>"` und sein Knopf `data-interaktiv-start`; bis zum Klick ist es ein Teil der
 * Folie wie jeder andere (Standbild, keine Zeiger-Ereignisse außer am Knopf). Der Klick lädt die Datei und legt sie in
 * einem iframe über den Bereich, nur bei dieser Person: nichts im Y.Doc, kein Abgleich.
 *
 * Abgeschottet: `sandbox="allow-scripts"` ohne `allow-same-origin` (eigene, undurchsichtige Herkunft: kein Zugriff auf
 * Board-DOM, Cookies, Speicher, keine Formulare, Pop-ups oder Navigation des Boards) und eine Content-Security-Policy vor
 * dem Inhalt, die kein Netz erlaubt (kein fetch, kein WebSocket, nichts nachladen). Die Schriften bekommt die Datei als
 * data:-URL mit: die des Moduls (Manifest `schriften`), sonst die des Installations-Themes, sonst die der Engine. Gedacht
 * für freigegebene Inhalte aus den Kursunterlagen, nicht für Inhalte von
 * Teilnehmenden.
 *
 * Solange es läuft, gehören Maustasten und Tasten im Bereich der Datei. Mausrad und Trackpad (Zoomen, Verschieben) reicht
 * ein kleines Skript im iframe ans Board weiter. Zurück: Knopf „Fertig“ oben rechts im Bereich, Esc (im iframe und auf
 * dem Board) oder ein Klick daneben. Verschwindet die Folie (Wegzoomen, Verlassen, Keep-alive), räumt das Board das iframe
 * weg (SlideHtml `decorateShown`).
 *
 * Große Dateien (`ContentInteraktiv.dateien`, etwa eine Engine als WebAssembly und ihre Spieldaten, nicht im Git) lädt
 * nicht das iframe, sondern das Board von seiner eigenen Adresse, erst wenn die Datei darum bittet
 * (`board-dateien-bitte`). Es meldet den Fortschritt und gibt die Inhalte als ArrayBuffer per postMessage herein; fehlt
 * eine, meldet es `board-dateien-fehlen`. Das iframe bleibt ohne Netz. Nur für solche Bereiche erlaubt die Policy
 * zusätzlich 'wasm-unsafe-eval' (WebAssembly übersetzen, kein eval). `escImSpiel`: Esc gehört der Datei (Menü eines
 * Spiels) und beendet im iframe nicht; zurück dann mit „Fertig“ oder Klick daneben.
 */

export const SANDBOX = 'allow-scripts'

const CSP_TEILE = (skripte: string) =>
	[
		"default-src 'none'",
		`script-src ${skripte}`,
		"style-src 'unsafe-inline'",
		'img-src data: blob:',
		'font-src data:',
		'media-src data: blob:',
		"base-uri 'none'",
		"form-action 'none'",
	].join('; ')

/** Was die Datei im iframe darf: Skripte und Stile im Dokument, Bilder, Schriften und Medien nur als data:/blob:. */
export const CSP = CSP_TEILE("'unsafe-inline'")
/** Dasselbe für Bereiche mit Dateien vom Board: dazu WebAssembly übersetzen ('wasm-unsafe-eval' erlaubt kein eval). */
export const CSP_WASM = CSP_TEILE("'unsafe-inline' 'wasm-unsafe-eval'")

/** Nachrichten aus dem iframe (nur vom eigenen contentWindow angenommen). */
export const NACHRICHT_RAD = 'board-rad'
export const NACHRICHT_ENDE = 'board-ende'
export const NACHRICHT_DATEIEN_BITTE = 'board-dateien-bitte'
/** Antworten des Boards ins iframe auf die Bitte um Dateien. */
export const ANTWORT_FORTSCHRITT = 'board-dateien-fortschritt'
export const ANTWORT_DATEIEN = 'board-dateien'
export const ANTWORT_FEHLEN = 'board-dateien-fehlen'

/** Höchster weitergereichter Rad-Ausschlag je Nachricht (Pixel bzw. Zeilen). */
export const RAD_MAX = 1000

/**
 * Läuft im iframe vor dem Inhalt: Rad und Pinch (kommt als Strg+Rad) gehen ans Board, Esc beendet (außer Esc gehört
 * dem Spiel). Mehr schickt das Board-Skript nicht; was die Datei selbst schickt, prüft der Empfänger.
 */
const vorspann = (escBeendet: boolean) => `(() => {
	const senden = (n) => parent.postMessage(n, '*')
	addEventListener('wheel', (e) => {
		e.preventDefault()
		senden({ typ: '${NACHRICHT_RAD}', x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, modus: e.deltaMode, strg: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey })
	}, { passive: false })
	${escBeendet ? `addEventListener('keydown', (e) => { if (e.key === 'Escape') senden({ typ: '${NACHRICHT_ENDE}' }) })` : ''}
	addEventListener('gesturestart', (e) => e.preventDefault())
})()`

/**
 * Das Dokument fürs iframe: Doctype, Policy, Board-Skript und Schriften vor dem Inhalt der Datei. Ein Doctype oder
 * `<html>`/`<head>` der Datei weiter hinten ignoriert der Parser bzw. führt ihn zusammen; eine Policy der Datei kann die
 * des Boards nur verschärfen. `art.wasm`: Policy mit 'wasm-unsafe-eval'; `art.escImSpiel`: Esc beendet im iframe nicht.
 */
export function baueSrcdoc(
	html: string,
	schriftCss: string,
	art: { wasm?: boolean; escImSpiel?: boolean } = {},
): string {
	return (
		`<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${art.wasm ? CSP_WASM : CSP}">` +
		`<script>${vorspann(!art.escImSpiel)}</script><style>${schriftCss}</style>${html}`
	)
}

/** Die Antwort ist die Datei selbst: kein Fehler, keine Ersatzseite (SPA-Fallback liefert index.html mit 200). */
function istDatei(res: Response): boolean {
	return (
		res.ok &&
		!!res.body &&
		!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')
	)
}

/**
 * Dateien eines Bereichs von der Adresse des Boards laden, nacheinander, mit Fortschritt in Bytes. Gibt die Inhalte nach
 * Namen zurück oder null, wenn eine fehlt oder nicht passt (Länge laut Manifest).
 */
export async function ladeDateien(
	dateien: ContentInteraktivDatei[],
	fortschritt: (geladen: number, gesamt: number) => void,
	holen: (url: string) => Promise<Response> = (url) => fetch(url),
	abgebrochen: () => boolean = () => false,
): Promise<Record<string, ArrayBuffer> | null> {
	const bekannt = dateien.every((d) => d.bytes !== undefined)
	let gesamt = bekannt ? dateien.reduce((s, d) => s + (d.bytes ?? 0), 0) : 0
	let geladen = 0
	const inhalte: Record<string, ArrayBuffer> = {}
	for (const d of dateien) {
		let res: Response
		try {
			res = await holen(d.url)
		} catch {
			return null
		}
		if (abgebrochen() || !istDatei(res)) return null
		if (!bekannt) gesamt += Number(res.headers.get('content-length')) || 0
		const teile: Uint8Array[] = []
		const leser = res.body!.getReader()
		for (;;) {
			const { done, value } = await leser.read()
			if (abgebrochen()) {
				void leser.cancel()
				return null
			}
			if (done) break
			teile.push(value)
			geladen += value.byteLength
			fortschritt(geladen, Math.max(gesamt, geladen))
		}
		const laenge = teile.reduce((s, t) => s + t.byteLength, 0)
		if (d.bytes !== undefined && laenge !== d.bytes) return null
		const ganz = new Uint8Array(laenge)
		let pos = 0
		for (const t of teile) {
			ganz.set(t, pos)
			pos += t.byteLength
		}
		inhalte[d.name] = ganz.buffer
	}
	return inhalte
}

function base64(daten: ArrayBuffer): string {
	const bytes = new Uint8Array(daten)
	let binaer = ''
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binaer += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
	}
	return btoa(binaer)
}

/**
 * @font-face-Regeln mit data:-URLs (aus dem Browser-Cache der Board-Seite): die eigenen Schriften des offenen Moduls
 * (Manifest `schriften`, modul-schriften.ts), sonst die des Installations-Themes (`public/theme/fonts.json`), sonst die
 * Schrift der Engine (Atkinson Hyperlegible Next).
 */
export async function ladeSchriften(
	eigene: readonly ContentSchrift[] = modulSchriften(),
	theme: () => Promise<readonly ContentSchrift[]> = themeSchriften,
): Promise<string> {
	const schriften = chooseFonts(eigene, eigene.length ? [] : await theme())
	const geladen = await Promise.all(
		schriften.map(async (s): Promise<ContentSchrift[]> => {
			const res = await fetch(s.url)
			if (!res.ok) return []
			return [
				{ ...s, url: `data:${fontMediaType(s.url)};base64,${base64(await res.arrayBuffer())}` },
			]
		}),
	)
	return fontFaceCss(geladen.flat())
}

async function ladeText(url: string): Promise<string> {
	const res = await fetch(url)
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	return res.text()
}

export interface InteraktivOptionen {
	frame: Pick<ContentFrame, 'id' | 'interaktiv'>
	/** Nur für Tests: Datei, Schriften und Dateien des Bereichs laden. */
	laden?: (url: string) => Promise<string>
	schriften?: () => Promise<string>
	holen?: (url: string) => Promise<Response>
}

const STIL = 'data-ia-stil'
const START = '[data-interaktiv-start]'

/**
 * Stil im Shadow Root: Nur der Knopf nimmt Zeiger-Ereignisse an (der Host hat keine), das iframe liegt über dem Bereich,
 * „Fertig“ oben rechts darüber. Maße in Folien-px.
 */
const CSS = `
${START} { pointer-events: auto; cursor: pointer; transition: transform 0.15s ease; }
${START}:hover { transform: scale(1.04); }
${START}:focus-visible { outline: 3px solid var(--ui-focus, #1d56c9); outline-offset: 3px; }
.ia-rahmen.ia-rahmen {
	position: absolute; inset: 0; z-index: 3; display: block; width: 100%; height: 100%;
	margin: 0; padding: 0; border: 0; border-radius: inherit; background: transparent; pointer-events: auto;
}
.ia-fertig.ia-fertig {
	position: absolute; top: 12px; right: 12px; z-index: 4; box-sizing: border-box;
	display: inline-flex; align-items: center; gap: 8px; height: 40px; margin: 0; padding: 0 16px 0 12px;
	border: 1px solid rgb(29 28 26 / 0.18); border-radius: 10px; background: rgba(255, 255, 255, 0.96);
	box-shadow: 0 2px 8px rgb(29 28 26 / 0.16); color: #1d1c1a; font-family: var(--board-font); font-size: 15px;
	font-style: normal; font-weight: 700; letter-spacing: normal; line-height: 1; text-transform: none; white-space: nowrap;
	cursor: pointer; pointer-events: auto; user-select: none; -webkit-user-select: none; touch-action: manipulation;
}
.ia-fertig.ia-fertig:hover { border-color: var(--board-teal, #3d7beb); box-shadow: 0 0 0 2px var(--board-teal, #3d7beb); }
.ia-fertig.ia-fertig:focus-visible { outline: 2px solid var(--ui-focus, #1d56c9); outline-offset: 2px; }
.ia-fertig.ia-fertig svg { display: block; width: 16px; height: 16px; }
@media (pointer: coarse) { .ia-fertig.ia-fertig { height: 48px; padding: 0 20px 0 16px; font-size: 17px; } }
`

const ICON_FERTIG =
	'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4 L12 12 M12 4 L4 12"/></svg>'

interface Bereich {
	eintrag: ContentInteraktiv
	el: HTMLElement
}

interface Lauf {
	bereich: Bereich
	knopf: HTMLButtonElement
	iframe: HTMLIFrameElement | null
	positioniert: boolean
	aus: boolean
	weg: (() => void)[]
}

/** Ereignisse, die an den Knöpfen enden (wie bei den Kopier-Symbolen): Das Board startet dort weder Werkzeug noch Pan. */
const GESTOPPT = ['pointerdown', 'mousedown', 'dblclick'] as const

/**
 * Macht die interaktiven Bereiche einer Folie startbar. Gibt das Aufräumen zurück: Ein laufendes iframe verschwindet,
 * Stil und Listener sind weg, die Folie ist wie vorher. Ohne Bereiche tut es nichts.
 */
export function installInteraktiv(root: ShadowRoot, options: InteraktivOptionen): () => void {
	const { frame, laden = ladeText, schriften = ladeSchriften, holen } = options
	const bereiche: Bereich[] = []
	for (const eintrag of frame.interaktiv ?? []) {
		const el = root.querySelector<HTMLElement>(`[data-interaktiv="${eintrag.nr}"]`)
		if (el?.querySelector(START)) bereiche.push({ eintrag, el })
		else console.warn('[board] Interaktiver Bereich ohne Element oder Knopf:', frame.id, eintrag.nr)
	}
	if (bereiche.length === 0) return () => {}
	const style = document.createElement('style')
	style.setAttribute(STIL, '')
	style.textContent = CSS
	root.append(style)
	const host = root.host as HTMLElement
	let lauf: Lauf | null = null

	const beende = () => {
		const l = lauf
		if (!l) return
		lauf = null
		l.aus = true
		for (const f of l.weg) f()
		l.iframe?.remove()
		l.knopf.remove()
		if (l.positioniert) {
			l.bereich.el.style.position = ''
			if (l.bereich.el.getAttribute('style') === '') l.bereich.el.removeAttribute('style')
		}
		delete l.bereich.el.dataset.interaktivLaeuft
	}

	/** Rad aus dem iframe als Rad-Ereignis am iframe auslösen; es steigt bis zum Board auf (Zoomen, Verschieben). */
	const rad = (iframe: HTMLIFrameElement, d: Record<string, unknown>) => {
		const zahlen = [d.x, d.y, d.dx, d.dy, d.modus]
		if (!zahlen.every((z) => typeof z === 'number' && Number.isFinite(z))) return
		const [x, y, dx, dy, modus] = zahlen as number[]
		const rect = iframe.getBoundingClientRect()
		const s = iframe.offsetWidth > 0 ? rect.width / iframe.offsetWidth : 1
		const grenze = (v: number) => Math.max(-RAD_MAX, Math.min(RAD_MAX, v))
		iframe.dispatchEvent(
			new WheelEvent('wheel', {
				bubbles: true,
				cancelable: true,
				composed: true,
				clientX: rect.left + x * s,
				clientY: rect.top + y * s,
				deltaX: grenze(dx),
				deltaY: grenze(dy),
				deltaMode: modus === 1 || modus === 2 ? modus : 0,
				ctrlKey: d.strg === true,
				metaKey: d.meta === true,
				shiftKey: d.shift === true,
			}),
		)
	}

	const starte = async (bereich: Bereich) => {
		if (lauf?.bereich === bereich) return
		beende()
		const knopf = document.createElement('button')
		knopf.type = 'button'
		knopf.className = 'ia-fertig'
		knopf.title = bereich.eintrag.escImSpiel ? t('Done', 'Fertig') : t('Done (Esc)', 'Fertig (Esc)')
		knopf.innerHTML = `${ICON_FERTIG}<span>${t('Done', 'Fertig')}</span>`
		const position = getComputedStyle(bereich.el).position
		const positioniert = !position || position === 'static'
		if (positioniert) bereich.el.style.position = 'relative'
		bereich.el.dataset.interaktivLaeuft = ''
		bereich.el.append(knopf)
		const l: Lauf = { bereich, knopf, iframe: null, positioniert, aus: false, weg: [] }
		lauf = l

		const dateien = bereich.eintrag.dateien ?? []
		let gebeten = false
		/** Bitte um die Dateien: einmal je Lauf laden und hereingeben, oder melden, dass sie fehlen. */
		const gibDateien = async (iframe: HTMLIFrameElement) => {
			if (gebeten || !dateien.length) return
			gebeten = true
			const senden = (n: unknown, transfer: Transferable[] = []) => {
				if (!l.aus) iframe.contentWindow?.postMessage(n, '*', transfer)
			}
			const inhalte = await ladeDateien(
				dateien,
				(geladen, gesamt) => senden({ typ: ANTWORT_FORTSCHRITT, geladen, gesamt }),
				holen,
				() => l.aus,
			)
			if (l.aus) return
			if (!inhalte) {
				console.warn('[board] Dateien des interaktiven Bereichs fehlen:', bereich.eintrag.url)
				senden({ typ: ANTWORT_FEHLEN })
			} else senden({ typ: ANTWORT_DATEIEN, dateien: inhalte }, Object.values(inhalte))
		}
		const onMessage = (e: MessageEvent) => {
			if (!l.iframe || e.source !== l.iframe.contentWindow) return
			const d = e.data as Record<string, unknown> | null
			if (!d || typeof d !== 'object') return
			if (d.typ === NACHRICHT_ENDE) beende()
			else if (d.typ === NACHRICHT_RAD) rad(l.iframe, d)
			else if (d.typ === NACHRICHT_DATEIEN_BITTE) void gibDateien(l.iframe)
		}
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') beende()
		}
		// Klick daneben: primäre Taste irgendwo im Board außer auf „Fertig“ (das iframe selbst meldet hier nichts).
		const viewport: EventTarget = host.closest('.board-viewport') ?? document
		const onDown = (e: Event) => {
			const p = e as PointerEvent
			if (p.button !== 0 || e.composedPath().includes(knopf)) return
			beende()
		}
		window.addEventListener('message', onMessage)
		window.addEventListener('keydown', onKey, true)
		viewport.addEventListener('pointerdown', onDown, true)
		l.weg.push(
			() => window.removeEventListener('message', onMessage),
			() => window.removeEventListener('keydown', onKey, true),
			() => viewport.removeEventListener('pointerdown', onDown, true),
		)

		let html: string
		let css: string
		try {
			;[html, css] = await Promise.all([laden(bereich.eintrag.url), schriften()])
		} catch (error) {
			if (!l.aus) {
				console.warn('[board] Interaktiver Bereich nicht geladen:', bereich.eintrag.url, error)
				beende()
			}
			return
		}
		if (l.aus) return
		const iframe = document.createElement('iframe')
		iframe.className = 'ia-rahmen'
		iframe.setAttribute('sandbox', SANDBOX)
		iframe.setAttribute('referrerpolicy', 'no-referrer')
		iframe.title = bereich.eintrag.titel
		iframe.srcdoc = baueSrcdoc(html, css, {
			wasm: dateien.length > 0,
			escImSpiel: bereich.eintrag.escImSpiel === true,
		})
		// Tasten gehören dem Spiel: Fokus ins iframe, sobald es steht.
		iframe.addEventListener('load', () => iframe.focus(), { once: true })
		bereich.el.insertBefore(iframe, knopf)
		l.iframe = iframe
	}

	const knopfVon = (target: EventTarget | null): HTMLElement | null =>
		target instanceof Element ? target.closest<HTMLElement>(`${START}, .ia-fertig`) : null
	const stop = (e: Event) => {
		if (knopfVon(e.target)) e.stopPropagation()
	}
	const onClick = (e: Event) => {
		const knopf = knopfVon(e.target)
		if (!knopf) return
		e.stopPropagation()
		e.preventDefault()
		if (knopf.classList.contains('ia-fertig')) {
			beende()
			return
		}
		const bereich = bereiche.find((b) => b.el.contains(knopf))
		if (bereich) void starte(bereich)
	}
	for (const type of GESTOPPT) root.addEventListener(type, stop)
	root.addEventListener('click', onClick)

	return () => {
		beende()
		for (const type of GESTOPPT) root.removeEventListener(type, stop)
		root.removeEventListener('click', onClick)
		style.remove()
	}
}
