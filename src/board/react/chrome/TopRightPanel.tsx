import type { ReactNode } from 'react'
import type { BoardIdentity, KursState, PresenceUser } from '../../sync'
import { isStaffIdentity } from '../kurs/gating'
import { PeoplePanel } from '../kurs/PeoplePanel'
import { FollowAllToggle, HideToggle } from '../kurs/StaffToggles'
import { TimerAbbild } from '../kurs/TimerControl'
import type { TextEditController } from '../text-edit/controller'
import { TextEditToggle } from '../text-edit/TextEditToggle'
import { LeitfadenIcon, PresentIcon } from './icons'
import { t } from '../../../i18n'

interface Props {
	me: BoardIdentity | null
	/** Anwesende ohne mich */
	people: readonly PresenceUser[]
	/** Staff (Rolle aus whoami) */
	staff: boolean
	/** userId, der ich gerade folge */
	following: string | null
	onFollow: (userId: string) => void
	onStopFollow: () => void
	kurs: KursState | null
	/** `session.followUserId` */
	broadcast: string | null
	/** solange ich präsentiere: Anwesende, die gerade meine Ansicht sehen */
	viewers?: number
	/** aktuelle Folie; `null` = Übersicht */
	frameId: string | null
	hidden: ReadonlySet<string>
	/** ausgewählte Folien (Staff); das Augen-Symbol gilt dann ihnen */
	selectedFrameIds?: readonly string[]
	leitfadenOpen?: boolean
	/** Timer (`kurs/TimerControl`), steht links vorn im Panel */
	timer?: ReactNode
	/**
	 * Bühne (ich präsentiere): Das Panel blendet aus (buehne.css); Timer und Präsentieren hängen dann in der
	 * Bühnenleiste. Hier stehen nur ihre Abbilder, damit das Panel beim Ausblenden nicht springt; `timer` wird nicht
	 * eingehängt (genau eine TimerControl, sonst doppelter Alarm).
	 */
	buehne?: boolean
	/** Präsentieren-Knopf (`FollowAllToggle`); aus: weder Knopf noch Abbild */
	praesentieren?: boolean
	/** Leitfaden-Knopf nur für Staff und nur, wenn gesetzt (angemeldet); mit `leitfadenOeffentlich` für jede Rolle */
	onToggleLeitfaden?: () => void
	/** Der Kurs erklärt seinen Leitfaden für öffentlich (`manifest.leitfaden`): der Knopf steht für jede Rolle da */
	leitfadenOeffentlich?: boolean
	/** Folientexte: Schalter „Folientext bearbeiten“ für alle, die das Kurs-Dokument schreiben dürfen */
	textEdit?: TextEditController | null
}

/**
 * Panel oben rechts wie auf Miro: Timer, Anwesende (Avatare mit Zahl und Liste), für Staff „Folie ausblenden“,
 * „Präsentieren“ (alle folgen meiner Kamera) und „Leitfaden“ (Panel darunter rechts). Staff-Knöpfe rendern nur mit
 * Staff-Rolle (data-kurs-staff).
 */
export function TopRightPanel({
	me,
	people,
	staff,
	following,
	onFollow,
	onStopFollow,
	kurs,
	broadcast,
	viewers,
	frameId,
	hidden,
	selectedFrameIds,
	leitfadenOpen = false,
	onToggleLeitfaden,
	leitfadenOeffentlich = false,
	textEdit = null,
	timer,
	buehne = false,
	praesentieren = true,
}: Props) {
	const leitfaden = (staff || leitfadenOeffentlich) && onToggleLeitfaden
	return (
		<div
			className="board-topright ui-panel"
			role="toolbar"
			aria-label={t('Collaboration', 'Zusammenarbeit')}
		>
			{buehne ? <TimerAbbild kurs={kurs} /> : timer}
			<PeoplePanel
				me={me}
				people={people}
				staff={staff}
				following={following}
				onFollow={onFollow}
				onStopFollow={onStopFollow}
			/>
			{((staff && kurs) || leitfaden) && <span className="ui-sep" />}
			<HideToggle
				kurs={kurs}
				me={me}
				frameId={frameId}
				hidden={hidden}
				selectedFrameIds={selectedFrameIds}
			/>
			{!buehne && <TextEditToggle controller={textEdit} frameId={frameId} />}
			{!praesentieren ? null : buehne ? (
				// Abbild des Knopfs wie vor dem Klick; die Live-Pille steht in der Bühnenleiste
				kurs &&
				isStaffIdentity(me) && (
					<span className="ui-btn kurs-present" aria-hidden="true">
						<PresentIcon />
					</span>
				)
			) : (
				<FollowAllToggle
					kurs={kurs}
					me={me}
					broadcast={broadcast}
					people={people}
					viewers={viewers}
				/>
			)}
			{leitfaden && (
				<button
					type="button"
					className="ui-btn"
					data-kurs-staff={staff ? '' : undefined}
					data-leitfaden=""
					aria-pressed={leitfadenOpen}
					aria-label={t('Trainer guide', 'Leitfaden')}
					title={
						leitfadenOeffentlich
							? t(
									'Trainer guide for the current slide (visible to everyone in this course)',
									'Leitfaden zur aktuellen Folie (in diesem Kurs für alle sichtbar)',
								)
							: t(
									'Trainer guide for the current slide (trainers and freelancers only)',
									'Leitfaden zur aktuellen Folie (nur Trainer und Freelancer)',
								)
					}
					onClick={onToggleLeitfaden}
				>
					<LeitfadenIcon />
				</button>
			)}
		</div>
	)
}
