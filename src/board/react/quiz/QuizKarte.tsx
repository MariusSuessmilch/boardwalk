import {
	useContext,
	useEffect,
	useRef,
	useState,
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
} from 'react'
import { quizSchluessel } from '../../../../server/board/quiz-protokoll'
import { QUIZ_BREITE, QUIZ_HOEHE, quizFaktor } from '../../content/quiz'
import type { ContentFrame, ContentQuiz } from '../../content/types'
import { quizAufloesen, quizBeenden, quizStarten, quizWeiter, quizZuruecksetzen } from '../../sync'
import type { ZoomSource } from '../copy-buttons'
import { useHiddenSet } from '../kurs/hooks'
import { kursWrite } from '../kurs/write'
import {
	BESTAETIGUNG_MS,
	quizAnsicht,
	type AntwortAnsicht,
	type Ansicht,
	type QuizAktion,
} from './ansicht'
import { useQuizDatei } from './datei'
import { quizFarben } from './farben'
import { useKanalStand, useQuizStand, useQuizSteuerung } from './hooks'
import { QuizKontext } from './kontext'
import { lokaleSumme, lokalerStaffStand } from './lokal'
import { t } from '../../../i18n'
import './quiz.css'

interface Props {
	frame: Pick<ContentFrame, 'id'>
	quiz: ContentQuiz
	/** Zoom der Kamera, nur für die Mindestgröße der Knöpfe auf Touch (`--quiz-px`) */
	zoom?: ZoomSource
}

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

const TEXTE: Record<QuizAktion, string> = {
	starten: t('Start quiz', 'Quiz starten'),
	aufloesen: t('Show answer', 'Auflösen'),
	weiter: t('Next question', 'Nächste Frage'),
	beenden: t('End quiz', 'Quiz beenden'),
	zuruecksetzen: t('Reset', 'Zurücksetzen'),
	namen: t('Show names', 'Namen zeigen'),
	bestaetigen: t('Reset', 'Zurücksetzen'),
	abbrechen: t('Cancel', 'Abbrechen'),
	nochmal: t('Try again', 'Noch einmal'),
}

/**
 * Quiz-Karte über dem Bereich `data-quiz` einer Folie (`ContentFrame.quiz`): Staff steuert (Kurs-Dokument, Eintrag
 * `quiz`), Teilnehmende antworten über den Quiz-Kanal, alle sehen die Summen aus `quizStand`. Alles Rechnen steckt in
 * `quizAnsicht` (ansicht.ts); hier steht nur die Darstellung und die Verdrahtung. Plan
 * docs/superpowers/plans/2026-11-21-quiz.md, Abschnitt 5. Der Inhalt ist in 1080 × 746 gebaut und mit `scale` gleichmäßig
 * in die Box eingepasst; die Farben kommen aus `quiz.akzent` (farben.ts).
 */
