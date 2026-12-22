import { t } from '../../i18n'
import type { ContentDoc, ContentFrame } from '../content/types'
import { copyText } from './copy-text'

/**
 * Kopier-Symbole auf der Folie: In jedes Element mit `data-kopiertext="<n>"` (vom Content-Import gesetzt, siehe
 * `ContentDoc.anker`) kommt oben rechts ein Knopf, der den Kopiertext n des Frames in die Zwischenablage dieses
 * Nutzers kopiert. Rein lokal: keine Auswahl, kein Bearbeitungsmodus, kein Schreiben ins Y.Doc. Die Zeiger-Ereignisse
 * des Knopfs enden im Shadow Root (stopPropagation), das Board startet also weder Werkzeug noch Auswahlrahmen noch
 * Verschieben. Kopiert wird der Text der Kopiertext-Datei (`ContentDoc.url`), genau wie im Kopiertext-Panel.
 */

/** Kamera, soweit die Symbole sie brauchen: der Zoom hält sie auf Bildschirmgröße. */
export interface ZoomSource {
	camera: { z: number }
	subscribe(listener: (camera: { z: number }) => void): () => void
}

export interface CopyButtonsOptions {
	frame: Pick<ContentFrame, 'id' | 'gruppe' | 'kopiertexte'>
	/** Folien-px → Board-Einheiten (frame.w / slide.width). */
	scale: number
	/** Ohne Kamera bleibt die Größe in Folien-px (Faktor 1). */
	zoom?: ZoomSource
}

/** So lange (ms) zeigt der Knopf „Kopiert“ bzw. den Fehler. */
export const COPY_FEEDBACK_MS = 1500
/**
 * Höchstfaktor Folien-px je Bildschirm-px: Weiter herausgezoomt wird das Symbol auf dem Bildschirm kleiner, statt auf
 * der Folie zu wachsen (bei 1,6 ist es höchstens 51 bzw. 70 Folien-px groß).
 */
export const COPY_MAX_SCALE = 1.6

const KNOPF = 'kt-knopf'
const STIL = 'data-kt-stil'

const ICON_KOPIE =
	'<svg class="kt-icon kt-kopie" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="9.5" height="9.5" rx="1.8"/><path d="M13 7 V5.3 C13 4.3 12.2 3.5 11.2 3.5 H5.3 C4.3 3.5 3.5 4.3 3.5 5.3 V11.2 C3.5 12.2 4.3 13 5.3 13 H7"/></svg>'
const ICON_OK =
	'<svg class="kt-icon kt-ok" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 10.5 L8.3 14.2 L15.5 6"/></svg>'
const ICON_FEHLER =
	'<svg class="kt-icon kt-fehler" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M10 4.5 V11.5"/><path d="M10 15.2 V15.3"/></svg>'

/**
 * Stil im Shadow Root, nach dem Stil der Folie. Die doppelte Klasse sichert gegen Regeln der Folie ab (z. B. `.code span`), die Angaben setzen
 * alles zurück, was der Knopf sonst vom Textfeld erben würde (Schrift, Farbe, white-space …). Größen in Bildschirm-px
 * über `--kt-s` (Folien-px je Bildschirm-px, am Host gesetzt); mindestens 32 px, unter `pointer: coarse` 44 px.
 */
