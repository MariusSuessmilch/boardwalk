import { useEffect, useRef, useState } from 'react'
import { IMAGE_WAIT_MS } from './constants'
import type { ZoomSource } from './copy-buttons'
import {
	fragments as defaultLoader,
	images as defaultImages,
	type FragmentLoader,
	type ImageKeeper,
} from './fragments'
import { dropModel } from './text-edit/blocks'
import { guardLinks, hardenLinks } from './safe-links'
import type { TextEditController } from './text-edit/controller'

interface Props {
	url: string
	/** Logisches Folienmaß (folie-mass). */
	width: number
	height: number
	/** frame.w / slide.width */
	scale: number
	/**
	 * Gezeigt (Nahansicht) oder nur geladen gehalten (Keep-alive: versteckt, der Shadow Root bleibt stehen und ist
	 * beim Wiederkehren sofort da). Standard: gezeigt.
	 */
	visible?: boolean
	/** Wird gerufen, sobald das HTML sichtbar steht (und ein Bild gemalt wurde), nach jedem Zeigen. Stabil halten. */
	onReady: () => void
	/**
	 * Ergänzt den Shadow Root, sobald das HTML darin steht (z. B. Kopier-Symbole), und gibt das Aufräumen zurück;
	 * läuft einmal je geladenem Inhalt. Stabil halten.
	 */
	decorate?: (root: ShadowRoot) => () => void
	/**
	 * Wie `decorate`, aber nur solange das HTML gezeigt wird: Beim Verstecken (Keep-alive) und Entfernen läuft das
	 * Aufräumen (z. B. ein laufender interaktiver Bereich verschwindet), beim Wiederzeigen wieder die Ergänzung. Stabil
	 * halten.
	 */
	decorateShown?: (root: ShadowRoot) => () => void
	loader?: FragmentLoader
	keeper?: ImageKeeper
	/**
	 * Text overrides (Folientexte): `texts` shows the overrides of `frameId` in the loaded HTML (as text node data only)
	 * and, for staff, adds the edit mode and the overflow marker. Without them the HTML is shown as imported.
	 */
	frameId?: string
	texts?: TextEditController | null
	/** Kamera für die Bildschirmgröße der Bedienelemente beim Bearbeiten */
	zoom?: ZoomSource
}

/**
 * Folie als HTML im Shadow DOM: Fragment laden, per innerHTML in den Shadow Root (einmal je URL), Host per transform
 * auf die Frame-Größe skaliert, ohne Zeiger-Ereignisse. Beim Zeigen bleibt der Host unsichtbar, bis die Bilder der
 * Folie dekodiert sind (höchstens IMAGE_WAIT_MS); versteckt ist er `display: none`. Beim Entfernen wird der Shadow
 * Root geleert.
 */