export default function QuizKarte({ frame, quiz, zoom }: Props) {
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
	const wurzel = useRef<HTMLDivElement>(null)
	// Bezugsmaß: die Karte ist immer 1080 × 746 gebaut und wird gleichmäßig in die Box eingepasst.
	const faktor = quizFaktor(quiz.box)
	const farben = quizFarben(quiz.akzent, quiz.akzentDunkel)
	const farbVariablen = {
		'--quiz-akzent': farben.akzent,
		'--quiz-akzent-text': farben.text,
		'--quiz-auf-akzent': farben.aufAkzent,
		'--quiz-tint': farben.tint,
		'--quiz-balken': farben.balken,
	} as CSSProperties

	const rolle = k.staff || k.dev ? 'staff' : 'teilnehmer'
	// Ausgeblendete Folie: Teilnehmende bekommen die Karte gar nicht (die Abdeckung verdeckt sie nur, Tab erreichte die Knöpfe).
	const ausgeblendet = useHiddenSet(k.kurs).has(frame.id)
	// Eine offene Rückfrage gilt nur für den Durchlauf und die Phase, in der sie gestellt wurde.
	const zustand = steuerung ? `${steuerung.lauf}/${steuerung.phase}` : ''
	const rueckfrage = rueckfrageBei === zustand
	const setRueckfrage = (an: boolean) => setRueckfrageBei(an ? zustand : null)
	const ansicht = quizAnsicht({
		datei,
		dateiFehler,
		info: { hash: quiz.hash, anzahl: quiz.anzahl },
		steuerung,
		// Lokaler Lauf (Dev): Summe und Staff-Stand aus der eigenen Antwort statt vom Server
		stand: k.dev ? lokaleSumme(steuerung, kanal.meine) : stand,
		rolle,
		schreibbar: k.dev || k.schreibbar,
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
		nurLesenHinweis: k.nurLesenHinweis,
	})

	// Eine unbestätigte Antwort gilt nach BESTAETIGUNG_MS als nicht gesendet: dann neu zeichnen.
	const seit = kanal.ausstehend?.seit
	useEffect(() => {
		if (seit === undefined) return
		const rest = Math.max(0, seit + BESTAETIGUNG_MS + 1 - Date.now())
		const id = window.setTimeout(() => setJetzt(Date.now()), rest)
		return () => window.clearTimeout(id)
	}, [seit])

	// Folien-px je Bildschirm-px für die Mindestgröße der Knöpfe auf Touch (nur bei Zoomänderung gesetzt).
	useEffect(() => {
		const el = wurzel.current
		if (!el || !zoom) return
		let letzte = NaN
		const setze = (z: number) => {
			if (z === letzte || !(z > 0)) return
			letzte = z
			el.style.setProperty('--quiz-px', String(1 / (z * faktor)))
		}
		setze(zoom.camera.z)
		return zoom.subscribe((kamera) => setze(kamera.z))
	}, [zoom, faktor])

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

	const { box } = quiz
	if (ausgeblendet && rolle === 'teilnehmer') return null
	return (
		<div
			ref={wurzel}
			className="board-quiz"
			data-board-quiz={schluessel}
			data-phase={ansicht.art}
			data-rolle={rolle}
			data-sperre={gesperrt || undefined}
			style={{
				left: box.x,
				top: box.y,
				width: box.w,
				height: box.h,
				...farbVariablen,
			}}
		>
			{ansicht.art !== 'laedt' && (
				<div
					className="board-quiz-innen"
					style={{ width: QUIZ_BREITE, height: QUIZ_HOEHE, transform: `scale(${faktor})` }}
				>
					<Karte
						ansicht={ansicht}
						namenZeigen={namenZeigen}
						gesperrt={gesperrt}
						onAktion={aktion}
						onAntwort={antworten}
					/>
				</div>
			)}
		</div>
	)
}