const CSS = `
.${KNOPF}.${KNOPF} {
	--kt-g: 32px;
	position: absolute;
	top: calc(6px * var(--kt-s, 1));
	right: calc(6px * var(--kt-s, 1));
	z-index: 2;
	box-sizing: border-box;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: calc(5px * var(--kt-s, 1));
	min-width: calc(var(--kt-g) * var(--kt-s, 1));
	height: calc(var(--kt-g) * var(--kt-s, 1));
	margin: 0;
	padding: 0 calc(7px * var(--kt-s, 1));
	border: calc(1px * var(--kt-s, 1)) solid rgb(29 28 26 / 0.18);
	border-radius: calc(10px * var(--kt-s, 1));
	background: rgba(255, 255, 255, 0.95);
	box-shadow: 0 calc(1px * var(--kt-s, 1)) calc(4px * var(--kt-s, 1)) rgb(29 28 26 / 0.2);
	color: #1d1c1a;
	font-family: var(--board-font);
	font-size: calc(13px * var(--kt-s, 1));
	font-style: normal;
	font-weight: 500;
	letter-spacing: normal;
	line-height: 1;
	text-align: center;
	text-indent: 0;
	text-transform: none;
	white-space: nowrap;
	cursor: pointer;
	pointer-events: auto;
	user-select: none;
	-webkit-user-select: none;
	-webkit-tap-highlight-color: transparent;
	touch-action: manipulation;
}
.${KNOPF}.${KNOPF}:hover {
	border-color: var(--board-teal, #3d7beb);
	box-shadow: 0 0 0 calc(2px * var(--kt-s, 1)) var(--board-teal, #3d7beb);
}
.${KNOPF}.${KNOPF}:focus-visible {
	outline: calc(2px * var(--kt-s, 1)) solid var(--ui-focus, #1d56c9);
	outline-offset: calc(2px * var(--kt-s, 1));
}
.${KNOPF}.${KNOPF} .kt-icon {
	display: block;
	flex: none;
	width: calc(18px * var(--kt-s, 1));
	height: calc(18px * var(--kt-s, 1));
}
.${KNOPF}.${KNOPF} .kt-ok,
.${KNOPF}.${KNOPF} .kt-fehler,
.${KNOPF}.${KNOPF} .kt-text {
	display: none;
}
.${KNOPF}.${KNOPF}[data-state] .kt-kopie {
	display: none;
}
.${KNOPF}.${KNOPF}[data-state] .kt-text {
	display: inline;
	color: inherit;
	font: inherit;
}
.${KNOPF}.${KNOPF}[data-state='ok'] {
	border-color: var(--ui-success, #147a43);
	background: var(--ui-success, #147a43);
	color: #fff;
}
.${KNOPF}.${KNOPF}[data-state='ok'] .kt-ok,
.${KNOPF}.${KNOPF}[data-state='fehler'] .kt-fehler {
	display: block;
}
.${KNOPF}.${KNOPF}[data-state='fehler'] {
	border-color: var(--ui-danger, #bf2f2a);
	background: var(--ui-danger, #bf2f2a);
	color: #fff;
}
@media (pointer: coarse) {
	.${KNOPF}.${KNOPF} {
		--kt-g: 44px;
		font-size: calc(15px * var(--kt-s, 1));
	}
	.${KNOPF}.${KNOPF} .kt-icon {
		width: calc(22px * var(--kt-s, 1));
		height: calc(22px * var(--kt-s, 1));
	}
}
`

/* Texte der Kopiertext-Dateien: einmal laden, dann synchron verfügbar (execCommand braucht den Klick). */
const pending = new Map<string, Promise<string>>()
const loaded = new Map<string, string>()

function loadText(url: string): Promise<string> {
	let promise = pending.get(url)
	if (!promise) {
		promise = fetch(url)
			.then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
			.then((text) => {
				loaded.set(url, text)
				return text
			})
		promise.catch(() => pending.delete(url))
		pending.set(url, promise)
	}
	return promise
}

/** Nur für Tests: geladene Texte vergessen. */
export function resetCopyTextCache(): void {
	pending.clear()
	loaded.clear()
}

/**
 * Ereignisse, die am Knopf enden: Ohne pointerdown startet das Board weder Werkzeug noch Auswahlrahmen noch Pan, ohne
 * dblclick keinen Text. pointerup läuft weiter: Ein Zug, der woanders begann (Pan, Auswahlrahmen, Touch), muss am
 * Board enden; ohne vorheriges pointerdown tut es dort nichts.
 */
const STOPPED = ['pointerdown', 'mousedown', 'dblclick'] as const

function knopfVon(target: EventTarget | null): HTMLButtonElement | null {
	return target instanceof Element ? target.closest<HTMLButtonElement>(`button.${KNOPF}`) : null
}

/**
 * Setzt die Kopier-Symbole in den Shadow Root einer Folie. Gibt das Aufräumen zurück (Knöpfe, Stil, Listener und
 * Kamera-Abo weg, Elemente wie vorher). Ohne verankerte Kopiertexte tut es nichts.
 */
