import { useEffect, useRef, useState } from 'react'
import { useLeitfaden } from './daten'
import { oeffneKanal, type Kanal } from './kanal'
import { LeitfadenAnsicht } from './LeitfadenAnsicht'
import { t } from '../../../i18n'

/**
 * Pfad und Fenstername des Leitfaden-Fensters (Route in src/main.tsx, LeitfadenFenster.tsx). Dieselben Werte stehen in
 * buehne/BuehnenLeiste.tsx (ein gemeinsames Modul legte Rollup als eigenen kleinen Chunk an, eine Anfrage mehr beim Start).
 */
const FENSTER_URL = '/leitfaden'
const FENSTER_NAME = 'kurs-board-leitfaden'

/** Adresse des Fensters; mit Modul, damit es gleich den Leitfaden des offenen Boards lädt. */
const fensterUrl = (modul?: string) =>
	modul ? `${FENSTER_URL}?modul=${encodeURIComponent(modul)}` : FENSTER_URL

export interface LeitfadenProps {
	/** Panel sichtbar (Knopf „Leitfaden“ oben rechts) */
	offen: boolean
	/**
	 * Bühne (ich präsentiere): Ein offenes Panel blendet aus und ist nicht bedienbar, bleibt aber eingehängt; nach
	 * der Bühne steht es wieder wie vorher da (eingeklappt, Scrollstand).
	 */
	verborgen?: boolean
	/** aktuelle Folie wie in der Folien-Navigation; `null` = Übersicht */
	frameId: string | null
	/** Modul des Boards (`manifest.modul`), bestimmt den Leitfaden; ohne Angabe der Standardkurs des Kursindex */
	modul?: string
	/** Adresse des öffentlichen Leitfadens im Paket (`manifest.leitfaden.url`); ohne sie die Staff-Route des Moduls */
	url?: string
	/** Besucher ohne Staff-Rolle auf einem Board mit öffentlichem Leitfaden: Hinweis ganz oben im Panel */
	fuerAlle?: boolean
	onClose: () => void
}

/* Symbole wie in chrome/icons.tsx, hier eigenständig: Ein Import von dort würde icons.tsx aus dem Board-Chunk lösen. */
const symbol = (pfad: string, size = 18) => (
	<svg
		width={size}
		height={size}
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.7"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		<path d={pfad} />
	</svg>
)
const POP_OUT =
	'M11.5 3.5 H16.5 V8.5 M16.5 3.5 L9.5 10.5 M14.5 12 V15.5 A1 1 0 0 1 13.5 16.5 H4.5 A1 1 0 0 1 3.5 15.5 V6.5 A1 1 0 0 1 4.5 5.5 H8'
const CHEVRON = 'M5.5 8 L10 12.5 L14.5 8'
const KREUZ = 'M5 5 L15 15 M15 5 L5 15'

/** Meldet die aktuelle Folie und das Modul an offene Leitfaden-Fenster und antwortet auf deren Nachfrage. */
function useFolieMelden(
	frameId: string | null,
	modul: string | undefined,
	url: string | undefined,
): void {
	const kanalRef = useRef<Kanal | null>(null)
	const aktuell = useRef({ frameId, modul, url })

	useEffect(() => {
		const kanal = oeffneKanal((n) => {
			if (n.typ === 'frage') kanal?.senden({ typ: 'folie', ...aktuell.current })
		})
		kanalRef.current = kanal
		return () => {
			kanalRef.current = null
			kanal?.schliessen()
		}
	}, [])

	useEffect(() => {
		aktuell.current = { frameId, modul, url }
		kanalRef.current?.senden({ typ: 'folie', frameId, modul, url })
	}, [frameId, modul, url])
}

/**
 * Leitfaden im Board (eigener Chunk, Staff und, bei öffentlichem Leitfaden des Kurses, jede Rolle): Seitenpanel rechts zwischen Timer und Zoom-Leiste, einklappbar,
 * zeigt den Leitfaden der aktuellen Folie. Die Daten lädt es beim ersten Öffnen. Solange das Board offen ist, meldet
 * es die aktuelle Folie und sein Modul an das Leitfaden-Fenster („Im eigenen Fenster“, für einen zweiten Bildschirm).
 */
export default function Leitfaden({
	offen,
	verborgen = false,
	frameId,
	modul,
	url,
	fuerAlle = false,
	onClose,
}: LeitfadenProps) {
	const [eingeklappt, setEingeklappt] = useState(false)
	const { stand, nochmal } = useLeitfaden(offen, modul, url)
	useFolieMelden(frameId, modul, url)

	if (!offen) return null

	const imFenster = () => {
		const fenster = window.open(fensterUrl(modul), FENSTER_NAME, 'popup,width=560,height=900')
		// Im Board zu, damit der Leitfaden beim Teilen des Board-Fensters nicht im Bild ist
		if (fenster) onClose()
	}

	return (
		<aside
			className="lf-panel"
			data-leitfaden-panel=""
			data-eingeklappt={eingeklappt ? '' : undefined}
			data-verborgen={verborgen ? '' : undefined}
			aria-label={t('Trainer guide', 'Leitfaden')}
			aria-hidden={verborgen || undefined}
			inert={verborgen}
		>
			<LeitfadenAnsicht
				stand={stand}
				frameId={frameId}
				eingeklappt={eingeklappt}
				fuerAlle={fuerAlle}
				onNochmal={nochmal}
				aktionen={
					<>
						<button
							type="button"
							data-leitfaden-fenster=""
							aria-label={t('Open in a separate window', 'Im eigenen Fenster öffnen')}
							title={t(
								'Open in a separate window: drag it to a second screen, where others do not see it when you share your screen',
								'Im eigenen Fenster öffnen: auf einen zweiten Bildschirm ziehen, dort ist er beim Teilen nicht im Bild',
							)}
							onClick={imFenster}
						>
							{symbol(POP_OUT)}
						</button>
						<button
							type="button"
							className="lf-einklappen"
							data-leitfaden-einklappen=""
							aria-expanded={!eingeklappt}
							aria-label={
								eingeklappt
									? t('Expand trainer guide', 'Leitfaden aufklappen')
									: t('Collapse trainer guide', 'Leitfaden einklappen')
							}
							title={eingeklappt ? t('Expand', 'Aufklappen') : t('Collapse', 'Einklappen')}
							onClick={() => setEingeklappt((v) => !v)}
						>
							{symbol(CHEVRON)}
						</button>
						<button
							type="button"
							data-leitfaden-schliessen=""
							aria-label={t('Close trainer guide', 'Leitfaden schließen')}
							title={t('Close', 'Schließen')}
							onClick={onClose}
						>
							{symbol(KREUZ, 16)}
						</button>
					</>
				}
			/>
		</aside>
	)
}
