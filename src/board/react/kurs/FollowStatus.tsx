import { colorForUser, type FollowState, type PresenceUser } from '../../sync'
import { t } from '../../../i18n'

interface Props {
	state: FollowState
	/** `session.followUserId` */
	broadcast: string | null
	people: readonly PresenceUser[]
	onStop: () => void
	onRejoin: (userId: string) => void
}

/** Name zur userId aus der Presence; ist die Person gerade weg (Reconnect), ein neutraler Ersatz. */
const nameOf = (people: readonly PresenceUser[], userId: string) =>
	people.find((p) => p.id === userId)?.name ?? t('Trainer', 'Kursleitung')

/**
 * Hinweis unter der Steuerleiste: „Du folgst …“ (mit Rahmen in der Farbe der Person; präsentiert sie gerade, in der
 * Live-Farbe) bzw. nach eigener Kamera-Aktion während „Alle folgen mir“ der Knopf „Wieder folgen“.
 */
export function FollowStatus({ state, broadcast, people, onStop, onRejoin }: Props) {
	if (state.target) {
		const live = state.target === broadcast
		const color = live ? 'var(--ui-live)' : colorForUser(state.target)
		return (
			<>
				<div
					className="kurs-follow-outline"
					data-live={live || undefined}
					style={{ borderColor: color }}
					aria-hidden="true"
				/>
				<div className="kurs-follow" data-kurs-follow="following" role="status">
					<span className="kurs-person-dot" style={{ background: color }} />
					<span>
						{t('You are following', 'Du folgst')} <strong>{nameOf(people, state.target)}</strong>
					</span>
					<button type="button" onClick={onStop}>
						{t('Stop', 'Beenden')}
					</button>
				</div>
			</>
		)
	}
	const optedOut = state.optedOutOf
	if (optedOut && optedOut === broadcast) {
		return (
			<div className="kurs-follow" data-kurs-follow="opted-out" role="status">
				<span>
					<strong>{nameOf(people, optedOut)}</strong>{' '}
					{t('is showing something', 'zeigt gerade etwas')}
				</span>
				<button type="button" data-kurs-rejoin="" onClick={() => onRejoin(optedOut)}>
					{t('Follow again', 'Wieder folgen')}
				</button>
			</div>
		)
	}
	return null
}
