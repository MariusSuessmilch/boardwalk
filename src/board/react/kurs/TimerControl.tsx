import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getTimerEditResult } from '../../../ui/timer-input'
import { serverClock, serverNow, type KursState, type TimerState } from '../../sync'
import { MinusIcon, PlusIcon } from '../chrome/icons'
import { useDismiss } from '../chrome/useDismiss'
import { playAlarm, prepareAlarmOnInteraction } from './alarm'
import { useSession } from './hooks'
import { ClockIcon, PauseIcon, PlayIcon, ResetIcon } from './icons'
import { AlarmWatcher, TIMER_FLASH_MS, TIMER_PRESETS, isAlarmFresh, timerDisplay } from './timer'
import { kursWrite } from './write'
import { t } from '../../../i18n'

/** − / + stellen die Dauer in Minutenschritten; unter einer Minute geht es nicht. */
const STEP_S = 60
const MIN_S = 60

interface Props {
	kurs: KursState | null
	/** Staff (Rolle aus whoami): Steuerung; alle anderen sehen nur die Anzeige */
	staff: boolean
	/** Kurs-Dokument abgeglichen: ab dann lösen Änderungen von `alarmAt` den Alarm aus */
	synced: boolean
	/** Lokale Vorschau ohne Server: Dieses Fenster schreibt den Ablauf selbst */
	local?: boolean
}

/** Restzeit als Text; tickt nur, solange der Timer läuft, und rendert nur bei geänderter Sekunde. */
function useTimerText(timer: TimerState, flashing: boolean): string {
	const subscribe = useCallback(
		(listener: () => void) => {
			if (!timer.running) return () => {}
			const id = window.setInterval(listener, 200)
			return () => window.clearInterval(id)
		},
		[timer.running],
	)
	return useSyncExternalStore(subscribe, () => timerDisplay(timer, serverNow(), flashing).text)
}

/**
 * Abbild des Timer-Knopfs für Staff (Uhr-Symbol bzw. Restzeit wie gerade angezeigt), ohne Steuerung und ohne Alarm.
 * Steht auf der Bühne im ausblendenden Panel oben rechts, solange die einzige TimerControl in der Bühnenleiste hängt:
 * So bleibt das Panel beim Ausblenden unverändert, statt zu springen. Tickt nicht (das Panel ist dann unsichtbar).
 */
export function TimerAbbild({ kurs }: { kurs: KursState | null }) {
	const { timer } = useSession(kurs)
	// Zeitpunkt beim Einhängen (Beginn der Bühne): So steht die Restzeit da, mit der das Panel ausblendet
	const [jetzt] = useState(serverNow)
	const active = timer.running || timer.remainingMs > 0
	return (
		<span
			className="kurs-timer-abbild"
			aria-hidden="true"
			data-running={timer.running || undefined}
		>
			<span className="ui-btn kurs-timer-trigger" data-active={active || undefined}>
				<ClockIcon />
				{active && <span className="kurs-timer-time">{timerDisplay(timer, jetzt).text}</span>}
			</span>
			<span className="ui-sep" />
		</span>
	)
}

/**
 * Timer im Panel oben rechts wie auf Miro: Läuft er, ist er pausiert oder gerade abgelaufen, steht dort die Restzeit;
 * sonst sieht Staff nur das Uhr-Symbol und Teilnehmer gar nichts (`data-idle` blendet den Teil aus; er bleibt
 * eingehängt, damit der Alarm scharf bleibt). Ein Klick (Staff) öffnet darunter das Timer-Fenster: Dauer mit − / + je
 * Minute oder per Klick auf die Zeit („5“, „45“, „530“ oder „05:30“, Enter startet), Voreinstellungen, Start/Pause und
 * Zurücksetzen; Starten schließt das Fenster. Den Ablauf schreibt der Server (server/board/timer.ts), nur in der lokalen
 * Vorschau ohne Server dieses Fenster (`local`). Den Alarm spielt jeder Client selbst, sobald
 * sich `alarmAt` nach dem ersten Abgleich ändert und der Ablauf frisch ist. Alle Zeitpunkte in Serverzeit
 * (`serverNow`); die Messung des Uhrversatzes läuft, solange die TimerControl eingehängt ist (genau eine je Seite).
 */
