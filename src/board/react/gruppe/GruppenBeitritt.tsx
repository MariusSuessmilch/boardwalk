import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { LANGUAGES, language, switchLanguage } from '../../../i18n'
import '../board.css'
import '../chrome/chrome.css'
import './gruppe.css'

/** Form des Tokens im Gruppenlink (server/board/kurs-boards.ts, 192 Bit base64url). */
export const GRUPPEN_TOKEN = /^[A-Za-z0-9_-]{32}$/
/** Merkplatz des Namens im Browser (nur Vorbelegung, nie Grundlage für etwas). */
export const NAME_SCHLUESSEL = 'kurs-board-gastname'
const NAME_MAX = 40

/** localStorage kann gesperrt sein (private Fenster, Richtlinien): dann ohne Merken weiter. */
function gemerkterName(): string {
	try {
		return localStorage.getItem(NAME_SCHLUESSEL)?.slice(0, NAME_MAX) ?? ''
	} catch {
		return ''
	}
}
function merkeName(name: string) {
	try {
		localStorage.setItem(NAME_SCHLUESSEL, name)
	} catch {
		// gesperrt: der Beitritt klappt trotzdem
	}
}

/** Sekunden aus `Retry-After`, mindestens 1. */
function wartezeit(res: Response): number {
	const s = Number(res.headers.get('Retry-After'))
	return Number.isFinite(s) && s >= 1 ? Math.ceil(s) : 1
}
const zuViele = (s: number) =>
	`Zu viele Versuche, bitte in ${s} ${s === 1 ? 'Sekunde' : 'Sekunden'} noch einmal.`

type Stand =
	| { art: 'laden' }
	| { art: 'unbekannt' }
	| { art: 'formular'; board: string }
	| { art: 'trainer'; boardId?: string }
	| { art: 'weiter' }
	| { art: 'fehler'; text: string }

function tokenAusPfad(pfad: string): string | null {
	const m = /^\/g\/([^/]+)\/?$/.exec(pfad)
	return m && GRUPPEN_TOKEN.test(m[1]) ? m[1] : null
}

function Hinweis({ titel, children }: { titel: string; children?: ReactNode }) {
	return (
		<div className="board-screen gruppe-seite">
			<h1>{titel}</h1>
			{children}
		</div>
	)
}

/**
 * Route /g/<token> (eigener Chunk, lädt das Board nicht): Beitritt zum Kurs-Board einer Gruppe mit einem Namen,
 * ohne Konto. Der Server entscheidet (GET /auth/gruppe/:token, POST gleicher Pfad, server/auth-routes.ts).
 */
export default function GruppenBeitritt() {
	const token = tokenAusPfad(window.location.pathname)
	const [stand, setStand] = useState<Stand>(token ? { art: 'laden' } : { art: 'unbekannt' })
	const [versuch, setVersuch] = useState(0)

	useEffect(() => {
		if (!token) {
			document.title = 'Gruppenlink'
			return
		}
		let alive = true
		setStand({ art: 'laden' })
		fetch(`/auth/gruppe/${token}`, { credentials: 'same-origin' }).then(
			async (res) => {
				if (!alive) return
				if (res.status === 404) return setStand({ art: 'unbekannt' })
				if (res.status === 429) return setStand({ art: 'fehler', text: zuViele(wartezeit(res)) })
				if (!res.ok)
					return setStand({
						art: 'fehler',
						text: 'Der Link konnte gerade nicht geprüft werden. Bitte versuche es noch einmal.',
					})
				const daten = (await res.json().catch(() => null)) as {
					board?: { name?: string; id?: string }
					angemeldet?: boolean
					staff?: boolean
				} | null
				if (!alive) return
				if (!daten?.board?.name)
					return setStand({
						art: 'fehler',
						text: 'Der Link konnte gerade nicht geprüft werden. Bitte versuche es noch einmal.',
					})
				document.title = daten.board.name
				if (daten.staff) setStand({ art: 'trainer', boardId: daten.board.id })
				else if (daten.angemeldet) {
					setStand({ art: 'weiter' })
					window.location.replace('/')
				} else setStand({ art: 'formular', board: daten.board.name })
			},
			() => {
				if (!alive) return
				setStand({
					art: 'fehler',
					text: 'Keine Verbindung. Bitte prüfe dein Netz und versuche es noch einmal.',
				})
			},
		)
		return () => {
			alive = false
		}
	}, [token, versuch])

	return (
		<div className="board-root">
			{stand.art === 'laden' && <Hinweis titel="Link wird geprüft …" />}
			{stand.art === 'weiter' && <Hinweis titel="Du wirst zum Board weitergeleitet …" />}
			{stand.art === 'unbekannt' && (
				<Hinweis titel="Dieser Link gilt nicht mehr.">
					<p>Frag deinen Trainer nach dem aktuellen Link zum Board.</p>
				</Hinweis>
			)}
			{stand.art === 'trainer' && <TrainerHinweis boardId={stand.boardId} />}
			{stand.art === 'fehler' && (
				<Hinweis titel="Das hat nicht geklappt.">
					<p role="alert">{stand.text}</p>
					<button type="button" className="gruppe-knopf" onClick={() => setVersuch((v) => v + 1)}>
						Noch einmal versuchen
					</button>
				</Hinweis>
			)}
			{stand.art === 'formular' && token && (
				<Formular
					token={token}
					board={stand.board}
					onTrainer={() => setStand({ art: 'trainer' })}
				/>
			)}
			<LanguageChoice />
		</div>
	)
}

