import { useEffect, useState } from 'react'
import { initAuth, isStaff } from '../../../auth'
import {
	boardModul,
	gemerktesModul,
	gueltigesModul,
	ladeKursIndex,
	standardModul,
} from '../../content/modul'
import { useLeitfaden } from './daten'
import { oeffneKanal } from './kanal'
import { LeitfadenAnsicht } from './LeitfadenAnsicht'
import { t } from '../../../i18n'

/**
 * Route /leitfaden (eigener Chunk): der Leitfaden allein in einem Fenster, für einen zweiten Bildschirm, der beim
 * Teilen des Boards nicht im Bild ist (Nachfolger des alten /notes). Folgt der aktuellen Folie des Boards im selben
 * Browser (BroadcastChannel, kanal.ts), auch dessen Modul (Staff wechselt das Board im Menü). Rechte prüft der
 * Server: ohne Anmeldung 401, Teilnehmer 403. Erklärt der Kurs des Boards seinen Leitfaden öffentlich, meldet das Board
 * die Adresse der Datei mit; das Fenster lädt dann sie (für jede Rolle) und zeigt Besuchern ohne Staff-Rolle die Zeile
 * „für alle sichtbar“.
 */
export default function LeitfadenFenster() {
	// Das Fenster kennt das Manifest nicht. Das Modul wählt es wie das Board (?modul=, gemerkte Wahl, Anmeldung aus
	// /auth/status); meldet das Board über den Kanal ein anderes, folgt es ihm.
	const [modul, setModul] = useState<string | null>(null)
	const [url, setUrl] = useState<string | undefined>(undefined)
	/** `null`, bis die Anmeldung geklärt ist (ohne Anmeldung, etwa in der lokalen Vorschau: kein Staff) */
	const [staff, setStaff] = useState<boolean | null>(null)
	const { stand, nochmal } = useLeitfaden(
		modul !== null || url !== undefined,
		modul ?? standardModul(),
		url,
	)
	const [frameId, setFrameId] = useState<string | null | undefined>(undefined)
	const folie = stand.stand === 'ok' && frameId ? stand.folien.get(frameId) : undefined

	useEffect(() => {
		let alive = true
		initAuth().then(async (auth) => {
			// ohne Anmeldung (lokale Vorschau): Kursindex aus dem Paketordner
			if (auth.status !== 'angemeldet') await ladeKursIndex()
			if (!alive) return
			const user = auth.status === 'angemeldet' ? auth.user : null
			setStaff(user !== null && isStaff())
			const eigenes = user ? boardModul(user, location.search, false, gemerktesModul()) : null
			setModul((m) => m ?? eigenes ?? standardModul())
		})
		return () => {
			alive = false
		}
	}, [])

	useEffect(() => {
		const kanal = oeffneKanal((n) => {
			if (n.typ !== 'folie') return
			setFrameId(n.frameId)
			if (n.modul) setModul(gueltigesModul(n.modul))
			setUrl(n.url)
		})
		kanal?.senden({ typ: 'frage' })
		return () => kanal?.schliessen()
	}, [])

	useEffect(() => {
		document.title = folie
			? t(`Trainer guide · ${folie.titel}`, `Leitfaden · ${folie.titel}`)
			: t('Trainer guide', 'Leitfaden')
	}, [folie])

	return (
		<div className="lf-fenster">
			<main
				className="lf-panel"
				data-leitfaden-panel=""
				aria-label={t('Trainer guide', 'Leitfaden')}
			>
				<LeitfadenAnsicht
					stand={stand}
					frameId={frameId}
					fuerAlle={url !== undefined && staff === false}
					onNochmal={nochmal}
				/>
			</main>
		</div>
	)
}