function Karte({
	ansicht: a,
	namenZeigen,
	gesperrt,
	onAktion,
	onAntwort,
}: {
	ansicht: Ansicht
	namenZeigen: boolean
	gesperrt: boolean
	onAktion: (a: QuizAktion) => void
	onAntwort: (i: 0 | 1 | 2 | 3) => void
}) {
	const meldung = a.art === 'fehler' || a.art === 'geaendert'
	return (
		<section className="quiz-karte" data-art={a.art} onClick={gibFokusNachZeigerklickAb}>
			<header className="quiz-kopf">
				<p className="quiz-ueber">{a.ueberzeile}</p>
				{a.punkte.length > 0 && a.art !== 'bereit' && <Punkte punkte={a.punkte} />}
				{a.zaehler && a.rolle === 'staff' && (
					<p
						className="quiz-zaehler"
						data-quiz-zaehler=""
						data-antworten={a.zaehler.antworten}
						data-gesamt={a.zaehler.gesamt ?? undefined}
					>
						{a.zaehler.text}
					</p>
				)}
				{a.zaehler && a.rolle === 'teilnehmer' && (
					<p className="quiz-zaehler quiz-zaehler-leise" data-quiz-zaehler="">
						{a.zaehler.text}
					</p>
				)}
			</header>

			{a.art === 'bereit' && <Bereit a={a} />}
			{(a.art === 'frage' || a.art === 'aufgeloest') && (
				<>
					<h2 className="quiz-frage">{a.frage}</h2>
					{a.art === 'frage' ? (
						<div
							className="quiz-raster"
							role="radiogroup"
							aria-label={t('Answers', 'Antworten')}
							onKeyDown={bewegeFokusInGruppe}
						>
							{a.antworten.map((x) => (
								<AntwortKnopf key={x.index} x={x} onWahl={onAntwort} />
							))}
						</div>
					) : (
						<div className="quiz-zeilen">
							{a.antworten.map((x) => (
								<AntwortZeile key={x.index} x={x} />
							))}
						</div>
					)}
					{a.begruendung && (
						<p className="quiz-warum">
							<strong>{t('Why', 'Warum')}</strong> {a.begruendung}
						</p>
					)}
				</>
			)}
			{a.art === 'beendet' && <Beendet a={a} namenZeigen={namenZeigen} />}
			{meldung && (
				<p className="quiz-meldung" role="status">
					{a.fuss}
				</p>
			)}

			{a.fehlt && <Fehlt fehlt={a.fehlt} />}

			<footer className="quiz-fuss">
				{a.status && (
					<p
						className="quiz-status"
						role="status"
						aria-live="polite"
						data-quiz-status={a.status.art}
					>
						{a.status.text}
					</p>
				)}
				{!meldung && a.fuss && (
					<p
						className="quiz-hinweis-fuss"
						role="status"
						aria-live="polite"
						data-quiz-fuss={a.rueckfrage ? 'rueckfrage' : ''}
					>
						{a.fuss}
					</p>
				)}
				{a.hinweis && <p className="quiz-dev">{a.hinweis}</p>}
				{a.aktionen.length > 0 && (
					<div className="quiz-knoepfe">
						{a.aktionen.map((x) => (
							<button
								key={x}
								type="button"
								className="quiz-knopf"
								data-primaer={
									x === a.hauptAktion || x === 'bestaetigen' || x === 'nochmal' || undefined
								}
								data-quiz-aktion={x}
								disabled={gesperrt && x !== 'namen' && x !== 'abbrechen' && x !== 'nochmal'}
								onClick={() => onAktion(x)}
							>
								{aktionText(x, a, namenZeigen)}
							</button>
						))}
					</div>
				)}
			</footer>
		</section>
	)
}

/**
 * Ein Zeigerklick (Maus, Finger; `detail` > 0) lässt den Knopf nicht im Fokus: Sonst gehörte die Leertaste danach dem
 * Knopf statt dem Board (Verschieben), und „Namen ausblenden“ löste beim Halten der Leertaste erneut aus.
 */
function gibFokusNachZeigerklickAb(e: MouseEvent<HTMLElement>) {
	if (e.detail === 0 || !(e.target instanceof Element)) return
	const knopf = e.target.closest('button')
	if (knopf instanceof HTMLElement) knopf.blur()
}

