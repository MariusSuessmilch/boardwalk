import { t } from '../../../i18n'
/**
 * Fertig-Signal der Druckansicht: Alles, was ins PDF soll, ist geladen. Bilder werden auf „eager“ umgestellt, weil
 * Seiten außerhalb des Bildschirms sonst nie laden; Vorschaubilder (`.board-thumb`) zählen nicht, sie sind unter dem
 * HTML der Folie verdeckt.
 */

/** Was noch fehlt (leer = fertig). */
export function pendingPrintAssets(root: ParentNode, expectedFrames: number): string[] {
	const pending: string[] = []
	const ready = root.querySelectorAll('.board-frame[data-ready="1"]').length
	if (ready < expectedFrames)
		pending.push(t(`slides ${ready}/${expectedFrames}`, `Folien ${ready}/${expectedFrames}`))

	const images: HTMLImageElement[] = [
		...root.querySelectorAll<HTMLImageElement>('img:not(.board-thumb)'),
	]
	for (const host of root.querySelectorAll<HTMLElement>('.board-slide-html')) {
		if (host.shadowRoot) images.push(...host.shadowRoot.querySelectorAll('img'))
	}
	for (const img of images) {
		if (img.loading === 'lazy') img.loading = 'eager'
		if (!img.complete) pending.push(img.currentSrc || img.src)
	}

	for (const page of root.querySelectorAll('.board-pdf-page')) {
		// Bild der Seite (oben mitgeprüft) oder Fehlermeldung; sonst lädt pdf.js noch.
		if (
			!page.querySelector('img') &&
			!new RegExp(t('Could not load', 'nicht ladbar')).test(page.textContent ?? '')
		) {
			pending.push(t('PDF page', 'PDF-Seite'))
		}
	}
	return pending
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/**
 * Wartet, bis `pendingPrintAssets` leer ist und die Schriften geladen sind. Wirft nach `timeoutMs` mit dem, was
 * noch fehlt, oder sobald `signal` abbricht.
 */
export async function waitForPrintAssets(
	root: ParentNode,
	expectedFrames: number,
	{ timeoutMs = 90_000, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<void> {
	const deadline = Date.now() + timeoutMs
	for (;;) {
		if (signal?.aborted) throw new Error('abgebrochen')
		let pending = pendingPrintAssets(root, expectedFrames)
		if (pending.length === 0) {
			await document.fonts.ready
			// Schriften können erst durch eben eingefügte Inhalte angestoßen worden sein: noch einmal prüfen.
			await nextFrame()
			pending = pendingPrintAssets(root, expectedFrames)
			if (document.fonts.status !== 'loaded') pending.push(t('fonts', 'Schriften'))
			if (pending.length === 0) return
		}
		if (Date.now() > deadline)
			throw new Error(
				t(
					`Not loaded: ${pending.slice(0, 5).join(', ')}`,
					`Nicht geladen: ${pending.slice(0, 5).join(', ')}`,
				),
			)
		await new Promise((resolve) => setTimeout(resolve, 100))
	}
}
