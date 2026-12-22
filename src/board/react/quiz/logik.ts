/**
 * Zustand und Bedienung eines Quiz für eine Person, ohne Darstellung: dieselbe Logik trägt die Karte auf der Folie
 * (QuizKarte.tsx) und das Blatt auf dem Handy (QuizSheet.tsx).
 */
import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react'
import { quizSchluessel } from '../../../../server/board/quiz-protokoll'
import type { ContentFrame, ContentQuiz } from '../../content/types'
import { quizAufloesen, quizBeenden, quizStarten, quizWeiter, quizZuruecksetzen } from '../../sync'
import { useHiddenSet } from '../kurs/hooks'
import { kursWrite } from '../kurs/write'
import { BESTAETIGUNG_MS, quizAnsicht, type QuizAktion } from './ansicht'
import { useQuizDatei } from './datei'
import { quizFarben } from './farben'
import { useKanalStand, useQuizStand, useQuizSteuerung } from './hooks'
import { QuizKontext } from './kontext'
import { lokaleSumme, lokalerStaffStand } from './lokal'
import { t } from '../../../i18n'

/** Wie lange (ms) ein Knopf nach einem Klick gesperrt bleibt: zwei Trainer, doppelte Klicks. */
const SPERRE_MS = 300
const NAMEN_KEY = 'kurs-board-quiz-namen'

function leseNamen(): boolean {
	try {
		return localStorage.getItem(NAMEN_KEY) === '1'
	} catch {
		return false
	}
}

function merkeNamen(an: boolean): void {
	try {
		localStorage.setItem(NAMEN_KEY, an ? '1' : '0')
	} catch {
		// ohne Speicher gilt die Wahl nur bis zum Neuladen
	}
}