/** Pfeiltasten in der Antwortgruppe bewegen nur den Fokus (gewählt wird mit Leertaste oder Enter), nicht die Folie. */
function bewegeFokusInGruppe(e: KeyboardEvent<HTMLElement>) {
	const vor = e.key === 'ArrowRight' || e.key === 'ArrowDown'
	if (!vor && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return
	const knoepfe = [
		...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
	]
	const jetzt = knoepfe.findIndex((b) => b === document.activeElement)
	if (jetzt < 0) return
	e.preventDefault()
	e.stopPropagation()
	knoepfe[(jetzt + (vor ? 1 : -1) + knoepfe.length) % knoepfe.length]!.focus()
}

function aktionText(x: QuizAktion, a: Ansicht, namenZeigen: boolean): string {
	if (x !== 'namen') return TEXTE[x]
	if (a.art === 'beendet') {
		return namenZeigen
			? t('Hide results per person', 'Ergebnisse je Person ausblenden')
			: t('Show results per person', 'Ergebnisse je Person zeigen')
	}
	return namenZeigen ? t('Hide names', 'Namen ausblenden') : t('Show names', 'Namen zeigen')
}

function Punkte({ punkte }: { punkte: Ansicht['punkte'] }) {
	return (
		<ol className="quiz-punkte" aria-hidden="true">
			{punkte.map((p, i) => (
				<li key={i} data-punkt={p} />
			))}
		</ol>
	)
}

function Bereit({ a }: { a: Ansicht }) {
	return (
		<>
			<h2 className="quiz-titel">{a.titel}</h2>
			<p className="quiz-text">
				{t(
					'Each question has four answers, and one of them is correct. You answer on your own.',
					'Je Frage vier Antworten, eine davon ist richtig. Du antwortest für dich.',
				)}
			</p>
			<ol className="quiz-nummern" aria-hidden="true">
				{a.punkte.map((_, i) => (
					<li key={i}>{i + 1}</li>
				))}
			</ol>
		</>
	)
}

function AntwortKnopf({ x, onWahl }: { x: AntwortAnsicht; onWahl: (i: 0 | 1 | 2 | 3) => void }) {
	return (
		<button
			type="button"
			role="radio"
			aria-checked={x.gewaehlt}
			className="quiz-antwort"
			data-quiz-antwort={x.index}
			data-gewaehlt={x.gewaehlt || undefined}
			disabled={x.gesperrt}
			onClick={() => onWahl(x.index)}
		>
			<span className="quiz-buchstabe" aria-hidden="true">
				{x.buchstabe}
			</span>
			<span className="quiz-antwort-text">{x.text}</span>
			{x.marke && <span className="quiz-marke">{x.marke}</span>}
		</button>
	)
}

function AntwortZeile({ x }: { x: AntwortAnsicht }) {
	const breite = x.prozent ?? 0
	return (
		<div
			className="quiz-zeile"
			data-quiz-antwort={x.index}
			data-richtig={x.richtig || undefined}
			data-eigene={x.eigene || undefined}
		>
			<span className="quiz-buchstabe" aria-hidden="true">
				{x.richtig ? '✓' : x.eigene ? '✗' : x.buchstabe}
			</span>
			<div className="quiz-zeile-mitte">
				<p className="quiz-antwort-text">
					<span className="quiz-sr">{x.buchstabe}: </span>
					{x.text}
					{x.marke && <span className="quiz-marke">{x.marke}</span>}
				</p>
				<div className="quiz-balken" data-quiz-balken={x.index} data-anzahl={x.anzahl ?? undefined}>
					<span className="quiz-balken-fuell" style={{ width: `${breite}%` } as CSSProperties} />
				</div>
				{x.namen && x.namen.length > 0 && (
					<p className="quiz-namen">
						{x.namen.join(' · ')}
						{x.weitereNamen > 0 ? ` · + ${x.weitereNamen}` : ''}
					</p>
				)}
			</div>
			<span className="quiz-zahl">
				{x.anzahl === null ? '' : t(`${x.anzahl} · ${x.prozent}%`, `${x.anzahl} · ${x.prozent} %`)}
			</span>
		</div>
	)
}

function Fehlt({ fehlt }: { fehlt: NonNullable<Ansicht['fehlt']> }) {
	return (
		<div className="quiz-fehlt-block">
			<p className="quiz-fehlt-kopf">
				{t(`Still missing: ${fehlt.anzahl}`, `Fehlt noch: ${fehlt.anzahl}`)}
			</p>
			{fehlt.namen.length > 0 && (
				<ul className="quiz-fehlt" data-quiz-fehlt="">
					{fehlt.namen.map((n) => (
						<li key={n}>{n}</li>
					))}
					{fehlt.weitere > 0 && (
						<li className="quiz-weitere">
							{t(`+ ${fehlt.weitere} more`, `+ ${fehlt.weitere} weitere`)}
						</li>
					)}
				</ul>
			)}
		</div>
	)
}

/** Platzhalter für „keine Antwort“: mittiger Punkt (kein Gedankenstrich), für Vorlesehilfen beschriftet. */
function KeineAntwort() {
	return (
		<span role="img" aria-label={t('no answer', 'keine Antwort')}>
			·
		</span>
	)
}

/**
 * Schriftgröße der Personentabelle in Folien-px: wenige Personen groß, viele wie bisher (`quiz.css`). Gemessen für
 * Quizze bis 8 Fragen (die Zeile „Je Frage“ darüber wächst mit der Fragenzahl); längere bleiben bei der alten Größe.
 */
function tabellenSchrift(personen: number, fragen: number): '24' | '20' | undefined {
	if (fragen > 8) return undefined
	return personen <= 8 ? '24' : personen <= 15 ? '20' : undefined
}

function Beendet({ a, namenZeigen }: { a: Ansicht; namenZeigen: boolean }) {
	if (a.ergebnis) {
		const e = a.ergebnis
		return (
			<div
				className="quiz-ergebnis"
				data-quiz-ergebnis=""
				data-richtig={e.richtig}
				data-gesamt={e.gesamt}
			>
				<h2 className="quiz-ergebnis-ueber">{t('Your result', 'Dein Ergebnis')}</h2>
				<p className="quiz-ergebnis-zahl">{e.text}</p>
				<ol className="quiz-ergebnis-reihe">
					{e.jeFrage.map((r, i) => (
						<li key={i} data-ergebnis={r}>
							<span>{i + 1}</span>
							{r === 'keine' ? (
								<KeineAntwort />
							) : (
								<>
									<span aria-hidden="true">{r === 'richtig' ? '✓' : '✗'}</span>
									<span className="quiz-sr">
										{r === 'richtig' ? t('correct', 'richtig') : t('wrong', 'falsch')}
									</span>
								</>
							)}
						</li>
					))}
				</ol>
			</div>
		)
	}
	const u = a.uebersicht
	if (!u)
		return a.rolle === 'staff' ? (
			<p className="quiz-text">
				{t('The results will be here in a moment.', 'Die Ergebnisse kommen gleich.')}
			</p>
		) : null
	return (
		<div className="quiz-uebersicht" data-quiz-uebersicht="">
			<h2 className="quiz-ergebnis-ueber">{t('Per question', 'Je Frage')}</h2>
			<ol className="quiz-je-frage">
				{u.jeFrage.map((f, i) => (
					<li key={i}>
						<span className="quiz-je-nr">{i + 1}</span>
						<span className="quiz-balken">
							<span className="quiz-balken-fuell" style={{ width: `${f.prozent}%` }} />
						</span>
						<span className="quiz-je-text">
							{f.antworten ? t(`${f.prozent}%`, `${f.prozent} %`) : <KeineAntwort />}
						</span>
						<span className="quiz-je-klein">
							{t(`${f.richtig} of ${f.antworten}`, `${f.richtig} von ${f.antworten}`)}
						</span>
					</li>
				))}
			</ol>
			{namenZeigen && u.personen && (
				<div
					className="quiz-personen"
					data-schrift={tabellenSchrift(u.anzahlPersonen, u.jeFrage.length)}
				>
					<div className="quiz-personen-spalten">
						{[u.personen.zeilen.slice(0, 15), u.personen.zeilen.slice(15)]
							.filter((zeilen) => zeilen.length > 0)
							.map((zeilen, spalte) => (
								<table key={spalte}>
									<thead>
										<tr>
											<th scope="col">Name</th>
											{u.jeFrage.map((_, i) => (
												<th key={i} scope="col">
													{i + 1}
												</th>
											))}
											<th scope="col">{t('Correct', 'Richtig')}</th>
										</tr>
									</thead>
									<tbody>
										{zeilen.map((z) => (
											<tr key={z.userId} data-person={z.userId}>
												<td>{z.anzeige}</td>
												{z.jeFrage.map((r, i) => (
													<td key={i} data-ergebnis={r}>
														{r === 'richtig' ? '✓' : r === 'falsch' ? '✗' : <KeineAntwort />}
													</td>
												))}
												<td>{z.richtig}</td>
											</tr>
										))}
									</tbody>
								</table>
							))}
					</div>
					{u.personen.weitere > 0 && (
						<p className="quiz-weitere">
							{t(`+ ${u.personen.weitere} more`, `+ ${u.personen.weitere} weitere`)}
						</p>
					)}
				</div>
			)}
		</div>
	)
}