export function TimerControl({ kurs, staff, synced, local = false }: Props) {
	const { timer } = useSession(kurs)
	const [flashing, setFlashing] = useState(false)
	const [alarms, setAlarms] = useState(0)
	const [editing, setEditing] = useState(false)
	const [draft, setDraft] = useState('')
	const [open, setOpen] = useState(false)
	const committed = useRef(false)
	const inputRef = useRef<HTMLInputElement>(null)
	const rootRef = useRef<HTMLDivElement>(null)
	const flashTimer = useRef(0)
	const showFlash = flashing && !timer.running
	const text = useTimerText(timer, showFlash)
	const close = useCallback(() => {
		setOpen(false)
		setEditing(false)
	}, [])
	useDismiss(rootRef, open, close)

	// Uhrversatz zum Server messen (Restzeit, Ablauf und Alarmfrische in Serverzeit); Ton bei der ersten Nutzeraktion
	// vorbereiten, damit der Alarm auch bei Teilnehmenden klingt, die bis dahin nur zugesehen haben.
	useEffect(() => serverClock.watch(), [])
	useEffect(() => prepareAlarmOnInteraction(), [])

	// Alarm: scharf ab dem ersten Abgleich (Grundwert = Stand beim Abgleich), danach bei jeder Änderung, sofern der
	// Ablauf höchstens 10 s alt ist (kein Ton für einen Timer, der vor Stunden ohne Staff abgelaufen ist).
	useEffect(() => {
		if (!kurs) return
		const watcher = new AlarmWatcher()
		if (synced) watcher.arm(kurs.getTimer().alarmAt)
		return kurs.subscribeSession(() => {
			const current = kurs.getTimer()
			if (current.running) setFlashing(false)
			if (!watcher.check(current.alarmAt) || !isAlarmFresh(current.alarmAt, serverNow())) return
			playAlarm()
			setAlarms((n) => n + 1)
			setFlashing(true)
			window.clearTimeout(flashTimer.current)
			flashTimer.current = window.setTimeout(() => setFlashing(false), TIMER_FLASH_MS)
		})
	}, [kurs, synced])
	useEffect(() => () => window.clearTimeout(flashTimer.current), [])

	// Lokale Vorschau: Ablauf im Sekundentakt und genau zur Endzeit.
	useEffect(() => {
		if (!local || !kurs || !timer.running) return
		const expire = () => {
			if (!kurs.readOnly) kursWrite(() => kurs.expireTimerIfDue())
		}
		expire()
		const interval = window.setInterval(expire, 1000)
		const exact = window.setTimeout(expire, Math.max(0, timer.endsAt - serverNow()) + 20)
		return () => {
			window.clearInterval(interval)
			window.clearTimeout(exact)
		}
	}, [local, kurs, timer.running, timer.endsAt])

	useEffect(() => {
		if (editing) inputRef.current?.select()
	}, [editing])

	const canControl = staff && kurs !== null
	const setDuration = (seconds: number, start: boolean) => {
		if (kurs) kursWrite(() => kurs.setTimer(seconds * 1000, { start }))
		if (start) setOpen(false)
	}
	const toggle = () => {
		if (!kurs) return
		const starting = !timer.running
		kursWrite(() => kurs.toggleTimer())
		if (starting) setOpen(false)
	}
	const startEditing = () => {
		if (!canControl || timer.running) return
		committed.current = false
		setDraft(timerDisplay(timer, serverNow()).text)
		setEditing(true)
	}
	const commit = (source: 'enter' | 'blur') => {
		if (committed.current) return
		committed.current = true
		setEditing(false)
		const result = getTimerEditResult(draft, source)
		if (result) setDuration(result.seconds, result.start)
	}
	const cancel = () => {
		committed.current = true
		setEditing(false)
	}

	const paused = !timer.running && timer.remainingMs > 0
	const atRest = !timer.running && timer.remainingMs === 0
	/** Restzeit im Panel: solange der Timer läuft, pausiert ist oder „00:00“ nach dem Ablauf blinkt */
	const active = !atRest || showFlash
	const durationS = Math.round(timer.durationMs / 1000)
	const stepDuration = (delta: number) => {
		const next = Math.max(MIN_S, durationS + delta)
		if (next !== durationS) setDuration(next, false)
	}
	const canStep = atRest && !editing
	const display = (
		<>
			<ClockIcon />
			<span className="kurs-timer-time">{text}</span>
		</>
	)

	return (
		<div
			ref={rootRef}
			className="kurs-timer"
			role="group"
			aria-label="Timer"
			data-running={timer.running || undefined}
			data-flashing={showFlash || undefined}
			data-idle={(!staff && !active) || undefined}
			data-alarms={alarms}
		>
			{canControl ? (
				<button
					type="button"
					className="ui-btn kurs-timer-trigger"
					data-kurs-staff=""
					data-kurs-timer=""
					data-active={active || undefined}
					aria-haspopup="dialog"
					aria-expanded={open}
					aria-label="Timer"
					title="Timer"
					onClick={() => (open ? close() : setOpen(true))}
				>
					{active ? display : <ClockIcon />}
				</button>
			) : (
				<span className="kurs-timer-show" role="timer" aria-live="off">
					{display}
				</span>
			)}
			<span className="ui-sep" />
			{open && canControl && (
				<div
					className="ui-popover kurs-timer-pop"
					role="dialog"
					aria-label={t('Set timer', 'Timer einstellen')}
				>
					<div className="kurs-timer-dial">
						{!timer.running && !paused && (
							<button
								type="button"
								className="ui-btn"
								data-kurs-staff=""
								data-kurs-timer-minus=""
								aria-label={t('One minute less', 'Eine Minute weniger')}
								title={t('One minute less', 'Eine Minute weniger')}
								disabled={!canStep || durationS <= MIN_S}
								onClick={() => stepDuration(-STEP_S)}
							>
								<MinusIcon />
							</button>
						)}
						{editing ? (
							<input
								ref={inputRef}
								className="kurs-timer-input"
								value={draft}
								aria-label={t('Timer duration', 'Timer-Dauer')}
								placeholder="5 / 45 / 530"
								onChange={(e) => setDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === 'Enter') commit('enter')
									else if (e.key === 'Escape') {
										// nur die Eingabe abbrechen, das Fenster bleibt offen
										e.stopPropagation()
										cancel()
									}
								}}
								onBlur={() => commit('blur')}
							/>
						) : timer.running ? (
							<span className="kurs-timer-big">{text}</span>
						) : (
							<button
								type="button"
								className="kurs-timer-big"
								data-kurs-staff=""
								data-kurs-timer-edit=""
								title={t(
									'Enter a duration (for example 5, 45, 530 or 05:30). Press Enter to start',
									'Dauer eingeben (z. B. 5, 45, 530 oder 05:30; Enter startet)',
								)}
								onClick={startEditing}
							>
								{text}
							</button>
						)}
						{!timer.running && !paused && (
							<button
								type="button"
								className="ui-btn"
								data-kurs-staff=""
								data-kurs-timer-plus=""
								aria-label={t('One minute more', 'Eine Minute mehr')}
								title={t('One minute more', 'Eine Minute mehr')}
								disabled={!canStep}
								onClick={() => stepDuration(STEP_S)}
							>
								<PlusIcon />
							</button>
						)}
					</div>
					{atRest && (
						<div
							className="kurs-timer-presets"
							role="group"
							aria-label={t('Choose a duration', 'Dauer wählen')}
						>
							{TIMER_PRESETS.map((p) => (
								<button
									key={p.seconds}
									type="button"
									data-kurs-staff=""
									aria-pressed={durationS === p.seconds}
									onClick={() => setDuration(p.seconds, false)}
								>
									{p.label}
								</button>
							))}
						</div>
					)}
					<div className="kurs-timer-actions">
						<button
							type="button"
							className="kurs-timer-toggle"
							data-kurs-staff=""
							data-kurs-timer-toggle=""
							onClick={toggle}
						>
							{timer.running ? <PauseIcon /> : <PlayIcon />}
							{timer.running ? 'Pause' : paused ? t('Resume', 'Weiter') : 'Start'}
						</button>
						<button
							type="button"
							className="ui-btn"
							data-kurs-staff=""
							aria-label={t('Reset timer', 'Timer zurücksetzen')}
							title={t('Reset', 'Zurücksetzen')}
							disabled={atRest}
							onClick={() => kursWrite(() => kurs.setTimer(timer.durationMs))}
						>
							<ResetIcon />
						</button>
					</div>
				</div>
			)}
		</div>
	)
}