/** The other language, as a small link at the bottom: guests have no account and see this page first. */
function LanguageChoice() {
	return (
		<p className="gruppe-sprache">
			{LANGUAGES.filter((l) => l.id !== language).map((l) => (
				<button key={l.id} type="button" lang={l.id} onClick={() => switchLanguage(l.id)}>
					{l.name}
				</button>
			))}
		</p>
	)
}

/** Staff braucht den Link nicht; kennt die Antwort das Board (`board.id`), führt der Knopf direkt dorthin. */
function TrainerHinweis({ boardId }: { boardId?: string }) {
	const ziel = boardId && /^k-[A-Za-z0-9-]+$/.test(boardId) ? `/?board=${boardId}` : '/'
	return (
		<Hinweis titel="Du bist als Trainer angemeldet.">
			<p>Diesen Link brauchst du nicht. Du kannst das Board direkt öffnen.</p>
			<a className="gruppe-knopf" href={ziel}>
				Board öffnen
			</a>
		</Hinweis>
	)
}

function Formular({
	token,
	board,
	onTrainer,
}: {
	token: string
	board: string
	onTrainer: () => void
}) {
	const [name, setName] = useState(gemerkterName)
	const [fehler, setFehler] = useState<string | null>(null)
	const [sendet, setSendet] = useState(false)
	const feld = useRef<HTMLInputElement>(null)

	useEffect(() => {
		feld.current?.focus()
	}, [])

	async function absenden(e: FormEvent) {
		e.preventDefault()
		if (sendet) return
		const sauber = name.trim()
		if (sauber.length < 1 || sauber.length > NAME_MAX) {
			setFehler(`Bitte gib einen Namen mit 1 bis ${NAME_MAX} Zeichen ein.`)
			feld.current?.focus()
			return
		}
		setFehler(null)
		setSendet(true)
		try {
			const res = await fetch(`/auth/gruppe/${token}`, {
				method: 'POST',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: sauber }),
			})
			if (res.ok) {
				merkeName(sauber)
				window.location.replace('/')
				return
			}
			if (res.status === 409) return onTrainer()
			if (res.status === 400)
				setFehler(
					'Dieser Name enthält Zeichen, die hier nicht gehen (zum Beispiel manche Emojis). Bitte ändere ihn.',
				)
			else if (res.status === 404) return window.location.reload()
			else if (res.status === 429) setFehler(zuViele(wartezeit(res)))
			else setFehler('Das hat nicht geklappt. Bitte versuche es noch einmal.')
		} catch {
			setFehler('Keine Verbindung. Bitte prüfe dein Netz und versuche es noch einmal.')
		}
		setSendet(false)
	}

	return (
		<div className="board-screen gruppe-seite">
			<h1>{board}</h1>
			<form className="gruppe-form" onSubmit={absenden} noValidate>
				<label htmlFor="gruppe-name">Dein Name</label>
				<input
					id="gruppe-name"
					ref={feld}
					type="text"
					value={name}
					maxLength={NAME_MAX}
					autoComplete="name"
					aria-invalid={fehler ? true : undefined}
					aria-describedby={fehler ? 'gruppe-fehler gruppe-hinweis' : 'gruppe-hinweis'}
					onChange={(e) => setName(e.target.value)}
				/>
				{fehler && (
					<p id="gruppe-fehler" className="gruppe-fehler" role="alert">
						{fehler}
					</p>
				)}
				<p id="gruppe-hinweis" className="gruppe-hinweis">
					Dein Name ist für die Gruppe auf dem Board sichtbar.
				</p>
				<button type="submit" className="gruppe-knopf" disabled={sendet}>
					Beitreten
				</button>
			</form>
		</div>
	)
}
