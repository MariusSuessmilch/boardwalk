import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { BoardWahl } from '../../content/modul'
import { CloseIcon } from '../chrome/icons'
import { copyText } from '../copy-text'
import {
	ApiFehler,
	TEXT_MAX,
	aktualisiereFolien,
	erneuereLink,
	geheZurVorlage,
	gruppenLink,
	istOffenesBoard,
	heute,
	ladeListeMitEinstellungen,
	legeAn,
	loescheBoard,
	textFehler,
	vorschauName,
	STANDARD_EINSTELLUNGEN,
	type Angelegt,
	type Einstellungen,
	type Geloescht,
	type KursBoardInfo,
} from './api'
import { t } from '../../../i18n'
import './kurs-boards.css'

interface Props {
	/** Module, für die Staff Kurs-Boards anlegen darf (`user.boards`) */
	boards: readonly BoardWahl[]
	/** Modul des offenen Boards, im Formular vorbelegt */
	modul: string
	/** Name des Kontos, im Formular als Trainer vorbelegt */
	trainerName: string
	onClose: () => void
}

type Ansicht = 'liste' | 'neu' | 'angelegt'
type Liste =
	| { status: 'laedt' }
	| { status: 'fehler'; meldung: string }
	| { status: 'bereit'; boards: KursBoardInfo[]; einstellungen: Einstellungen }

const BEREITS_GELOESCHT = t(
	'The board had already been deleted. If the first attempt showed an error, please ask your administrator to check whether any files are left.',
	'Das Board war schon gelöscht. Falls der erste Versuch einen Fehler gezeigt hat, bitte die Administration prüfen lassen, ob noch Dateien übrig sind.',
)

const FOKUSSIERBAR =
	'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** Feld mit dem Gruppenlink zum Markieren, dazu „Link kopieren“ mit sichtbarer Rückmeldung. */
function LinkFeld({ url, beschriftung }: { url: string; beschriftung: string }) {
	const id = useId()
	const [stand, setStand] = useState<'' | 'kopiert' | 'fehler'>('')
	useEffect(() => {
		if (stand !== 'kopiert') return
		const t = setTimeout(() => setStand(''), 2500)
		return () => clearTimeout(t)
	}, [stand])
	const kopieren = () => {
		copyText(url).then(
			() => setStand('kopiert'),
			() => setStand('fehler'),
		)
	}
	return (
		<div className="kb-linkfeld">
			<label htmlFor={id}>{beschriftung}</label>
			<div className="kb-linkzeile">
				<input
					id={id}
					type="text"
					readOnly
					value={url}
					data-kb-link=""
					onFocus={(e) => e.currentTarget.select()}
				/>
				<button type="button" className="kb-knopf" data-kb-kopieren="" onClick={kopieren}>
					{stand === 'kopiert' ? t('Copied', 'Kopiert') : t('Copy link', 'Link kopieren')}
				</button>
			</div>
			<p className="kb-live" role="status" aria-live="polite">
				{stand === 'kopiert' ? t('Copied', 'Kopiert') : ''}
			</p>
			{stand === 'fehler' && (
				<p className="kb-fehler" role="alert">
					{t(
						'Copying did not work. Select the link and copy it by hand.',
						'Das Kopieren hat nicht geklappt. Markiere den Link und kopiere ihn von Hand.',
					)}
				</p>
			)}
		</div>
	)
}

