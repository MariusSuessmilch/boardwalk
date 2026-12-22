import type { ReactNode } from 'react'
import type { BoardIdentity, KursState, PresenceUser } from '../../sync'
import { LeitfadenFensterIcon, WerkzeugleisteIcon } from '../chrome/icons'
import { useBoard, useEditorState } from '../editor/context'
import { FollowAllToggle } from '../kurs/StaffToggles'
import { TOOL_ICONS } from '../ToolBar'
import { t } from '../../../i18n'

interface Props {
	kurs: KursState | null
	me: BoardIdentity | null
	/** Anwesende ohne mich */
	people: readonly PresenceUser[]
	/** `session.followUserId` */
	broadcast: string | null
	/** Anwesende, die gerade meine Ansicht sehen (Live-Pille) */
	viewers: number
	/** Die einzige TimerControl des Boards: auf der Bühne hier statt im Panel oben rechts */
	timer: ReactNode
	/** Werkzeugleiste eingeblendet */
	werkzeuge: boolean
	onWerkzeuge: () => void
	/**
	 * Nur angemeldete Staff: Knopf „Leitfaden im eigenen Fenster“. Wird gerufen, nachdem das Fenster aufging (dann ist
	 * das Panel im Board überflüssig und bleibt nach der Bühne zu, wie beim Knopf im Panel).
	 */
	onLeitfadenFenster?: () => void
}

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault()

/**
 * Leitfaden-Fenster (Route /leitfaden), wie der Knopf im Leitfaden-Panel (leitfaden/Leitfaden.tsx, dieselben Werte):
 * derselbe Fenstername holt ein offenes Fenster nach vorn. Hier eigene Kopie, damit weder der Leitfaden-Chunk noch ein
 * geteilter Mini-Chunk in den Startpfad gerät. `true`, wenn der Browser es geöffnet hat (kein Popup-Blocker).
 */
const oeffneLeitfadenFenster = () =>
	window.open('/leitfaden', 'kurs-board-leitfaden', 'popup,width=560,height=900') !== null

/**
 * Bühnenleiste: steht auf der Bühne rechts in der Folien-Navigation (unten mittig) und ersetzt dort, was sonst in den
 * ausgeblendeten Panels liegt: Laser (wie Taste K), Werkzeuge einblenden (für Anmerkungen), Timer (Fenster öffnet
 * nach oben), Leitfaden im eigenen Fenster und die Live-Pille, deren Klick das Präsentieren beendet. Klappt beim
 * Betreten auf (buehne.css).
 */
export function BuehnenLeiste({
	kurs,
	me,
	people,
	broadcast,
	viewers,
	timer,
	werkzeuge,
	onWerkzeuge,
	onLeitfadenFenster,
}: Props) {
	const editor = useBoard()
	const laser = useEditorState((s) => s.toolId === 'laser')
	const laserErlaubt = useEditorState((_s, e) => e.isStaff())

	return (
		<div className="buehne-leiste" role="group" aria-label={t('Presentation', 'Bühne')}>
			<div className="buehne-leiste-inhalt">
				<span className="ui-sep" />
				{laserErlaubt && (
					<button
						type="button"
						className="ui-btn"
						data-buehne-laser=""
						aria-pressed={laser}
						aria-label="Laser"
						title="Laser (K)"
						onPointerDown={keepFocus}
						onClick={() => editor.setTool(laser ? 'select' : 'laser')}
					>
						{TOOL_ICONS.laser}
					</button>
				)}
				<button
					type="button"
					className="ui-btn"
					data-buehne-werkzeuge=""
					aria-pressed={werkzeuge}
					aria-label={t('Tools', 'Werkzeuge')}
					title={
						werkzeuge
							? t('Hide tools', 'Werkzeuge ausblenden')
							: t('Show tools (for annotations)', 'Werkzeuge einblenden (für Anmerkungen)')
					}
					onPointerDown={keepFocus}
					onClick={onWerkzeuge}
				>
					<WerkzeugleisteIcon />
				</button>
				{timer}
				{onLeitfadenFenster && (
					<button
						type="button"
						className="ui-btn"
						data-buehne-leitfaden=""
						aria-label={t('Trainer guide in a separate window', 'Leitfaden im eigenen Fenster')}
						title={t(
							'Trainer guide in a separate window: drag it to a second screen, where others do not see it when you share your screen',
							'Leitfaden im eigenen Fenster: auf einen zweiten Bildschirm ziehen, dort ist er beim Teilen nicht im Bild',
						)}
						onPointerDown={keepFocus}
						onClick={() => {
							if (oeffneLeitfadenFenster()) onLeitfadenFenster()
						}}
					>
						<LeitfadenFensterIcon />
					</button>
				)}
				<span className="ui-sep" />
				<FollowAllToggle
					kurs={kurs}
					me={me}
					broadcast={broadcast}
					people={people}
					viewers={viewers}
				/>
			</div>
		</div>
	)
}
