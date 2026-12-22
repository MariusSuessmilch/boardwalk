/**
 * Reine Ableitung der Quiz-Karte: aus dem Zustand (Fragedatei, Steuerung, Summen, eigene Antworten, Staff-Daten,
 * Verbindung) wird beschrieben, was die Karte zeigt, welche Knöpfe sie hat und was sie sagt. Plan
 * docs/superpowers/plans/2026-11-21-quiz.md, Abschnitt 5. Keine React-Abhängigkeit, damit alle Fälle ohne DOM prüfbar sind.
 * Die Wortlaute der Meldungen stehen hier.
 */
import type {
	QuizAntwortwert,
	QuizStaffNachricht,
	QuizStaffPerson,
	QuizSteuerung,
	QuizSumme,
} from '../../../../server/board/quiz-protokoll'
import type { QuizDatei } from '../../content/types'
import type { QuizAusstehend, QuizKanalFehler } from '../../sync'
import { locale, t } from '../../../i18n'

export type QuizArt =
	'laedt' | 'fehler' | 'geaendert' | 'bereit' | 'frage' | 'aufgeloest' | 'beendet'
export type QuizAktion =
	| 'starten'
	| 'aufloesen'
	| 'weiter'
	| 'beenden'
	| 'zuruecksetzen'
	| 'namen'
	| 'bestaetigen'
	| 'abbrechen'
	| 'nochmal'
export type StatusArt =
	'waehlen' | 'sendet' | 'gesendet' | 'nicht-gesendet' | 'offline' | 'zu-spaet'
export type Ergebnisart = 'richtig' | 'falsch' | 'keine'

/** Sekunden ohne Bestätigung, nach denen eine Antwort als nicht gesendet gilt. */
export const BESTAETIGUNG_MS = 5000
/** Listen ohne Scrollen: Höchstzahlen, der Rest steht als „+ n weitere“. */
export const MAX_FEHLT = 12
export const MAX_NAMEN_JE_ZEILE = 8
export const MAX_PERSONEN = 30

export interface AnsichtEingabe {
	/** Fragedatei; `null`, solange sie lädt oder nicht lesbar ist (`dateiFehler`). */
	datei: QuizDatei | null
	dateiFehler: boolean
	/** `hash` und `anzahl` aus `ContentQuiz` des eigenen Manifests */
	info: { hash: string; anzahl: number }
	steuerung: QuizSteuerung | null
	stand: QuizSumme | null
	rolle: 'staff' | 'teilnehmer'
	/** Staff: das Kurs-Dokument ist beschreibbar */
	schreibbar: boolean
	/** Teilnehmende: Kanal verbunden */
	verbunden: boolean
	/** Dev ohne Anmeldung: lokaler Lauf im Speicher, Staff spielt mit (ein Teilnehmer: man selbst) */
	dev: boolean
	/** Vorlage (Probelauf): Staff spielt mit; der Server entscheidet, die Karte spiegelt es nur */
	vorlage: boolean
	meine: { lauf: string; antworten: QuizAntwortwert[] } | null
	staff: QuizStaffNachricht | null
	ausstehend: QuizAusstehend | null
	fehler: QuizKanalFehler | null
	jetzt: number
	namenZeigen: boolean
	rueckfrage: boolean
	/** Fußzeile für Staff ohne Schreibrecht, je nach Ort („In der Vorlage steuern Trainer das Quiz.“) */
	nurLesenHinweis: string
}

export interface AntwortAnsicht {
	index: 0 | 1 | 2 | 3
	buchstabe: 'A' | 'B' | 'C' | 'D'
	text: string
	/** nicht klickbar */
	gesperrt: boolean
	/** meine Wahl in der laufenden Frage */
	gewaehlt: boolean
	/** erst ab Auflösung */
	richtig: boolean
	/** meine Antwort nach der Auflösung */
	eigene: boolean
	/** „Deine Wahl“, „Richtig“ oder „Deine Antwort“ */
	marke: string | null
	/** nach der Auflösung: Zahl der Antworten; `null`, solange die Verteilung fehlt */
	anzahl: number | null
	prozent: number | null
	/** Staff nach „Namen zeigen“: wer das gewählt hat (höchstens 8) */
	namen: string[] | null
	weitereNamen: number
}