/** Nachfrage vor dem endgültigen Löschen: Der Knopf wird erst aktiv, wenn der Name des Boards getippt ist. */
function LoeschenFrage({
	board,
	onGeloescht,
	onAbbrechen,
}: {
	board: KursBoardInfo
	onGeloescht: (ergebnis: Geloescht) => void
	onAbbrechen: () => void
}) {
	const feldId = useId()
	const [eingabe, setEingabe] = useState('')
	const [laeuft, setLaeuft] = useState(false)
	const [fehler, setFehler] = useState('')
	const passt = eingabe === board.name
	// Ref statt State: Ein zweiter Klick im selben Takt sieht `laeuft` noch nicht
	const unterwegs = useRef(false)
	const loeschen = async () => {
		if (!passt || unterwegs.current) return
		unterwegs.current = true
		setLaeuft(true)
		setFehler('')
		try {
			onGeloescht(await loescheBoard(board.id, eingabe))
		} catch (e) {
			setFehler(
				e instanceof Error
					? e.message
					: t(
							'The course board could not be deleted.',
							'Das Kurs-Board konnte nicht gelöscht werden.',
						),
			)
			unterwegs.current = false
			setLaeuft(false)
		}
	}
	return (
		<form
			className="kb-frage kb-loeschen"
			data-kb-loeschen-frage=""
			aria-label={t('Delete course board', 'Kurs-Board löschen')}
			onSubmit={(e) => {
				e.preventDefault()
				void loeschen()
			}}
		>
			<p>
				<strong>
					{t('This course board will be deleted.', 'Dieses Kurs-Board wird gelöscht.')}
				</strong>{' '}
				{t(
					'The group’s notes, drawings, files and quiz results will be removed. This cannot be undone. The group link will stop working.',
					'Notizen, Zeichnungen, Dateien und Quiz-Ergebnisse der Gruppe werden entfernt. Das lässt sich nicht rückgängig machen. Der Gruppenlink gilt danach nicht mehr.',
				)}
			</p>
			<label htmlFor={feldId}>
				{t(
					'To confirm, type the name of the board:',
					'Tippe zur Bestätigung den Namen des Boards:',
				)}{' '}
				<strong>{board.name}</strong>
			</label>
			<input
				id={feldId}
				type="text"
				className="kb-loeschen-feld"
				data-kb-loeschen-name=""
				autoComplete="off"
				spellCheck={false}
				value={eingabe}
				disabled={laeuft}
				onChange={(e) => setEingabe(e.target.value)}
			/>
			<div className="kb-aktionen">
				<button
					type="submit"
					className="kb-knopf kb-gefahr"
					data-kb-loeschen-ja=""
					disabled={!passt || laeuft}
				>
					{laeuft ? t('Deleting …', 'Wird gelöscht …') : t('Delete for good', 'Endgültig löschen')}
				</button>
				<button type="button" className="kb-knopf" disabled={laeuft} onClick={onAbbrechen}>
					{t('Cancel', 'Abbrechen')}
				</button>
			</div>
			{fehler && (
				<p className="kb-fehler" role="alert">
					{fehler}
				</p>
			)}
		</form>
	)
}

