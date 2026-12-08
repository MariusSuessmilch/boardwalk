import { lazy, Suspense } from 'react'
import type { LeitfadenProps } from './Leitfaden'

// Eigener Chunk: ohne öffentlichen Leitfaden laden ihn Teilnehmer nie, Staff erst nach whoami.
const Leitfaden = lazy(() => import('./Leitfaden'))

/**
 * Leitfaden im Board für angemeldete Trainer und Freelancer (Rolle aus whoami). Teilnehmer bekommen weder Panel-Code
 * noch Daten; die Daten lädt das Panel erst beim ersten Öffnen. Ausnahme: Erklärt der Kurs seinen Leitfaden öffentlich
 * (`url` = `manifest.leitfaden.url`), gilt das für jede Rolle (Gäste, Teilnehmer, lokale Vorschau), und alle laden die
 * Datei des Pakets; Besucher ohne Staff-Rolle sehen dazu den Hinweis oben im Panel.
 */
export function LeitfadenSlot({ staff, ...props }: LeitfadenProps & { staff: boolean }) {
	if (!staff && !props.url) return null
	return (
		<Suspense fallback={null}>
			<Leitfaden {...props} fuerAlle={!staff} />
		</Suspense>
	)
}
