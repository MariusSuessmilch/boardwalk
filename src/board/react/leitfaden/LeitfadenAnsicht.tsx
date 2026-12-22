import { useEffect, useRef, useState, type ReactNode } from 'react'
import { installationGruppenNamen } from '../../content/gruppen-namen'
import type { LeitfadenAngabe, LeitfadenFolie } from '../../content/types'
import { guardLinks, hardenLinks } from '../safe-links'
import type { LeitfadenStand } from './daten'
import { t } from '../../../i18n'
import './leitfaden.css'

/**
 * Anzeigename der Gruppe wie `gruppenName` in layout.ts, hier eigenständig, damit das Leitfaden-Fenster ohne den
 * Board-Code auskommt: der Name der Installation (`public/theme/group-names.json`), sonst der Schlüssel der Gruppe mit
 * großem Anfangsbuchstaben.
 */
function kurstag(gruppe: string, namen: Readonly<Record<string, string>>): string {
	return namen[gruppe] ?? gruppe.charAt(0).toUpperCase() + gruppe.slice(1)
}

/**
 * „Leitfaden · <Gruppe> · Folie 5“; Nummern ohne Ziffer (Theke „T“) nennen nur die Gruppe. Ein Anzeigename der Gruppe
 * aus dem Leitfaden (`gruppenName`) geht vor.
 */
function ort(folie: LeitfadenFolie, namen: Readonly<Record<string, string>>): string {
	const teile = [t('Trainer guide', 'Leitfaden'), folie.gruppenName ?? kurstag(folie.gruppe, namen)]
	if (/^\d/.test(folie.nr)) teile.push(t(`Slide ${folie.nr}`, `Folie ${folie.nr}`))
	return teile.join(' · ')
}

/**
 * Dauer und Tiefe aus Trainer-Notizen stehen deutsch in der Leitfaden-Datei (`leitfaden-notizen.ts`); hier kommen sie in
 * der Sprache der Oberfläche. Alles andere stammt aus der Quelle des Leitfadens und bleibt, wie es ist.
 */
function inSprache(text: string): string {
	switch (text) {
		case 'Dauer':
			return t('Duration', 'Dauer')
		case 'Tiefe':
			return t('Depth', 'Tiefe')
		case 'tief':
			return t('deep', 'tief')
		case 'mittel':
			return t('medium', 'mittel')
		case 'nur erwähnen':
			return t('only mention', 'nur erwähnen')
	}
	const minuten = /^(~?\d+) Min\.$/.exec(text)
	return minuten ? t(`${minuten[1]} min`, text) : text
}

/** Angabe wie im Handbuch: „Dauer ~3 Min. · Vorschlag“, „Übung mit Trainerbetreuung ab 14:00“, „wiederkehrend“. */
function Angabe({ angabe: a }: { angabe: LeitfadenAngabe }) {
	return (
		<span className={a.wert ? 'lf-zeit' : undefined}>
			{inSprache(a.label)}
			{a.wert && <b> {inSprache(a.wert)}</b>}
			{a.zusatz && ` ${a.zusatz}`}
			{a.vorschlag && <span className="lf-vorschlag">{t(' · Suggestion', ' · Vorschlag')}</span>}
		</span>
	)
}

/** Format und Angaben des Handbuchs als Chips; nichts, wenn es keine gibt. */
function Meta({ folie }: { folie: LeitfadenFolie }) {
	if (!folie.format && !folie.angaben.length) return null
	return (
		<p className="lf-meta">
			{folie.format && <span>{folie.format}</span>}
			{folie.angaben.map((a, i) => (
				<Angabe key={i} angabe={a} />
			))}
		</p>
	)
}

/** 404: Der Server hat für das Modul keine leitfaden.json (Modul ohne Leitfaden, `leitfaden: 'keiner'` im Import). */
function fehlerText(status: number): string {
	if (status === 401)
		return t(
			'Not signed in. Please sign in with your invite link.',
			'Nicht angemeldet. Bitte über den Einladungslink anmelden.',
		)
	if (status === 403)
		return t(
			'The trainer guide is for trainers and freelancers only.',
			'Der Leitfaden ist nur für Trainer und Freelancer.',
		)
	if (status === 404)
		return t('This course has no trainer guide.', 'Für dieses Modul gibt es keinen Leitfaden.')
	return t('The trainer guide cannot be loaded.', 'Leitfaden nicht ladbar.')
}