function Zeile({
	board,
	adresse,
	onErneuert,
	onGeloescht,
}: {
	board: KursBoardInfo
	/** Adresse der Installation für den Gruppenlink (Einstellungen) */
	adresse: string
	onErneuert: (board: KursBoardInfo, link: KursBoardInfo['link']) => void
	onGeloescht: (board: KursBoardInfo, ergebnis: Geloescht) => void
}) {
	const [loeschenFrage, setLoeschenFrage] = useState(false)
	const [frage, setFrage] = useState(false)
	const [laeuft, setLaeuft] = useState(false)
	const [kopiert, setKopiert] = useState(false)
	const [folien, setFolien] = useState<'' | 'laeuft' | 'neu' | 'gleich'>('')
	const [fehler, setFehler] = useState('')
	useEffect(() => {
		if (!kopiert) return
		const t = setTimeout(() => setKopiert(false), 2500)
		return () => clearTimeout(t)
	}, [kopiert])

	const kopieren = () => {
		setFehler('')
		copyText(gruppenLink(board.link.token, adresse)).then(
			() => setKopiert(true),
			() => setFehler(t('Copying did not work.', 'Das Kopieren hat nicht geklappt.')),
		)
	}
	const folienAktualisieren = async () => {
		setFolien('laeuft')
		setFehler('')
		try {
			setFolien((await aktualisiereFolien(board.id)).updated ? 'neu' : 'gleich')
		} catch (e) {
			setFolien('')
			setFehler(e instanceof Error ? e.message : String(e))
		}
	}
	const erneuern = async () => {
		setLaeuft(true)
		setFehler('')
		try {
			const link = await erneuereLink(board.id)
			setFrage(false)
			onErneuert(board, link)
		} catch (e) {
			setFehler(
				e instanceof Error
					? e.message
					: t('The link could not be renewed.', 'Der Link konnte nicht erneuert werden.'),
			)
		} finally {
			setLaeuft(false)
		}
	}

	return (
		<li className="kb-zeile" data-kb-board={board.id}>
			<div className="kb-zeile-text">
				<strong className="kb-name">{board.name}</strong>
				<span className="kb-meta">
					{t(`Created by ${board.erstelltVonName}`, `Angelegt von ${board.erstelltVonName}`)}
				</span>
			</div>
			<div className="kb-aktionen">
				<a className="kb-knopf" href={`/?board=${encodeURIComponent(board.id)}`} data-kb-oeffnen="">
					{t('Open', 'Öffnen')}
				</a>
				<button type="button" className="kb-knopf" data-kb-kopieren="" onClick={kopieren}>
					{kopiert ? t('Copied', 'Kopiert') : t('Copy link', 'Link kopieren')}
				</button>
				{board.darfLinkErneuern && (
					<button
						type="button"
						className="kb-knopf"
						data-kb-folien=""
						disabled={folien === 'laeuft'}
						onClick={folienAktualisieren}
					>
						{folien === 'laeuft'
							? t('Updating …', 'Wird aktualisiert …')
							: t('Update slides', 'Folien aktualisieren')}
					</button>
				)}
				{board.darfLinkErneuern && !frage && (
					<button
						type="button"
						className="kb-knopf"
						data-kb-erneuern=""
						onClick={() => setFrage(true)}
					>
						{t('Renew link', 'Link erneuern')}
					</button>
				)}
				{board.darfLoeschen && !loeschenFrage && (
					<button
						type="button"
						className="kb-knopf"
						data-kb-loeschen=""
						onClick={() => setLoeschenFrage(true)}
					>
						{t('Delete', 'Löschen')}
					</button>
				)}
			</div>
			<p className="kb-live" role="status" aria-live="polite">
				{kopiert
					? t(`Group link for ${board.name} copied.`, `Gruppenlink für ${board.name} kopiert.`)
					: ''}
			</p>
			{(folien === 'neu' || folien === 'gleich') && (
				<p className="kb-hinweis" role="status" data-kb-folien-stand={folien}>
					{folien === 'neu'
						? t(
								'This board now shows the current slides of the course. Link, notes and quiz results stay as they were.',
								'Dieses Board zeigt jetzt die aktuellen Folien des Kurses. Link, Notizen und Quiz-Ergebnisse bleiben.',
							)
						: t(
								'This board already shows the current slides.',
								'Dieses Board zeigt schon die aktuellen Folien.',
							)}
				</p>
			)}
			{frage && (
				<div
					className="kb-frage"
					role="group"
					aria-label={t('Renew link', 'Link erneuern')}
					data-kb-frage=""
				>
					<p>
						{t(
							'The old link will stop working. Anyone who is on the board through it has to join again with the new link.',
							'Der alte Link gilt danach nicht mehr. Wer über ihn auf dem Board ist, muss mit dem neuen Link neu beitreten.',
						)}
					</p>
					<div className="kb-aktionen">
						<button
							type="button"
							className="kb-knopf kb-haupt"
							data-kb-erneuern-ja=""
							disabled={laeuft}
							onClick={erneuern}
						>
							{laeuft
								? t('Renewing …', 'Wird erneuert …')
								: t('Create new link', 'Neuen Link erstellen')}
						</button>
						<button
							type="button"
							className="kb-knopf"
							disabled={laeuft}
							onClick={() => setFrage(false)}
						>
							{t('Cancel', 'Abbrechen')}
						</button>
					</div>
				</div>
			)}
			{loeschenFrage && (
				<LoeschenFrage
					board={board}
					onGeloescht={(ergebnis) => onGeloescht(board, ergebnis)}
					onAbbrechen={() => setLoeschenFrage(false)}
				/>
			)}
			{fehler && (
				<p className="kb-fehler" role="alert">
					{fehler}
				</p>
			)}
		</li>
	)
}