export function installCopyButtons(root: ShadowRoot, options: CopyButtonsOptions): () => void {
	const { frame, scale, zoom } = options
	const docs = frame.kopiertexte.filter((d) => d.anker !== undefined)
	if (docs.length === 0) return () => {}
	const host = root.host as HTMLElement
	const style = document.createElement('style')
	style.setAttribute(STIL, '')
	style.textContent = CSS
	root.append(style)

	const buttons = new Map<HTMLButtonElement, ContentDoc>()
	const positioned: HTMLElement[] = []
	const timers = new Map<HTMLButtonElement, number>()
	for (const doc of docs) {
		const target = root.querySelector<HTMLElement>(`[data-kopiertext="${doc.anker}"]`)
		if (!target) {
			console.warn('[board] Kopiertext ohne Element auf der Folie:', frame.id, doc.anker)
			continue
		}
		const position = getComputedStyle(target).position
		if (!position || position === 'static') {
			target.style.position = 'relative'
			positioned.push(target)
		}
		const button = document.createElement('button')
		button.type = 'button'
		button.className = KNOPF
		button.dataset.kopierSymbol = String(doc.anker)
		button.title = t('Copy to clipboard', 'In die Zwischenablage kopieren')
		button.setAttribute('aria-label', t(`Copy: ${doc.titel}`, `Kopieren: ${doc.titel}`))
		button.innerHTML = `${ICON_KOPIE}${ICON_OK}${ICON_FEHLER}<span class="kt-text" role="status"></span>`
		target.appendChild(button)
		buttons.set(button, doc)
		void loadText(doc.url).catch(() => {})
	}

	const feedback = (button: HTMLButtonElement, ok: boolean) => {
		button.dataset.state = ok ? 'ok' : 'fehler'
		button.querySelector('.kt-text')!.textContent = ok
			? t('Copied', 'Kopiert')
			: t('Not copied', 'Nicht kopiert')
		window.clearTimeout(timers.get(button))
		timers.set(
			button,
			window.setTimeout(() => {
				delete button.dataset.state
				button.querySelector('.kt-text')!.textContent = ''
				timers.delete(button)
			}, COPY_FEEDBACK_MS),
		)
	}

	const copy = (button: HTMLButtonElement, doc: ContentDoc) => {
		const text = loaded.get(doc.url)
		// Liegt der Text schon vor, wird synchron im Klick kopiert (Fallback execCommand braucht das).
		const done = text !== undefined ? copyText(text) : loadText(doc.url).then(copyText)
		done
			.then(
				() => true,
				() => false,
			)
			.then((ok) => {
				if (buttons.has(button)) feedback(button, ok)
			})
	}

	const stop = (e: Event) => {
		if (knopfVon(e.target)) e.stopPropagation()
	}
	const onClick = (e: Event) => {
		const button = knopfVon(e.target)
		const doc = button && buttons.get(button)
		if (!button || !doc) return
		e.stopPropagation()
		e.preventDefault()
		copy(button, doc)
		// Nach Maus/Touch keinen Fokus behalten (Tastatur bleibt beim Board); per Tastatur ausgelöst schon.
		if ((e as MouseEvent).detail > 0) button.blur()
	}
	for (const type of STOPPED) root.addEventListener(type, stop)
	root.addEventListener('click', onClick)

	// Bildschirmgröße: Folien-px je Bildschirm-px, nur bei Zoomänderung neu setzen.
	let lastZ = NaN
	const applyZoom = (z: number) => {
		if (z === lastZ || !(z > 0)) return
		lastZ = z
		host.style.setProperty('--kt-s', String(Math.min(COPY_MAX_SCALE, 1 / (scale * z))))
	}
	let unsubscribe = () => {}
	if (zoom) {
		applyZoom(zoom.camera.z)
		unsubscribe = zoom.subscribe((camera) => applyZoom(camera.z))
	}

	return () => {
		unsubscribe()
		for (const type of STOPPED) root.removeEventListener(type, stop)
		root.removeEventListener('click', onClick)
		for (const timer of timers.values()) window.clearTimeout(timer)
		for (const button of buttons.keys()) button.remove()
		buttons.clear()
		for (const el of positioned) {
			el.style.position = ''
			if (el.getAttribute('style') === '') el.removeAttribute('style')
		}
		style.remove()
		host.style.removeProperty('--kt-s')
	}
}
