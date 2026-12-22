import {
	useEffect,
	useLayoutEffect,
	useRef,
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
} from 'react'
import { QUIZ_BREITE, QUIZ_HOEHE, quizFaktor } from '../../content/quiz'
import type { ContentFrame, ContentQuiz } from '../../content/types'
import type { ZoomSource } from '../copy-buttons'
import type { AntwortAnsicht, Ansicht, JeFrage, PersonZeile, QuizAktion } from './ansicht'
import { useQuizLogik } from './logik'
import { t } from '../../../i18n'
import './quiz.css'

interface Props {
	frame: Pick<ContentFrame, 'id'>
	quiz: ContentQuiz
	/** Zoom der Kamera, nur für die Mindestgröße der Knöpfe auf Touch (`--quiz-px`) */
	zoom?: ZoomSource
}

/** Verkleinerung bei langen Texten, der Reihe nach probiert */
const STUFEN = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52]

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
 * in die Box eingepasst; Zustand und Bedienung: `useQuizLogik` (logik.ts); die Farben kommen aus `quiz.akzent` (farben.ts).
 */
export default function QuizKarte({ frame, quiz, zoom }: Props) {
	const { schluessel, rolle, ansicht, namenZeigen, gesperrt, farbVariablen, verborgen, ...tun } =
		useQuizLogik(frame, quiz)
	const wurzel = useRef<HTMLDivElement>(null)
	const innen = useRef<HTMLDivElement>(null)
	// Bezugsmaß: die Karte ist immer 1080 × 746 gebaut und wird gleichmäßig in die Box eingepasst.
	const faktor = quizFaktor(quiz.box)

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

	// Lange Texte: Passt der Inhalt nicht in 1080 × 746, wird die Karte größer gebaut und stärker verkleinert, damit die
	// Knöpfe unten immer zu sehen sind.
	useLayoutEffect(() => {
		const el = innen.current
		const karte = el?.firstElementChild
		if (!el || !karte) return
		for (const f of STUFEN) {
			el.style.width = `${QUIZ_BREITE / f}px`
			el.style.height = `${QUIZ_HOEHE / f}px`
			el.style.transform = `scale(${faktor * f})`
			if (karte.scrollHeight <= karte.clientHeight + 1) break
		}
	})

	const { box } = quiz
	if (verborgen) return null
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
				<div ref={innen} className="board-quiz-innen">
					<Karte
						ansicht={ansicht}
						namenZeigen={namenZeigen}
						gesperrt={gesperrt}
						onAktion={tun.aktion}
						onAntwort={tun.antworten}
					/>
				</div>
			)}
		</div>
	)
}

export function Karte({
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
		<section
			className="quiz-karte"
			data-art={a.art}
			data-leitung={(a.art === 'frage' && a.rolle === 'staff' && !a.status) || undefined}
			onClick={gibFokusNachZeigerklickAb}
		>
			<header className="quiz-kopf">
				<p className="quiz-ueber">{a.ueberzeile}</p>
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
				{(a.art === 'frage' || a.art === 'aufgeloest') && <Punkte punkte={a.punkte} />}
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
								<AntwortZeile
									key={x.index}
									x={x}
									gesamt={a.antworten.reduce((n, y) => n + (y.anzahl ?? 0), 0)}
								/>
							))}
						</div>
					)}
					{a.begruendung && <p className="quiz-warum">{a.begruendung}</p>}
				</>
			)}
			{a.art === 'beendet' && <Beendet a={a} namenZeigen={namenZeigen} />}
			{meldung && (
				<p className="quiz-meldung" role="status">
					{a.fuss}
				</p>
			)}

			{a.fehlt && a.fehlt.namen.length > 0 && <Fehlt fehlt={a.fehlt} />}

			<footer className="quiz-fuss">
				{(a.status || (!meldung && a.fuss) || a.hinweis) && (
					<div className="quiz-fuss-text">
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
					</div>
				)}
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
				{a.rolle === 'staff' && !a.hinweis
					? t(
							'Each question has four answers, and one of them is right. Your group answers, you lead the quiz.',
							'Je Frage vier Antworten, eine davon ist richtig. Deine Gruppe antwortet, du leitest das Quiz.',
						)
					: t(
							'Each question has four answers, and one of them is right. You answer on your own.',
							'Je Frage vier Antworten, eine davon ist richtig. Du antwortest für dich.',
						)}
			</p>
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
			<span className="quiz-antwort-text">
				{x.text}
				{x.marke && <span className="quiz-marke">{x.marke}</span>}
			</span>
		</button>
	)
}