function Formular({
	boards,
	modul,
	trainerName,
	einstellungen,
	onZurueck,
	onAngelegt,
}: Pick<Props, 'boards' | 'modul' | 'trainerName'> & {
	einstellungen: Einstellungen
	onZurueck: () => void
	onAngelegt: (a: Angelegt) => void
}) {
	const [feldModul, setFeldModul] = useState(
		boards.some((b) => b.modul === modul) ? modul : (boards[0]?.modul ?? ''),
	)
	const [datum, setDatum] = useState(() => heute(einstellungen.zeitzone))
	const [trainer, setTrainer] = useState(trainerName)
	const [gruppe, setGruppe] = useState('')
	const [laeuft, setLaeuft] = useState(false)
	const [fehler, setFehler] = useState<
		Partial<Record<'modul' | 'datum' | 'trainer' | 'gruppe', string>>
	>({})
	const [meldung, setMeldung] = useState('')
	const erstes = useRef<HTMLSelectElement>(null)
	useEffect(() => erstes.current?.focus(), [])

	const modulName = boards.find((b) => b.modul === feldModul)?.name ?? feldModul
	const name = vorschauName({ datum, modulName, trainer, gruppe }, einstellungen.namensmuster)

	const senden = async (e: React.FormEvent) => {
		e.preventDefault()
		if (laeuft) return
		const lokal = {
			...(feldModul ? {} : { modul: t('Please choose a course.', 'Bitte ein Modul wählen.') }),
			...(datum ? {} : { datum: t('Please choose a date.', 'Bitte ein Datum wählen.') }),
			...(textFehler(trainer, 'Trainer') ? { trainer: textFehler(trainer, 'Trainer')! } : {}),
			...(textFehler(gruppe, 'Gruppe') ? { gruppe: textFehler(gruppe, 'Gruppe')! } : {}),
		}
		setMeldung('')
		setFehler(lokal)
		if (Object.keys(lokal).length > 0) return
		setLaeuft(true)
		try {
			onAngelegt(
				await legeAn({
					modul: feldModul,
					datum,
					trainer: trainer.trim(),
					gruppe: gruppe.trim(),
				}),
			)
		} catch (err) {
			const f = err instanceof ApiFehler ? err : null
			if (
				f?.feld === 'modul' ||
				f?.feld === 'datum' ||
				f?.feld === 'trainer' ||
				f?.feld === 'gruppe'
			) {
				setFehler({ [f.feld]: f.message })
			} else {
				setMeldung(
					err instanceof Error
						? err.message
						: t(
								'The course board could not be created.',
								'Das Kurs-Board konnte nicht angelegt werden.',
							),
				)
			}
			setLaeuft(false)
		}
	}

	const feld = (
		schluessel: 'modul' | 'datum' | 'trainer' | 'gruppe',
		beschriftung: string,
		eingabe: (p: {
			id: string
			'aria-invalid': boolean
			'aria-describedby'?: string
		}) => React.ReactNode,
	) => {
		const id = `kb-${schluessel}`
		const meldungId = `${id}-fehler`
		const text = fehler[schluessel]
		return (
			<div className="kb-feld">
				<label htmlFor={id}>{beschriftung}</label>
				{eingabe({
					id,
					'aria-invalid': Boolean(text),
					'aria-describedby': text ? meldungId : undefined,
				})}
				{text && (
					<p className="kb-fehler" id={meldungId} role="alert" data-kb-fehler={schluessel}>
						{text}
					</p>
				)}
			</div>
		)
	}

	return (
		<form className="kb-form" onSubmit={senden} noValidate>
			<p className="kb-hinweis">
				{t(
					'The new board uses the course template and the slides as they are today.',
					'Das neue Board übernimmt die Vorlage des Moduls und den heutigen Folienstand.',
				)}
			</p>
			{feld('modul', t('Course', 'Modul'), (p) => (
				<select
					{...p}
					ref={erstes}
					value={feldModul}
					onChange={(e) => setFeldModul(e.target.value)}
				>
					{boards.map((b) => (
						<option key={b.modul} value={b.modul}>
							{b.name}
						</option>
					))}
				</select>
			))}
			{feld('datum', t('Date', 'Datum'), (p) => (
				<input {...p} type="date" value={datum} onChange={(e) => setDatum(e.target.value)} />
			))}
			{feld('trainer', 'Trainer', (p) => (
				<input
					{...p}
					type="text"
					value={trainer}
					placeholder={t('Trainer’s name', 'Name des Trainers')}
					maxLength={TEXT_MAX * 2}
					onChange={(e) => setTrainer(e.target.value)}
				/>
			))}
			{feld('gruppe', t('Group', 'Gruppe'), (p) => (
				<input
					{...p}
					type="text"
					value={gruppe}
					placeholder={t('No.', 'Nr.')}
					maxLength={TEXT_MAX * 2}
					onChange={(e) => setGruppe(e.target.value)}
				/>
			))}
			<div className="kb-vorschau">
				<span className="kb-vorschau-label">{t('Board name', 'Name des Boards')}</span>
				<strong data-kb-vorschau="">{name}</strong>
			</div>
			{meldung && (
				<p className="kb-fehler" role="alert" data-kb-meldung="">
					{meldung}
				</p>
			)}
			<div className="kb-aktionen kb-aktionen-ende">
				<button type="button" className="kb-knopf" onClick={onZurueck} disabled={laeuft}>
					{t('Cancel', 'Abbrechen')}
				</button>
				<button
					type="submit"
					className="kb-knopf kb-haupt"
					data-kb-anlegen=""
					disabled={laeuft}
					aria-disabled={laeuft}
				>
					{laeuft
						? t('Creating …', 'Wird angelegt …')
						: t('Create course board', 'Kurs-Board anlegen')}
				</button>
			</div>
		</form>
	)
}