export function SlideHtml({
	url,
	width,
	height,
	scale,
	visible = true,
	onReady,
	decorate,
	decorateShown,
	loader = defaultLoader,
	keeper = defaultImages,
	frameId,
	texts,
	zoom,
}: Props) {
	const hostRef = useRef<HTMLDivElement>(null)
	/** URL, deren HTML im Shadow Root steht */
	const [loaded, setLoaded] = useState<string | null>(null)
	const textsRef = useRef({ texts, frameId })
	useEffect(() => {
		textsRef.current = { texts, frameId }
	}, [texts, frameId])

	// Inhalt: einmal je URL, bleibt beim Verstecken stehen.
	useEffect(() => {
		const host = hostRef.current
		if (!host) return
		const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
		// Zweite Verteidigungslinie: keine Navigation im selben Tab aus der Folie heraus (hardenLinks ist die erste).
		const unguard = guardLinks(root)
		let alive = true
		const show = (html: string) => {
			if (!alive) return
			root.innerHTML = html
			hardenLinks(root)
			dropModel(root)
			// Überschreibungen vor dem Zeigen einsetzen (nur Text-Knoten, nie als Markup)
			const { texts: controller, frameId: id } = textsRef.current
			if (controller && id) controller.applyTo(id, root)
			// Bilder asynchron dekodieren (kein Ruckeln beim Rastern) und festhalten (gleiche Bild-ID beim Wiederkehren),
			// auch Bilder in Inline-SVG (<image href>).
			for (const img of root.querySelectorAll('img')) {
				img.decoding = 'async'
				keeper.keep(img.src)
			}
			for (const image of root.querySelectorAll('image')) {
				const href = image.getAttribute('href') ?? image.getAttribute('xlink:href')
				if (href) keeper.keep(new URL(href, document.baseURI).href)
			}
			setLoaded(url)
		}
		const cached = loader.peek(url)
		if (cached !== undefined) show(cached)
		else
			loader.get(url).then(show, (error: unknown) => {
				if (alive) console.warn('[board] Folie nicht geladen:', url, error)
			})
		return () => {
			alive = false
			unguard()
			root.innerHTML = ''
			dropModel(root)
		}
	}, [url, loader, keeper])

	// Zeigen: sichtbar erst, wenn die Bilder dekodiert sind oder IMAGE_WAIT_MS um ist (bis dahin bleibt das
	// Vorschaubild darunter stehen).
	useEffect(() => {
		const host = hostRef.current
		const root = host?.shadowRoot
		if (!host || !root || !visible || loaded !== url) return
		let alive = true
		let raf = 0
		let timer = 0
		let shown = false
		const reveal = () => {
			if (!alive || shown) return
			shown = true
			window.clearTimeout(timer)
			host.style.visibility = ''
			raf = requestAnimationFrame(() => {
				if (alive) onReady()
			})
		}
		const pending = [...root.querySelectorAll('img')]
		if (pending.length === 0) reveal()
		else {
			timer = window.setTimeout(reveal, IMAGE_WAIT_MS)
			void Promise.allSettled(pending.map((img) => img.decode?.())).then(reveal)
		}
		return () => {
			alive = false
			cancelAnimationFrame(raf)
			window.clearTimeout(timer)
			host.style.visibility = 'hidden'
		}
	}, [visible, loaded, url, onReady])

	// Ergänzungen (Kopier-Symbole) je geladenem Inhalt; bleiben beim Verstecken stehen.
	useEffect(() => {
		const root = hostRef.current?.shadowRoot
		if (!root || !decorate || loaded !== url) return
		return decorate(root)
	}, [decorate, loaded, url])

	// Ergänzungen nur für die gezeigte Folie (interaktive Bereiche).
	useEffect(() => {
		const root = hostRef.current?.shadowRoot
		if (!root || !decorateShown || !visible || loaded !== url) return
		return decorateShown(root)
	}, [decorateShown, visible, loaded, url])

	// Folientexte: hält den Shadow Root im Takt mit den Überschreibungen (und für Staff: Bearbeiten, Überlauf-Marke).
	// Wird die Folie entfernt, ist der Shadow Root schon geleert: eine laufende Bearbeitung wird dann nicht mehr
	// gespeichert (Bearbeiten endet vorher mit Enter oder einem Klick daneben).
	useEffect(() => {
		const root = hostRef.current?.shadowRoot
		if (!root || !texts || !frameId || loaded !== url) return
		return texts.bind(frameId, root, { visible, scale, zoom })
	}, [texts, frameId, loaded, url, visible, scale, zoom])

	// Der Rahmen außerhalb des Shadow Hosts beschneidet die Folie auf ihr Maß (Malen und Zeiger): Eine Folie kann ihn
	// nicht umstellen, anders als `overflow` am Host, das eine `:host { … !important }`-Regel im Fragment aufhebt.
	return (
		<div
			className="board-slide-clip"
			style={{
				width: width * scale,
				height: height * scale,
				display: visible ? undefined : 'none',
			}}
		>
			<div
				ref={hostRef}
				className="board-slide-html"
				style={{
					width,
					height,
					transform: `scale(${scale})`,
					visibility: 'hidden',
					display: visible ? undefined : 'none',
				}}
			/>
		</div>
	)
}
