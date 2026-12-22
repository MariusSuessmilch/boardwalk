import { t } from '../../../i18n'
import {
	artFuerEndung,
	endungFuerDatei,
	erlaubteArtenText,
	GRUPPEN,
	type DateiArt,
} from '../../../../server/board/datei-arten'
import { groesseText } from '../layout'

const MIB = 1024 * 1024
/** Obergrenze fürs Dekodieren eines Fotos im Browser; die Grenze der Gruppe gilt erst für die vorbereitete Datei. */
export const BILD_DEKODIER_GRENZE_BYTES = 100 * MIB

/** Grenze für Meldungen in ganzen MB (5, 20, 50). */
function grenzeText(bytes: number): string {
	return `${Math.round(bytes / 1024 / 1024)} MB`
}

/**
 * Prüft eine Datei vor dem Hochladen: erlaubte Art (Endung aus dem Namen, nur sonst aus dem MIME-Typ), nicht leer,
 * nicht über der Grenze ihrer Gruppe. Ergibt die Endung und Art oder eine fertige Meldung für die Person.
 */
export function pruefeDatei(file: File): { endung: string; art: DateiArt } | { meldung: string } {
	const endung = endungFuerDatei(file.name, file.type)
	const art = endung ? artFuerEndung(endung) : undefined
	if (!endung || !art) return { meldung: meldungFuerFehler('art-nicht-erlaubt', file.name) }
	if (file.size === 0) return { meldung: meldungFuerFehler('leer', file.name) }
	// Bilder werden vor dem Upload verkleinert: erst die vorbereitete Datei misst sich an der Grenze der Gruppe
	const grenze =
		art.gruppe === 'bild' ? BILD_DEKODIER_GRENZE_BYTES : GRUPPEN[art.gruppe].grenzeBytes
	if (file.size > grenze) {
		return { meldung: meldungFuerFehler('zu-gross', file.name, { endung, groesse: file.size }) }
	}
	return { endung, art }
}

export interface FehlerZusatz {
	/** HTTP-Status der Antwort (wenn der Server keinen `grund` nennt) */
	status?: number
	/** Endung der Datei (bestimmt Gruppe und Grenze in den Texten) */
	endung?: string
	/** Größe der Datei in Bytes */
	groesse?: number
	/** Grenze laut Server in Bytes */
	grenzeBytes?: number
	/** `Retry-After` in Sekunden */
	retryAfter?: number
}

/** Meldung für die Person zu einem Ablehnungsgrund (`grund` des Servers oder des Clients, sonst nach `status`). */
export function meldungFuerFehler(
	grund: string | undefined,
	name: string,
	extra: FehlerZusatz = {},
): string {
	const n = t(`“${name}”`, `„${name}“`)
	const art = extra.endung ? artFuerEndung(extra.endung) : undefined
	const g = grund ?? (extra.status === 413 ? 'zu-gross' : extra.status === 429 ? 'zu-viele' : '')
	switch (g) {
		case 'art-nicht-erlaubt':
		case 'typ-ungueltig':
		case 'endung-ungueltig':
			return t(
				`You cannot upload ${n}. You can use ${erlaubteArtenText('en')}.`,
				`${n} lässt sich nicht hochladen. Erlaubt sind ${erlaubteArtenText('de')}.`,
			)
		case 'zu-gross': {
			const gruppe = art ? GRUPPEN[art.gruppe] : undefined
			const grenze = extra.grenzeBytes ?? gruppe?.grenzeBytes
			const groesse = extra.groesse === undefined ? '' : ` (${groesseText(extra.groesse)})`
			if (!gruppe || grenze === undefined)
				return t(`${n} is too big${groesse}.`, `${n} ist zu groß${groesse}.`)
			return t(
				`${n} is too big${groesse}. The limit for ${gruppe.inMeldungEn} is ${grenzeText(grenze)}.`,
				`${n} ist zu groß${groesse}. Erlaubt sind bei ${gruppe.inMeldung} höchstens ${grenzeText(grenze)}.`,
			)
		}
		case 'leer':
			return t(`${n} is empty.`, `${n} ist leer.`)
		case 'inhalt-passt-nicht':
			if (art?.gruppe === 'text') {
				const tipp =
					art.endung === 'csv'
						? t(
								' In Excel, choose “CSV UTF-8” when you save.',
								' In Excel beim Speichern „CSV UTF-8“ wählen.',
							)
						: ''
				return t(
					`${n} is not a valid text file (UTF-8).${tipp}`,
					`${n} ist keine gültige Textdatei (UTF-8).${tipp}`,
				)
			}
			return t(
				`The content of ${n} does not match the ending .${extra.endung ?? ''}.`,
				`Der Inhalt von ${n} passt nicht zur Endung .${extra.endung ?? ''}.`,
			)
		case 'raum-voll':
			return t(
				'This board has no storage space left. Please tell your trainer.',
				'Der Speicherplatz dieses Boards ist voll. Bitte die Trainerin oder den Trainer ansprechen.',
			)
		case 'zu-viele': {
			const min = Math.max(1, Math.ceil((extra.retryAfter ?? 0) / 60))
			return t(
				`Too many uploads in a short time. Please try again in ${min === 1 ? '1 minute' : `${min} minutes`}.`,
				`Zu viele Uploads in kurzer Zeit. Bitte in ${min === 1 ? '1 Minute' : `${min} Minuten`} erneut versuchen.`,
			)
		}
		case 'nicht-angemeldet':
		case 'keine-berechtigung':
			return t(
				'Upload not allowed (check that you are signed in).',
				'Hochladen nicht erlaubt (Anmeldung prüfen).',
			)
		default:
			if (extra.status === 401 || extra.status === 403) {
				return t(
					'Upload not allowed (check that you are signed in).',
					'Hochladen nicht erlaubt (Anmeldung prüfen).',
				)
			}
			return t(
				`Could not upload ${n}. Please try again.`,
				`${n} konnte nicht hochgeladen werden. Bitte erneut versuchen.`,
			)
	}
}