function AntwortZeile({ x, gesamt }: { x: AntwortAnsicht; gesamt: number }) {
	const breite = x.prozent ?? 0
	return (
		<div
			className="quiz-zeile"
			data-quiz-antwort={x.index}
			data-richtig={x.richtig || undefined}
			data-eigene={x.eigene || undefined}
		>
			<div className="quiz-balken" data-quiz-balken={x.index} data-anzahl={x.anzahl ?? undefined}>
				<span className="quiz-balken-fuell" style={{ width: `${breite}%` } as CSSProperties} />
			</div>
			<span className="quiz-buchstabe" aria-hidden="true">
				{x.richtig ? '✓' : x.eigene ? '✗' : x.buchstabe}
			</span>
			<div className="quiz-zeile-mitte">
				<p className="quiz-antwort-text">
					<span className="quiz-sr">{x.buchstabe}: </span>
					{x.text}
				</p>
				{x.namen && x.namen.length > 0 && (
					<p className="quiz-namen">
						{x.namen.join(', ')}
						{x.weitereNamen > 0 ? ` + ${x.weitereNamen}` : ''}
					</p>
				)}
			</div>
			{x.marke && <span className="quiz-marke">{x.marke}</span>}
			<span className="quiz-zahl">
				{x.anzahl !== null && (
					<>
						{t(`${x.anzahl} of ${gesamt}`, `${x.anzahl} von ${gesamt}`)}
						<strong>{t(`${x.prozent}%`, `${x.prozent} %`)}</strong>
					</>
				)}
			</span>
		</div>
	)
}

function Fehlt({ fehlt }: { fehlt: NonNullable<Ansicht['fehlt']> }) {
	return (
		<div className="quiz-fehlt-block">
			<p className="quiz-fehlt-kopf">{t('Still missing:', 'Fehlt noch:')}</p>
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

/** Schriftgröße der Personentabelle in Folien-px: wenige Personen groß, ab 16 Personen klein in zwei Tabellen (`quiz.css`). */
function tabellenSchrift(personen: number): '24' | '20' | undefined {
	return personen <= 8 ? '24' : personen <= 15 ? '20' : undefined
}

/** Bis zu so vielen Fragen steht am Ende der Wortlaut jeder Frage; darüber nur ihre Nummer. */
const MAX_FRAGEN_MIT_TEXT = 8
/** Bis zu so vielen Fragen passt die Quote der Gruppe in den Kopf der Personentabelle. */
const MAX_FRAGEN_MIT_QUOTE = 10

const quote = (f: JeFrage) =>
	f.antworten ? t(`${f.prozent}%`, `${f.prozent} %`) : <KeineAntwort />

function Beendet({ a, namenZeigen }: { a: Ansicht; namenZeigen: boolean }) {
	const viele = a.fragen.length > MAX_FRAGEN_MIT_TEXT || undefined
	if (a.ergebnis) {
		const e = a.ergebnis
		return (
			<div
				className="quiz-ergebnis"
				data-quiz-ergebnis=""
				data-richtig={e.richtig}
				data-gesamt={e.gesamt}
			>
				<h2 className="quiz-ergebnis-zahl">{e.text}</h2>
				<ol className="quiz-ergebnis-reihe" data-viele={viele}>
					{e.jeFrage.map((r, i) => (
						<li key={i} data-ergebnis={r}>
							<span className="quiz-ergebnis-zeichen">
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
							</span>
							<span>{viele ? i + 1 : a.fragen[i]}</span>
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
			<h2 className="quiz-frage">
				{namenZeigen && u.personen
					? t('Correct answers per person', 'Richtige Antworten je Person')
					: t('Correct answers per question', 'Richtige Antworten je Frage')}
			</h2>
			{namenZeigen && u.personen ? (
				<Personen u={u} personen={u.personen} />
			) : (
				<ol className="quiz-je-frage" data-viele={viele}>
					{u.jeFrage.map((f, i) => (
						<li key={i}>
							<span className="quiz-je-nr">{i + 1}</span>
							{!viele && <span className="quiz-je-frage-text">{a.fragen[i]}</span>}
							<span className="quiz-balken">
								<span className="quiz-balken-fuell" style={{ width: `${f.prozent}%` }} />
							</span>
							<span className="quiz-je-text">{quote(f)}</span>
							<span className="quiz-je-klein">
								{t(`${f.richtig} of ${f.antworten}`, `${f.richtig} von ${f.antworten}`)}
							</span>
						</li>
					))}
				</ol>
			)}
		</div>
	)
}

/** Wer was richtig hatte. Im Kopf steht unter jeder Fragenummer die Quote der Gruppe. */
function Personen({
	u,
	personen,
}: {
	u: NonNullable<Ansicht['uebersicht']>
	personen: { zeilen: PersonZeile[]; weitere: number }
}) {
	return (
		<div className="quiz-personen" data-schrift={tabellenSchrift(u.anzahlPersonen)}>
			<div className="quiz-personen-spalten">
				{[personen.zeilen.slice(0, 15), personen.zeilen.slice(15)]
					.filter((zeilen) => zeilen.length > 0)
					.map((zeilen, spalte) => (
						<table key={spalte}>
							<thead>
								<tr>
									<th scope="col">Name</th>
									{u.jeFrage.map((f, i) => (
										<th key={i} scope="col">
											{i + 1}
											{u.jeFrage.length <= MAX_FRAGEN_MIT_QUOTE && <span>{quote(f)}</span>}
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
			{personen.weitere > 0 && (
				<p className="quiz-weitere">
					{t(`+ ${personen.weitere} more`, `+ ${personen.weitere} weitere`)}
				</p>
			)}
		</div>
	)
}
