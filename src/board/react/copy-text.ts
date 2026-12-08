/**
 * Text in die Zwischenablage dieses Nutzers kopieren, mit Fallback: Das Board läuft auch über http (kein Secure
 * Context), dort fehlt navigator.clipboard; dann kopiert ein unsichtbares Textfeld per execCommand('copy'). Synchron
 * aus einem Klick heraus aufrufen (beide Wege brauchen die Nutzeraktivierung); das Promise meldet Erfolg oder Fehler.
 */
export async function copyText(text: string): Promise<void> {
	if (window.isSecureContext && navigator.clipboard) {
		await navigator.clipboard.writeText(text)
		return
	}
	const area = document.createElement('textarea')
	area.value = text
	area.setAttribute('readonly', '')
	area.style.position = 'fixed'
	area.style.opacity = '0'
	document.body.appendChild(area)
	area.select()
	// iOS Safari markiert über select() allein nichts.
	area.setSelectionRange(0, text.length)
	const ok = document.execCommand('copy')
	area.remove()
	if (!ok) throw new Error('Kopieren nicht möglich')
}
