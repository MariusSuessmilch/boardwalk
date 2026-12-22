import { useCallback, useRef, useState } from 'react'
import { colorForUser, type BoardIdentity, type PresenceUser } from '../../sync'
import { readableOn } from '../chrome/contrast'
import { useDismiss } from '../chrome/useDismiss'
import { ChevronIcon } from './icons'
import { t } from '../../../i18n'

/** So viele Avatare stehen im Stapel, der Rest steckt in der Zahl. */
const MAX_AVATARS = 3

interface Props {
	me: BoardIdentity | null
	/** Anwesende ohne mich (Presence, je Nutzer einmal) */
	people: readonly PresenceUser[]
	/** Staff: „Folgen“ je Person */
	staff: boolean
	/** userId, der ich gerade folge */
	following: string | null
	onFollow: (userId: string) => void
	onStopFollow: () => void
}

/**
 * Initialen für den Avatar: erster Buchstabe von Vor- und Nachname. Klammerzusätze („Anna (Trainer)“) zählen nicht,
 * und es zählen nur Buchstaben (keine Satzzeichen, Ziffern oder Anführungszeichen).
 */
export function initials(name: string): string {
	const letters = name
		.replace(/\([^)]*\)?/g, ' ')
		.split(/\s+/)
		.map((word) => word.match(/\p{L}/u)?.[0])
		.filter((c): c is string => c !== undefined)
	if (letters.length === 0) return '?'
	const last = letters.length > 1 ? letters[letters.length - 1] : ''
	return (letters[0] + last).toUpperCase()
}

/** Avatar in der Farbe der Person, Initialen dunkel oder weiß (was mehr Kontrast hat). */
function Avatar({ name, color }: { name: string; color: string }) {
	return (
		<span className="kurs-avatar" style={{ background: color, color: readableOn(color) }}>
			{initials(name)}
		</span>
	)
}

/**
 * Anwesende wie auf Miro: Avatar-Stapel mit Zahl und Ausklapppfeil, aufgeklappt die Namen (aus der Presence,
 * vom Server gesetzt, nie die E-Mail). Staff kann von hier aus einer Person folgen.
 */
export function PeoplePanel({ me, people, staff, following, onFollow, onStopFollow }: Props) {
	const [open, setOpen] = useState(false)
	const ref = useRef<HTMLDivElement>(null)
	const close = useCallback(() => setOpen(false), [])
	useDismiss(ref, open, close)

	const everyone: { id: string; name: string; color: string }[] = [
		...(me ? [{ id: me.userId, name: me.name, color: colorForUser(me.userId) }] : []),
		...people.map((p) => ({ id: p.id, name: p.name, color: p.color })),
	]
	const count = everyone.length
	const stack = everyone.slice(0, MAX_AVATARS)
	const label =
		count === 1
			? t('1 person on the board', '1 Person auf dem Board')
			: t(`${count} people on the board`, `${count} Personen auf dem Board`)

	return (
		<div ref={ref} className="kurs-people">
			<button
				type="button"
				className="kurs-people-trigger"
				aria-expanded={open}
				aria-label={label}
				title={label}
				onClick={() => setOpen((v) => !v)}
			>
				<span className="kurs-avatars" aria-hidden="true">
					{stack.map((p) => (
						<Avatar key={p.id} name={p.name} color={p.color} />
					))}
				</span>
				<span className="kurs-people-count">{count}</span>
				<ChevronIcon />
			</button>
			{open && (
				<ul className="kurs-people-list ui-menu" aria-label={t('People here', 'Anwesende')}>
					{me && (
						<li data-user-id={me.userId}>
							<Avatar name={me.name} color={colorForUser(me.userId)} />
							<span className="kurs-person-name">{me.name}</span>
							<small>{t('you', 'du')}</small>
						</li>
					)}
					{people.map((p) => (
						<li key={p.id} data-user-id={p.id}>
							<Avatar name={p.name} color={p.color} />
							<span className="kurs-person-name">{p.name}</span>
							{staff && (
								<button
									type="button"
									data-kurs-staff=""
									aria-pressed={following === p.id}
									onClick={() => (following === p.id ? onStopFollow() : onFollow(p.id))}
								>
									{following === p.id ? t('Following', 'Folge ich') : t('Follow', 'Folgen')}
								</button>
							)}
						</li>
					))}
				</ul>
			)}
		</div>
	)
}