/**
 * Panel „Kurs-Boards“ (Menü ☰ → „Kurs-Boards …“): Liste mit Öffnen, Link kopieren, Link erneuern und Löschen (mit
 * Namensabfrage), dazu das Formular zum Anlegen. Die Liste lädt erst beim Öffnen. Fokus kommt beim Öffnen ins Panel und bleibt darin, Escape
 * schließt, danach kehrt der Fokus dorthin zurück, wo er vorher stand.
 */
export default function KursBoardsPanel({ boards, modul, trainerName, onClose }: Props) {
	const [ansicht, setAnsicht] = useState<Ansicht>('liste')
	const [liste, setListe] = useState<Liste>({ status: 'laedt' })
	const [angelegt, setAngelegt] = useState<Angelegt | null>(null)
	const [neuerLink, setNeuerLink] = useState<{ name: string; url: string } | null>(null)
	const [geloescht, setGeloescht] = useState<{ name: string; hinweis?: string } | null>(null)
	const titelId = useId()
	const dialog = useRef<HTMLDivElement>(null)
	const titel = useRef<HTMLHeadingElement>(null)
	const vorher = useRef<Element | null>(document.activeElement)
	const stand = useRef(0)

	const laden = useCallback(() => {
		const nr = ++stand.current
		setListe({ status: 'laedt' })
		ladeListeMitEinstellungen().then(
			({ boards: b, einstellungen }) =>
				nr === stand.current && setListe({ status: 'bereit', boards: b, einstellungen }),
			(e: unknown) =>
				nr === stand.current &&
				setListe({
					status: 'fehler',
					meldung:
						e instanceof Error
							? e.message
							: t('The list cannot be loaded.', 'Die Liste lässt sich nicht laden.'),
				}),
		)
	}, [])
	useEffect(() => {
		laden()
		return () => {
			stand.current++
		}
	}, [laden])

	// Fokus ins Panel (Überschrift) bei jedem Ansichtswechsel, außer im Formular (dort ins erste Feld)
	useEffect(() => {
		if (ansicht !== 'neu') titel.current?.focus()
	}, [ansicht])
	// Fokus zurück an den Auslöser
	useEffect(
		() => () => {
			const el = vorher.current
			if (el instanceof HTMLElement && el.isConnected) el.focus()
		},
		[],
	)

	const taste = (e: KeyboardEvent<HTMLDivElement>) => {
		if (e.key === 'Escape') {
			e.stopPropagation()
			onClose()
			return
		}
		if (e.key !== 'Tab' || !dialog.current) return
		const alle = [...dialog.current.querySelectorAll<HTMLElement>(FOKUSSIERBAR)]
		if (alle.length === 0) return
		const erstes = alle[0]
		const letztes = alle[alle.length - 1]
		const aktiv = document.activeElement
		if (e.shiftKey && (aktiv === erstes || aktiv === dialog.current || aktiv === titel.current)) {
			e.preventDefault()
			letztes.focus()
		} else if (!e.shiftKey && aktiv === letztes) {
			e.preventDefault()
			erstes.focus()
		}
	}
	// Escape auch, wenn der Fokus außerhalb des Panels liegt (nach Klick aufs Board)
	useEffect(() => {
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key === 'Escape' && !dialog.current?.contains(document.activeElement)) onClose()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onClose])

	const zurListe = () => {
		setAnsicht('liste')
		laden()
	}

	const ueberschrift =
		ansicht === 'neu'
			? t('New course board', 'Neues Kurs-Board')
			: ansicht === 'angelegt'
				? t('Course board created', 'Kurs-Board angelegt')
				: t('Course boards', 'Kurs-Boards')

	return (
		<div
			className="ui-backdrop"
			data-kurs-boards=""
			onPointerDown={ansicht === 'liste' ? onClose : undefined}
		>
			<div
				ref={dialog}
				className="ui-dialog kb-dialog"
				role="dialog"
				aria-modal="true"
				aria-labelledby={titelId}
				onPointerDown={(e) => e.stopPropagation()}
				onKeyDown={taste}
			>
				<header>
					<h2 id={titelId} ref={titel} tabIndex={-1}>
						{ueberschrift}
					</h2>
					<button
						type="button"
						className="ui-btn"
						aria-label={t('Close', 'Schließen')}
						onClick={onClose}
					>
						<CloseIcon />
					</button>
				</header>
				<div className="kb-inhalt">
					{ansicht === 'liste' && (
						<>
							{geloescht && (
								<div className="kb-neuer-link" data-kb-geloescht="" role="status">
									<p>
										<strong>{geloescht.name}</strong> {t('has been deleted.', 'ist gelöscht.')}
									</p>
									{geloescht.hinweis && <p className="kb-fehler">{geloescht.hinweis}</p>}
								</div>
							)}
							{neuerLink && (
								<div className="kb-neuer-link" data-kb-neuer-link="">
									<p>
										{t('New link for', 'Neuer Link für')} <strong>{neuerLink.name}</strong>
										{t(
											'. Give it to your participants. The old link no longer works.',
											'. Gib ihn den Teilnehmenden, der alte gilt nicht mehr.',
										)}
									</p>
									<LinkFeld
										url={neuerLink.url}
										beschriftung={t('New group link', 'Neuer Gruppenlink')}
									/>
								</div>
							)}
							{liste.status === 'laedt' && (
								<p className="kb-zustand" role="status">
									{t('Loading course boards …', 'Kurs-Boards werden geladen …')}
								</p>
							)}
							{liste.status === 'fehler' && (
								<div className="kb-zustand">
									<p className="kb-fehler" role="alert">
										{liste.meldung}
									</p>
									<button type="button" className="kb-knopf kb-haupt" onClick={laden}>
										{t('Try again', 'Noch einmal versuchen')}
									</button>
								</div>
							)}
							{liste.status === 'bereit' && liste.boards.length === 0 && (
								<div className="kb-zustand" data-kb-leer="">
									<p>{t('No course board yet.', 'Noch kein Kurs-Board angelegt.')}</p>
									<button
										type="button"
										className="kb-knopf kb-haupt"
										data-kb-neu=""
										onClick={() => setAnsicht('neu')}
									>
										{t('New course board', 'Neues Kurs-Board')}
									</button>
								</div>
							)}
							{liste.status === 'bereit' && liste.boards.length > 0 && (
								<>
									<div className="kb-kopf">
										<button
											type="button"
											className="kb-knopf kb-haupt"
											data-kb-neu=""
											onClick={() => setAnsicht('neu')}
										>
											{t('New course board', 'Neues Kurs-Board')}
										</button>
									</div>
									<ul className="kb-liste">
										{liste.boards.map((b) => (
											<Zeile
												key={b.id}
												board={b}
												adresse={liste.einstellungen.adresse}
												onErneuert={(board, link) => {
													setNeuerLink({
														name: board.name,
														url: gruppenLink(link.token, liste.einstellungen.adresse),
													})
													laden()
												}}
												onGeloescht={(board, ergebnis) => {
													if (
														!ergebnis.hinweis &&
														!ergebnis.bereitsGeloescht &&
														istOffenesBoard(board.id)
													) {
														// das Board unter den Füßen ist weg: zur Vorlage des Moduls
														geheZurVorlage(board.modul)
														return
													}
													setNeuerLink(null)
													setGeloescht({
														name: board.name,
														hinweis:
															ergebnis.hinweis ??
															(ergebnis.bereitsGeloescht ? BEREITS_GELOESCHT : undefined),
													})
													laden()
												}}
											/>
										))}
									</ul>
								</>
							)}
						</>
					)}
					{ansicht === 'neu' && (
						<Formular
							boards={boards}
							modul={modul}
							trainerName={trainerName}
							einstellungen={
								liste.status === 'bereit' ? liste.einstellungen : STANDARD_EINSTELLUNGEN
							}
							onZurueck={zurListe}
							onAngelegt={(a) => {
								setAngelegt(a)
								setAnsicht('angelegt')
							}}
						/>
					)}
					{ansicht === 'angelegt' && angelegt && (
						<div className="kb-angelegt" data-kb-angelegt="">
							<p className="kb-angelegt-name">
								<strong>{angelegt.board.name}</strong>
							</p>
							<p className="kb-hinweis">
								{t(
									'Participants use this link to join the board: they open it, enter their name and they are in.',
									'Mit diesem Link kommen Teilnehmende aufs Board: Sie öffnen ihn, geben ihren Namen ein und sind dabei.',
								)}
							</p>
							<LinkFeld
								url={gruppenLink(
									angelegt.link.token,
									liste.status === 'bereit' ? liste.einstellungen.adresse : '',
								)}
								beschriftung={t('Group link', 'Gruppenlink')}
							/>
							{angelegt.hinweise.length > 0 && (
								<div className="kb-hinweise" data-kb-hinweise="">
									<p>{t('Please note:', 'Bitte beachten:')}</p>
									<ul>
										{angelegt.hinweise.map((h) => (
											<li key={h}>{h}</li>
										))}
									</ul>
								</div>
							)}
							<div className="kb-aktionen kb-aktionen-ende">
								<button type="button" className="kb-knopf" onClick={zurListe}>
									{t('Back to the list', 'Zur Liste')}
								</button>
								<a
									className="kb-knopf kb-haupt"
									href={`/?board=${encodeURIComponent(angelegt.board.id)}`}
									data-kb-board-oeffnen=""
								>
									{t('Open board', 'Board öffnen')}
								</a>
							</div>
						</div>
					)}
				</div>
			</div>
		</div>
	)
}
