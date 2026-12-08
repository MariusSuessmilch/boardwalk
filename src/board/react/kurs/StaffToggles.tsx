import type { BoardIdentity, KursState, PresenceUser } from '../../sync'
import { PresentIcon } from '../chrome/icons'
import { isStaffIdentity } from './gating'
import { EyeIcon, EyeOffIcon } from './icons'
import { kursWrite } from './write'

/**
 * Staff: ausgewählte Folien (sonst die aktuelle) für Teilnehmer aus- bzw. einblenden. Sind alle Ziele ausgeblendet,
 * blendet der Klick alle ein, sonst alle aus (auch bei gemischten). Ohne Staff-Rolle (whoami) oder ohne Kurs-Zustand
 * wird nichts gerendert.
 */
export function HideToggle({
	kurs,
	me,
	frameId,
	hidden,
	selectedFrameIds = [],
}: {
	kurs: KursState | null
	me: BoardIdentity | null
	/** aktueller Frame; `null` = Übersicht (nichts auszublenden) */
	frameId: string | null
	hidden: ReadonlySet<string>
	/** ausgewählte Folien; mit Auswahl gilt der Klick genau diesen, ohne dem aktuellen Frame */
	selectedFrameIds?: readonly string[]
}) {
	if (!kurs || !isStaffIdentity(me)) return null
	const n = selectedFrameIds.length
	const targets = n > 0 ? selectedFrameIds : frameId ? [frameId] : []
	const isHidden = targets.length > 0 && targets.every((id) => hidden.has(id))
	const verb = isHidden ? 'einblenden' : 'ausblenden'
	const label =
		n === 0
			? `Folie für Teilnehmer ${verb}`
			: n === 1
				? `Ausgewählte Folie für Teilnehmer ${verb}`
				: `${n} Folien für Teilnehmer ${verb}`
	// Nur Symbol (aktiv in der Live-Farbe); der Zustand steht zusätzlich als Hinweis auf der gedimmten Folie.
	return (
		<button
			type="button"
			className="ui-btn kurs-toggle"
			data-kurs-staff=""
			data-kurs-hide=""
			aria-pressed={isHidden}
			aria-label={label}
			title={targets.length > 0 ? label : 'Erst eine Folie ansteuern'}
			disabled={targets.length === 0}
			onClick={() => targets.length > 0 && kursWrite(() => kurs.setHiddenMany(targets, !isHidden))}
		>
			{isHidden ? <EyeOffIcon /> : <EyeIcon />}
			{n > 0 && (
				<span className="kurs-toggle-count" data-kurs-hide-count="" aria-hidden="true">
					{n}
				</span>
			)}
		</button>
	)
}

/** Tooltip der Live-Pille: wie viele der Anwesenden gerade meine Ansicht sehen. */
export function liveTitle(viewers: number, present: number): string {
	const end = 'Klicken beendet die Präsentation.'
	if (present === 0)
		return `Du präsentierst live, außer dir ist gerade niemand auf dem Board. ${end}`
	const verb = viewers === 1 ? 'sieht' : 'sehen'
	return `Du präsentierst live: ${viewers} von ${present} Anwesenden ${verb} gerade deine Ansicht (wer selbst navigiert, folgt nicht mehr). ${end}`
}

/**
 * Staff: „Präsentieren“ (alle folgen meiner Kamera) setzt bzw. löscht `followUserId` (eigene anonyme userId). Aktiv
 * wird der Knopf eine Pille „Live · N“ in der Live-Farbe; N = Anwesende, die gerade meine Ansicht sehen.
 */
export function FollowAllToggle({
	kurs,
	me,
	broadcast,
	people,
	viewers = 0,
}: {
	kurs: KursState | null
	me: BoardIdentity | null
	broadcast: string | null
	people: readonly PresenceUser[]
	/** Anwesende, die gerade meine Ansicht sehen (`useViewerCount`) */
	viewers?: number
}) {
	if (!kurs || !me || !isStaffIdentity(me)) return null
	const mine = broadcast === me.userId
	const other = broadcast && !mine ? people.find((p) => p.id === broadcast)?.name : undefined
	const title = mine
		? liveTitle(viewers, people.length)
		: other
			? `Gerade präsentiert ${other}; klicken übernimmt`
			: 'Präsentieren: Teilnehmer folgen deiner Ansicht'
	const live = `Live · ${viewers}`
	return (
		<button
			type="button"
			className="ui-btn kurs-toggle kurs-present"
			data-kurs-staff=""
			data-kurs-follow-all=""
			aria-pressed={mine}
			aria-label={mine ? `${live}, Präsentation beenden` : 'Präsentieren'}
			title={title}
			onClick={() => kursWrite(() => kurs.setFollowUserId(mine ? null : me.userId))}
		>
			<PresentIcon />
			{mine && <span className="kurs-present-label">{live}</span>}
		</button>
	)
}