export function useQuizLogik(frame: Pick<ContentFrame, 'id'>, quiz: ContentQuiz) {
	const k = useContext(QuizKontext)
	const schluessel = quizSchluessel(frame.id, quiz.nr)
	const { datei, fehler: dateiFehler, nochmal } = useQuizDatei(quiz.url)
	const steuerung = useQuizSteuerung(k.kurs, schluessel)
	const stand = useQuizStand(k.kurs, schluessel)
	const kanal = useKanalStand(k.kanal, schluessel)
	const [namenZeigen, setNamenZeigen] = useState(leseNamen)
	const [rueckfrageBei, setRueckfrageBei] = useState<string | null>(null)
	const [gesperrt, setGesperrt] = useState(false)
	const sperreTimer = useRef(0)
	// Zeitpunkt für „nicht gesendet“: nur beim Einhängen und nach Ablauf der Bestätigungsfrist neu genommen
	const [jetzt, setJetzt] = useState(Date.now)
	const farben = quizFarben(quiz.akzent, quiz.akzentDunkel)
	const farbVariablen = {
		'--quiz-akzent': farben.akzent,
		'--quiz-akzent-text': farben.text,
		'--quiz-auf-akzent': farben.aufAkzent,
		'--quiz-start': farben.start,
		'--quiz-auf-start': farben.aufStart,
	} as CSSProperties

	const rolle = k.staff || k.dev ? 'staff' : 'teilnehmer'
	// Ausgeblendete Folie: Teilnehmende bekommen die Karte gar nicht (die Abdeckung verdeckt sie nur, Tab erreichte die Knöpfe).
	const ausgeblendet = useHiddenSet(k.kurs).has(frame.id)
	// Eine offene Rückfrage gilt nur für den Durchlauf und die Phase, in der sie gestellt wurde.
	const zustand = steuerung ? `${steuerung.lauf}/${steuerung.phase}` : ''
	const rueckfrage = rueckfrageBei === zustand
	const setRueckfrage = (an: boolean) => setRueckfrageBei(an ? zustand : null)
	// Ohne Verbindung steuert niemand das Quiz: Der Klick käme erst nach dem Wiederverbinden an und würfe alle zurück,
	// wenn inzwischen jemand anderes weitergemacht hat.
	const getrennt = !k.dev && (k.status === 'offline' || k.haengt)
	const ansicht = quizAnsicht({
		datei,
		dateiFehler,
		info: { hash: quiz.hash, anzahl: quiz.anzahl },
		steuerung,
		// Lokaler Lauf (Dev): Summe und Staff-Stand aus der eigenen Antwort statt vom Server
		stand: k.dev ? lokaleSumme(steuerung, kanal.meine) : stand,
		rolle,
		schreibbar: k.dev || (k.schreibbar && !getrennt),
		verbunden: kanal.verbunden,
		dev: k.dev,
		vorlage: k.vorlage,
		meine: kanal.meine,
		staff: k.dev ? lokalerStaffStand(schluessel, steuerung, kanal.meine) : kanal.staff,
		ausstehend: kanal.ausstehend,
		fehler: kanal.fehler,
		jetzt,
		namenZeigen,
		rueckfrage,
		nurLesenHinweis:
			getrennt && k.schreibbar
				? t(
						'No connection. You can go on as soon as it is back.',
						'Keine Verbindung. Es geht weiter, sobald sie wieder steht.',
					)
				: k.nurLesenHinweis,
	})

	// Eine unbestätigte Antwort gilt nach BESTAETIGUNG_MS als nicht gesendet: dann neu zeichnen.
	const seit = kanal.ausstehend?.seit
	useEffect(() => {
		if (seit === undefined) return
		const rest = Math.max(0, seit + BESTAETIGUNG_MS + 1 - Date.now())
		const id = window.setTimeout(() => setJetzt(Date.now()), rest)
		return () => window.clearTimeout(id)
	}, [seit])

	useEffect(() => () => window.clearTimeout(sperreTimer.current), [])

	const sperren = () => {
		setGesperrt(true)
		window.clearTimeout(sperreTimer.current)
		sperreTimer.current = window.setTimeout(() => setGesperrt(false), SPERRE_MS)
	}

	const aktion = (a: QuizAktion) => {
		if (a === 'nochmal') return nochmal()
		if (a === 'namen') {
			const an = !namenZeigen
			setNamenZeigen(an)
			merkeNamen(an)
			return
		}
		if (a === 'abbrechen') return setRueckfrage(false)
		if (a === 'zuruecksetzen') return setRueckfrage(true)
		const kurs = k.kurs
		if (!kurs || gesperrt) return
		const info = { hash: quiz.hash, anzahl: quiz.anzahl }
		const aktuell = kurs.getQuiz(schluessel)
		sperren()
		if (a === 'bestaetigen') {
			setRueckfrage(false)
			kursWrite(() => kurs.setQuiz(schluessel, quizZuruecksetzen(aktuell, info)))
			return
		}
		const naechste =
			a === 'starten'
				? quizStarten(aktuell, info)
				: a === 'aufloesen'
					? quizAufloesen(aktuell)
					: a === 'weiter'
						? quizWeiter(aktuell)
						: quizBeenden(aktuell)
		if (naechste) kursWrite(() => kurs.setQuiz(schluessel, naechste))
	}

	const antworten = (index: 0 | 1 | 2 | 3) => {
		if (!k.kanal || !steuerung || steuerung.phase !== 'frage') return
		const a = ansicht.antworten[index]
		if (!a || a.gesperrt) return
		// Dieselbe Wahl noch einmal tippen: nur erneut senden, wenn sie nicht angekommen ist.
		if (a.gewaehlt && (ansicht.status?.art === 'gesendet' || ansicht.status?.art === 'sendet'))
			return
		k.kanal.antworten({
			quiz: schluessel,
			lauf: steuerung.lauf,
			hash: steuerung.hash,
			frage: steuerung.frage,
			antwort: index,
		})
	}

	return {
		schluessel,
		rolle,
		ansicht,
		namenZeigen,
		gesperrt,
		farbVariablen,
		/** Ausgeblendete Folie: Teilnehmende bekommen das Quiz nicht */
		verborgen: ausgeblendet && rolle === 'teilnehmer',
		aktion,
		antworten,
	}
}