export interface JeFrage {
	richtig: number
	antworten: number
	prozent: number
}

export interface PersonZeile {
	userId: string
	anzeige: string
	jeFrage: Ergebnisart[]
	richtig: number
}

export interface Ansicht {
	art: QuizArt
	rolle: 'staff' | 'teilnehmer'
	ueberzeile: string
	titel: string
	frage: string | null
	punkte: ('offen' | 'aktuell' | 'fertig')[]
	/** Wortlaut aller Fragen, für das Ergebnis am Ende */
	fragen: string[]
	antworten: AntwortAnsicht[]
	begruendung: string | null
	status: { art: StatusArt; text: string } | null
	zaehler: { antworten: number; gesamt: number | null; text: string } | null
	fehlt: { anzahl: number; namen: string[]; weitere: number } | null
	/** Knöpfe in Reihenfolge; der letzte ist der Hauptknopf (dunkel) */
	aktionen: QuizAktion[]
	hauptAktion: 'starten' | 'aufloesen' | 'weiter' | 'beenden' | null
	fuss: string | null
	rueckfrage: boolean
	ergebnis: { richtig: number; gesamt: number; jeFrage: Ergebnisart[]; text: string } | null
	uebersicht: {
		jeFrage: JeFrage[]
		anzahlPersonen: number
		personen: { zeilen: PersonZeile[]; weitere: number } | null
	} | null
	hinweis: string | null
}

const MEINE_LAEDT = t('Loading your answers …', 'Deine Antworten werden geladen …')

const BUCHSTABEN = ['A', 'B', 'C', 'D'] as const
const INDIZES = [0, 1, 2, 3] as const

/** Zeile auf der Karte, wenn Staff mitspielt: lokaler Lauf im Dev-Server bzw. Probelauf in der Vorlage. */
export const HINWEIS_LOKAL = t(
	'Local preview. Answers stay in this browser tab only.',
	'Lokale Vorschau. Antworten bleiben nur in diesem Browser-Tab.',
)
export const HINWEIS_PROBELAUF = t(
	'Trial run in the template. Course boards start without these answers.',
	'Probelauf in der Vorlage. Kurs-Boards starten ohne diese Antworten.',
)
/** Zeile auf der Karte für Staff im Kurs-Board: warum sich hier keine Antwort anklicken lässt. */
export const HINWEIS_LEITUNG = t(
	'You lead the quiz. Your group answers on their own devices.',
	'Du leitest das Quiz. Deine Gruppe antwortet auf ihren eigenen Geräten.',
)
export const HINWEIS_LEITUNG_ALLEIN = t(
	'Your group answers here. To try it yourself, open the group link in a private window.',
	'Hier antwortet deine Gruppe. Zum Ausprobieren öffne den Gruppenlink in einem privaten Fenster.',
)

const NICHT_GESENDET = t(
	'Not sent. Tap your answer again.',
	'Nicht gesendet. Tippe deine Antwort noch einmal an.',
)
const NICHT_GESPEICHERT = t(
	'Your answer could not be saved. Reload the page and try again.',
	'Die Antwort ließ sich nicht speichern. Lade die Seite neu und versuche es noch einmal.',
)

/** Text zu einer Ablehnung des Servers während die Frage läuft. */
function fehlerText(grund: QuizKanalFehler['grund']): string {
	switch (grund) {
		case 'zu-schnell':
			return t(
				'Too many answers in a short time. Wait a moment, then tap again.',
				'Zu viele Antworten kurz hintereinander. Warte einen Moment und tippe dann noch einmal.',
			)
		case 'voll':
			return t(
				'This quiz cannot take any more participants. Please tell your trainer.',
				'Dieses Quiz nimmt keine weiteren Teilnehmenden an. Sag der Kursleitung Bescheid.',
			)
		case 'ungueltig':
		case 'server':
			return NICHT_GESPEICHERT
		default:
			return NICHT_GESENDET
	}
}

const de = (a: string, b: string) => a.localeCompare(b, locale)

