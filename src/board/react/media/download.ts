import { language, t } from '../../../i18n'
import {
	artFuerSpeicherEndung,
	bereinigeDateiname,
	downloadName,
} from '../../../../server/board/datei-arten'
import { ALLE_GRUPPEN, safeAssetSrc } from './embeds'

/** Speicherendung am Ende eines geprüften Asset-Pfads. */
function speicherEndung(pfad: string): string {
	return pfad.slice(pfad.lastIndexOf('.') + 1)
}

/**
 * Name für das `download`-Attribut: bei eigenen Assets derselbe wie der des Servers (`downloadName`), bei Object-URLs
 * (Dev ohne Server) der bereinigte eigene Name. `null` bei ungültiger Quelle.
 */
export function downloadDateiname(src: unknown, name: string | undefined): string | null {
	const sicher = safeAssetSrc(src, { gruppen: ALLE_GRUPPEN })
	if (!sicher) return null
	if (sicher.startsWith('blob:')) return bereinigeDateiname(name ?? '') || t('File', 'Datei')
	const ende = speicherEndung(sicher)
	return artFuerSpeicherEndung(ende) ? downloadName(name, ende, language) : null
}

/**
 * Adresse zum Herunterladen mit dem ursprünglichen Namen: `<src>?download=<Name>`, gebaut aus der geprüften Quelle.
 * Der Server setzt daraus `Content-Disposition: attachment`. Object-URLs bleiben unverändert (nur das Attribut
 * `download` trägt dort den Namen). Gespeichert wird diese URL nie: `safeAssetSrc` lehnt Querys ab.
 */
export function downloadUrl(src: unknown, name: string | undefined): string | null {
	const sicher = safeAssetSrc(src, { gruppen: ALLE_GRUPPEN })
	if (!sicher) return null
	if (sicher.startsWith('blob:')) return sicher
	const dateiname = downloadDateiname(sicher, name)
	return dateiname ? `${sicher}?download=${encodeURIComponent(dateiname)}` : null
}
