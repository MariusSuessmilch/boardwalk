/**
 * Hängt eine Leiste (Text-Toolbar, Farb-Leiste) an die Kamera: `transform(höhe)` liefert die Lage aus der gemerkten
 * Höhe der Leiste. Die Höhe wird einmal gemessen und danach nur vom ResizeObserver nachgeführt, damit ein Kamerabild
 * kein Layout erzwingt; geschrieben wird nur, wenn sich der Transform ändert. Gibt das Aufräumen zurück.
 */
export function followCamera(
	el: HTMLElement,
	camera: { subscribe(listener: () => void): () => void },
	transform: (height: number) => string,
): () => void {
	let height = el.offsetHeight
	let last = ''
	const place = () => {
		const next = transform(height)
		if (next === last) return
		last = next
		el.style.transform = next
	}
	const observer =
		typeof ResizeObserver === 'undefined'
			? null
			: new ResizeObserver(() => {
					// Im Callback ist das Layout frisch: Lesen erzwingt keins.
					if (el.offsetHeight === height) return
					height = el.offsetHeight
					place()
				})
	observer?.observe(el)
	place()
	const unsubscribe = camera.subscribe(place)
	return () => {
		unsubscribe()
		observer?.disconnect()
	}
}
