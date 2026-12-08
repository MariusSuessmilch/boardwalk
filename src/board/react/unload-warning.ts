/**
 * `beforeunload` (Neuladen, Tab schließen): Der Browser fragt nach, genau dann, wenn lokale Änderungen noch nicht beim
 * Server bestätigt sind. Vorher geht die gedrosselte Texteingabe in den Store, damit sie mitzählt. Gibt das Abmelden
 * zurück.
 */
export function warnBeforeUnload(flush: () => void, unsent: () => boolean): () => void {
	const onBeforeUnload = (event: BeforeUnloadEvent) => {
		flush()
		if (!unsent()) return
		event.preventDefault()
		// ältere Browser fragen nur mit gesetztem returnValue nach
		event.returnValue = ''
	}
	window.addEventListener('beforeunload', onBeforeUnload)
	return () => window.removeEventListener('beforeunload', onBeforeUnload)
}