/** Hinweis statt Text (Fehler, Warten, Übersicht, Laden, kein Leitfaden); `null`, wenn der Text kommt. */
function hinweisZu(
	stand: LeitfadenStand,
	frameId: string | null | undefined,
	folie: LeitfadenFolie | undefined,
	onNochmal: () => void,
): ReactNode {
	if (stand.stand === 'fehler') {
		const nochmal = ![401, 403, 404].includes(stand.status)
		return (
			<>
				{fehlerText(stand.status)}
				{nochmal && (
					<button type="button" className="lf-nochmal" onClick={onNochmal}>
						{t('Try again', 'Erneut versuchen')}
					</button>
				)}
			</>
		)
	}
	if (frameId === undefined)
		return t(
			'Waiting for the board: open it in this browser, and the trainer guide will follow the current slide.',
			'Warte auf das Board: Öffne es in diesem Browser, dann folgt der Leitfaden der aktuellen Folie.',
		)
	if (frameId === null)
		return t(
			'Go to a slide to see its trainer guide here.',
			'Steuere eine Folie an, dann steht hier ihr Leitfaden.',
		)
	if (stand.stand === 'laden') return t('Loading trainer guide …', 'Lade Leitfaden …')
	if (!folie)
		return t(
			'There is no trainer guide for this slide.',
			'Für diese Folie gibt es keinen Leitfaden.',
		)
	return null
}

/** Zeile für Besucher ohne Staff-Rolle, wenn der Kurs seinen Leitfaden öffentlich erklärt. */
export const FUER_ALLE = t(
	'In this course, everyone can see the trainer guide. Usually only trainers and freelancers see it.',
	'In diesem Kurs ist der Trainer-Leitfaden für alle sichtbar. Sonst sehen ihn nur Trainer und Freelancer.',
)

interface Props {
	stand: LeitfadenStand
	/** aktuelle Folie; `null` = Übersicht, `undefined` = noch unbekannt (Fenster wartet aufs Board) */
	frameId: string | null | undefined
	/** nur Kopf zeigen */
	eingeklappt?: boolean
	/** Besucher ohne Staff-Rolle bei öffentlichem Leitfaden: eine Zeile ganz oben */
	fuerAlle?: boolean
	/** Knöpfe rechts im Kopf */
	aktionen?: ReactNode
	onNochmal: () => void
}

/** Kopf (Ort, Titel, Format und Angaben) und Text des Leitfadens zur aktuellen Folie; Panel und Fenster teilen ihn. */
export function LeitfadenAnsicht({
	stand,
	frameId,
	eingeklappt = false,
	fuerAlle = false,
	aktionen,
	onNochmal,
}: Props) {
	const textRef = useRef<HTMLDivElement>(null)
	const folie = stand.stand === 'ok' && frameId ? stand.folien.get(frameId) : undefined
	const [namen, setNamen] = useState<Readonly<Record<string, string>>>({})
	useEffect(() => {
		let aktiv = true
		void installationGruppenNamen().then((n) => aktiv && setNamen(n))
		return () => {
			aktiv = false
		}
	}, [])

	// Neue Folie: Text von oben
	useEffect(() => {
		if (textRef.current) textRef.current.scrollTop = 0
	}, [frameId])

	const hinweis = hinweisZu(stand, frameId, folie, onNochmal)

	// Links im Leitfaden verlassen das Board nie im selben Tab: Attribute setzen, Navigation zusätzlich abfangen.
	const textSichtbar = !eingeklappt && !!folie && hinweis === null
	useEffect(() => {
		const text = textRef.current
		if (!text || !textSichtbar) return
		hardenLinks(text)
		return guardLinks(text)
	}, [textSichtbar, folie?.html])

	return (
		<>
			{fuerAlle && (
				<p className="lf-fuer-alle" data-leitfaden-fuer-alle="">
					{FUER_ALLE}
				</p>
			)}
			<header className="lf-kopf">
				<div className="lf-titel">
					<small className="lf-ort">
						{folie ? ort(folie, namen) : t('Trainer guide', 'Leitfaden')}
					</small>
					<h2 data-leitfaden-titel="">{folie?.titel ?? t('Trainer guide', 'Trainer-Leitfaden')}</h2>
				</div>
				{aktionen && <div className="lf-aktionen">{aktionen}</div>}
			</header>
			{!eingeklappt && folie && <Meta folie={folie} />}
			{!eingeklappt &&
				(hinweis !== null ? (
					<p className="lf-hinweis" role="status">
						{hinweis}
					</p>
				) : (
					// HTML ist beim Import bereinigt (Allowlist, Links nur http(s)) und kommt nur vom eigenen Server.
					<div
						ref={textRef}
						className="lf-text"
						data-leitfaden-text=""
						dangerouslySetInnerHTML={{ __html: folie!.html }}
					/>
				))}
		</>
	)
}