/** Eigenes Ergebnis aus meinen Antworten (Index = Frage). */
export function eigenesErgebnis(datei: QuizDatei, antworten: readonly QuizAntwortwert[]) {
	const jeFrage: Ergebnisart[] = datei.fragen.map((f, i) => {
		const a = antworten[i] ?? null
		return a === null ? 'keine' : a === f.richtig ? 'richtig' : 'falsch'
	})
	return {
		richtig: jeFrage.filter((x) => x === 'richtig').length,
		gesamt: datei.fragen.length,
		beantwortet: jeFrage.filter((x) => x !== 'keine').length,
		jeFrage,
	}
}

/** Je Frage: Richtige unter den Antworten, in Prozent gerundet. */
export function uebersichtJeFrage(
	datei: QuizDatei,
	personen: readonly QuizStaffPerson[],
): JeFrage[] {
	return datei.fragen.map((f, i) => {
		let antworten = 0
		let richtig = 0
		for (const p of personen) {
			const a = p.antworten[i] ?? null
			if (a === null) continue
			antworten++
			if (a === f.richtig) richtig++
		}
		return { richtig, antworten, prozent: antworten ? Math.round((richtig / antworten) * 100) : 0 }
	})
}

/** Je Person mit mindestens einer Antwort, nach Name, höchstens `MAX_PERSONEN` Zeilen. */
export function uebersichtJePerson(datei: QuizDatei, personen: readonly QuizStaffPerson[]) {
	const alle: PersonZeile[] = personen
		.filter((p) => p.antworten.some((a) => a !== null))
		.map((p) => {
			const e = eigenesErgebnis(datei, p.antworten)
			return { userId: p.userId, anzeige: p.anzeige, jeFrage: e.jeFrage, richtig: e.richtig }
		})
		.sort((a, b) => de(a.anzeige, b.anzeige))
	return { zeilen: alle.slice(0, MAX_PERSONEN), weitere: Math.max(0, alle.length - MAX_PERSONEN) }
}

const geantwortet = (n: number) =>
	n === 1
		? t('1 person has answered', '1 hat geantwortet')
		: t(`${n} people have answered`, `${n} haben geantwortet`)

const antwortWert = (p: QuizStaffPerson, frage: number) => p.antworten[frage] ?? null

function leer(art: QuizArt, e: AnsichtEingabe): Ansicht {
	return {
		art,
		rolle: e.rolle,
		ueberzeile: '',
		titel: e.datei?.titel ?? '',
		frage: null,
		punkte: [],
		fragen: e.datei?.fragen.map((f) => f.frage) ?? [],
		antworten: [],
		begruendung: null,
		status: null,
		zaehler: null,
		fehlt: null,
		aktionen: [],
		hauptAktion: null,
		fuss: null,
		rueckfrage: false,
		ergebnis: null,
		uebersicht: null,
		hinweis: null,
	}
}

export function quizAnsicht(e: AnsichtEingabe): Ansicht {
	if (!e.datei) {
		if (!e.dateiFehler) return leer('laedt', e)
		return {
			...leer('fehler', e),
			fuss: t(
				'The questions cannot be loaded right now.',
				'Die Fragen lassen sich gerade nicht laden.',
			),
			aktionen: ['nochmal'],
		}
	}
	const datei = e.datei
	const staff = e.rolle === 'staff'
	const kannSteuern = staff && e.schreibbar
	const s = e.steuerung
	const n = datei.fragen.length
	// Staff spielt mit, wo kein Kurs läuft: im lokalen Lauf (Dev) und im Probelauf der Vorlage. Im Kurs-Board nie.
	const mitspielen = staff && (e.dev || e.vorlage)
	const spielt = !staff || mitspielen
	const hinweis = mitspielen ? (e.dev ? HINWEIS_LOKAL : HINWEIS_PROBELAUF) : null
	const nurLesen = staff && !e.schreibbar ? e.nurLesenHinweis : null

	// Rückfrage zum Zurücksetzen ersetzt die Knöpfe (kein Browser-Dialog: Touch, Bildschirmfreigabe).
	const mitRueckfrage = (a: Ansicht): Ansicht =>
		kannSteuern && e.rueckfrage && a.aktionen.includes('zuruecksetzen')
			? {
					...a,
					rueckfrage: true,
					aktionen: ['abbrechen', 'bestaetigen'],
					hauptAktion: null,
					fuss: t(
						'Delete all answers from this round and start again?',
						'Alle Antworten dieses Durchlaufs löschen und neu beginnen?',
					),
				}
			: a

	// Andere Fragen (Hash) oder eine Datei mit anderer Fragenzahl als die Steuerung: nicht klemmen, neu laden.
	if (s && (s.hash !== e.info.hash || s.anzahl !== n)) {
		return mitRueckfrage({
			...leer('geaendert', e),
			ueberzeile: 'Quiz',
			fuss: kannSteuern
				? t(
						'The questions have changed. Reload the page. Or reset the quiz to use the new questions.',
						'Die Fragen haben sich geändert. Lade die Seite neu. Oder setz das Quiz zurück, dann gilt der neue Stand.',
					)
				: (nurLesen ??
					t(
						'The questions have changed. Reload the page.',
						'Die Fragen haben sich geändert. Lade die Seite neu.',
					)),
			aktionen: kannSteuern ? ['zuruecksetzen'] : [],
			hinweis,
		})
	}

	if (!s || s.phase === 'bereit') {
		return {
			...leer('bereit', e),
			ueberzeile: t(
				`Quiz with ${n} ${n === 1 ? 'question' : 'questions'}`,
				`Quiz mit ${n} ${n === 1 ? 'Frage' : 'Fragen'}`,
			),
			punkte: datei.fragen.map(() => 'offen'),
			aktionen: kannSteuern ? ['starten'] : [],
			hauptAktion: kannSteuern ? 'starten' : null,
			fuss: kannSteuern
				? null
				: (nurLesen ?? t('The trainer starts the quiz.', 'Die Kursleitung startet das Quiz.')),
			hinweis,
		}
	}

	const f = Math.min(Math.max(s.frage, 0), n - 1)
	const frage = datei.fragen[f]!
	const meineListe = e.meine && e.meine.lauf === s.lauf ? e.meine.antworten : []
	// „Noch unbekannt“ (quiz-meine fehlt oder gehört zu einem anderen Lauf) ist nicht „keine Antwort“.
	const meineUnbekannt = e.verbunden && !(e.meine && e.meine.lauf === s.lauf)
	const passenderStand = e.stand && e.stand.lauf === s.lauf && e.stand.frage === f ? e.stand : null
	const personen = e.staff && e.staff.lauf === s.lauf ? e.staff.personen : null

	if (s.phase === 'beendet') {
		const basis: Ansicht = {
			...leer('beendet', e),
			ueberzeile: staff ? t('Quiz ended', 'Quiz beendet') : t('Your result', 'Dein Ergebnis'),
			punkte: datei.fragen.map(() => 'fertig'),
			hinweis,
		}
		if (staff) {
			const mit = personen?.filter((p) => p.antworten.some((a) => a !== null)) ?? []
			return mitRueckfrage({
				...basis,
				zaehler: personen
					? {
							antworten: mit.length,
							gesamt: null,
							text: t(
								`${mit.length} ${mit.length === 1 ? 'person' : 'people'} took part`,
								`${mit.length} ${mit.length === 1 ? 'hat' : 'haben'} mitgemacht`,
							),
						}
					: null,
				uebersicht: personen
					? {
							jeFrage: uebersichtJeFrage(datei, personen),
							anzahlPersonen: mit.length,
							personen: e.namenZeigen ? uebersichtJePerson(datei, personen) : null,
						}
					: null,
				aktionen: kannSteuern ? ['namen', 'zuruecksetzen'] : ['namen'],
				fuss: nurLesen,
			})
		}
		if (meineUnbekannt) return { ...basis, fuss: MEINE_LAEDT }
		const erg = eigenesErgebnis(datei, meineListe)
		return {
			...basis,
			ergebnis: {
				richtig: erg.richtig,
				gesamt: erg.gesamt,
				jeFrage: erg.jeFrage,
				text: t(
					`${erg.richtig} of ${erg.gesamt} correct`,
					`${erg.richtig} von ${erg.gesamt} richtig`,
				),
			},
			fuss: erg.beantwortet
				? t('Thanks for taking part.', 'Danke fürs Mitmachen.')
				: t(
						'You did not answer any question in this round.',
						'Du hast in diesem Durchlauf keine Frage beantwortet.',
					),
		}
	}

	const aufgeloest = s.phase === 'aufgeloest'
	const punkte = datei.fragen.map((_, i): 'offen' | 'aktuell' | 'fertig' =>
		i < f ? 'fertig' : i === f ? 'aktuell' : 'offen',
	)
	const meinWert = meineListe[f] ?? null
	// Antworten und Ablehnungen aus einem früheren Lauf gelten im neuen nicht.
	const offen =
		e.ausstehend && e.ausstehend.lauf === s.lauf && e.ausstehend.frage === f && !aufgeloest
			? e.ausstehend
			: null
	const gewaehlt: QuizAntwortwert = offen ? offen.antwort : meinWert
	const verteilung = aufgeloest && passenderStand ? passenderStand.verteilung : null
	const summeAntworten = verteilung ? verteilung.reduce((a, b) => a + b, 0) : 0

	const antworten: AntwortAnsicht[] = INDIZES.map((i) => {
		const richtig = aufgeloest && i === frage.richtig
		const eigene = spielt && aufgeloest && meinWert === i
		const anzahl = verteilung ? verteilung[i]! : null
		let namen: string[] | null = null
		let weitereNamen = 0
		if (staff && aufgeloest && e.namenZeigen && personen) {
			const alle = personen
				.filter((p) => antwortWert(p, f) === i)
				.map((p) => p.anzeige)
				.sort(de)
			namen = alle.slice(0, MAX_NAMEN_JE_ZEILE)
			weitereNamen = Math.max(0, alle.length - MAX_NAMEN_JE_ZEILE)
		}
		const wahl = spielt && !aufgeloest && gewaehlt === i
		return {
			index: i,
			buchstabe: BUCHSTABEN[i],
			text: frage.antworten[i],
			gesperrt: aufgeloest || !spielt || !e.verbunden,
			gewaehlt: wahl,
			richtig,
			eigene,
			marke: richtig
				? t('Correct', 'Richtig')
				: eigene
					? t('Your answer', 'Deine Antwort')
					: wahl
						? t('Your choice', 'Deine Wahl')
						: null,
			anzahl,
			prozent:
				anzahl !== null ? (summeAntworten ? Math.round((anzahl / summeAntworten) * 100) : 0) : null,
			namen,
			weitereNamen,
		}
	})

	const basis: Ansicht = {
		...leer(aufgeloest ? 'aufgeloest' : 'frage', e),
		ueberzeile: t(`Question ${f + 1} of ${n}`, `Frage ${f + 1} von ${n}`),
		titel: datei.titel,
		frage: frage.frage,
		punkte,
		antworten,
		begruendung: aufgeloest ? frage.begruendung : null,
		hinweis,
	}

	// Status und Fußzeile für alle, die antworten (Teilnehmende; Staff beim Mitspielen)
	const fehlerZurFrage =
		e.fehler &&
		e.fehler.grund !== 'anderer-lauf' &&
		(e.fehler.lauf === undefined || e.fehler.lauf === s.lauf) &&
		(e.fehler.frage === undefined || e.fehler.frage === f)
			? e.fehler
			: null
	let status: Ansicht['status'] = null
	if (!e.verbunden) {
		status = {
			art: 'offline',
			text: t(
				'No connection. You can answer again once the board is connected.',
				'Keine Verbindung. Deine Antwort geht erst wieder, wenn das Board verbunden ist.',
			),
		}
	} else if (aufgeloest) {
		if (
			fehlerZurFrage &&
			fehlerZurFrage.frage === f &&
			(fehlerZurFrage.grund === 'nicht-offen' || fehlerZurFrage.grund === 'andere-frage')
		) {
			status = {
				art: 'zu-spaet',
				text: t(
					'Too late: the answer has already been shown.',
					'Zu spät: Die Frage ist schon aufgelöst.',
				),
			}
		}
	} else if (offen) {
		status =
			e.jetzt - offen.seit > BESTAETIGUNG_MS
				? { art: 'nicht-gesendet', text: NICHT_GESENDET }
				: { art: 'sendet', text: t('Sending …', 'Wird gesendet …') }
	} else if (fehlerZurFrage) {
		status = { art: 'nicht-gesendet', text: fehlerText(fehlerZurFrage.grund) }
	} else if (meinWert !== null) {
		status = {
			art: 'gesendet',
			text: t(
				'✓ Answer sent. You can change it until the answer is shown.',
				'✓ Antwort gesendet. Bis zur Auflösung kannst du sie ändern.',
			),
		}
	} else {
		status = {
			art: 'waehlen',
			text: t(
				'Choose an answer. You can change it until the answer is shown.',
				'Wähl eine Antwort. Bis zur Auflösung kannst du sie ändern.',
			),
		}
	}
	const zahl =
		!aufgeloest && passenderStand && passenderStand.antworten > 0 ? passenderStand.antworten : 0
	let fuss: string | null = null
	if (aufgeloest) {
		fuss = meineUnbekannt
			? MEINE_LAEDT
			: meinWert === null
				? t('You did not answer this question.', 'Du hast diese Frage nicht beantwortet.')
				: meinWert === frage.richtig
					? t('Correct.', 'Richtig.')
					: t(
							`Not correct. The correct answer is ${BUCHSTABEN[frage.richtig]}.`,
							`Nicht richtig. Richtig ist ${BUCHSTABEN[frage.richtig]}.`,
						)
	}
	if (staff) {
		const antwortenZahl = passenderStand
			? passenderStand.antworten
			: (personen?.filter((p) => antwortWert(p, f) !== null).length ?? 0)
		// Im Probelauf (Vorlage, lokale Vorschau) gibt es keine Gruppe, auf die man wartet: wer gerade in der Vorlage
		// ist, muss nicht mitspielen. Deshalb dort nur die Zahl der Antworten, kein „von n“, kein „Alle“, keine Liste
		// der Fehlenden.
		const gesamt =
			personen && !mitspielen
				? Math.max(
						antwortenZahl,
						personen.filter((p) => p.verbunden || antwortWert(p, f) !== null).length,
					)
				: null
		const alle = gesamt !== null && gesamt > 0 && antwortenZahl >= gesamt
		const fehltListe =
			personen && !mitspielen
				? personen
						.filter((p) => p.verbunden && antwortWert(p, f) === null)
						.map((p) => p.anzeige)
						.sort(de)
				: []
		const zaehler = aufgeloest
			? null
			: {
					antworten: antwortenZahl,
					gesamt,
					text: alle
						? t('Everyone has answered.', 'Alle haben geantwortet.')
						: gesamt === null || gesamt === 0
							? geantwortet(antwortenZahl)
							: t(
									`${antwortenZahl} of ${gesamt} have answered`,
									`${antwortenZahl} von ${gesamt} haben geantwortet`,
								),
				}
		const letzte = f + 1 >= n
		const haupt = aufgeloest ? (letzte ? 'beenden' : 'weiter') : 'aufloesen'
		return mitRueckfrage({
			...basis,
			zaehler,
			fehlt:
				!aufgeloest && !alle && fehltListe.length
					? {
							anzahl: fehltListe.length,
							namen: e.namenZeigen ? fehltListe.slice(0, MAX_FEHLT) : [],
							weitere: e.namenZeigen ? Math.max(0, fehltListe.length - MAX_FEHLT) : 0,
						}
					: null,
			aktionen: kannSteuern ? ['namen', 'zuruecksetzen', haupt] : ['namen'],
			hauptAktion: kannSteuern ? haupt : null,
			status: mitspielen ? status : null,
			fuss: nurLesen ?? (mitspielen ? fuss : null),
			hinweis:
				mitspielen || aufgeloest || nurLesen
					? hinweis
					: gesamt
						? HINWEIS_LEITUNG
						: HINWEIS_LEITUNG_ALLEIN,
		})
	}

	return {
		...basis,
		status,
		zaehler: zahl
			? {
					antworten: zahl,
					gesamt: null,
					text: geantwortet(zahl),
				}
			: null,
		fuss,
	}
}
