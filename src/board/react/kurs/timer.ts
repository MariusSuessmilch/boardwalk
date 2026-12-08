import { timerRemainingMs, type TimerState } from '../../sync'

/** Voreinstellungen im Timer-Menü (Sekunden). */
export const TIMER_PRESETS: readonly { label: string; seconds: number }[] = [
	{ label: '2 min', seconds: 2 * 60 },
	{ label: '5 min', seconds: 5 * 60 },
	{ label: '10 min', seconds: 10 * 60 },
	{ label: '15 min', seconds: 15 * 60 },
]

/** So lange (ms) blinkt nach dem Alarm „00:00“, bevor wieder die volle Dauer steht. */
export const TIMER_FLASH_MS = 8000

/** Ganze Sekunden einer Restzeit, aufgerundet: 4,2 s → 5, damit „00:00“ erst am Ende steht. */
export function remainingSeconds(ms: number): number {
	return Math.max(0, Math.ceil(ms / 1000 - 1e-9))
}

/** mm:ss (Minuten auch dreistellig). */
export function formatClock(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds))
	return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export interface TimerDisplay {
	seconds: number
	text: string
	running: boolean
	/** Alarm gerade ausgelöst: zeigt 00:00 statt der zurückgesetzten Dauer */
	flashing: boolean
}

/** Anzeige zum Zeitpunkt `now` (Serverzeit); `flashing` kommt vom lokalen Alarm (eigene Uhr, siehe AlarmWatcher). */
export function timerDisplay(timer: TimerState, now: number, flashing = false): TimerDisplay {
	const flash = flashing && !timer.running
	const seconds = flash ? 0 : remainingSeconds(timerRemainingMs(timer, now))
	return { seconds, text: formatClock(seconds), running: timer.running, flashing: flash }
}

/**
 * So alt (ms, Serverzeit) darf ein Ablauf höchstens sein, damit er klingelt. Staff schreibt den Ablauf sonst
 * pünktlich; ein viel späterer (Timer lief ab, während kein Staff online war) bleibt still.
 */
export const ALARM_MAX_AGE_MS = 10_000

/**
 * `alarmAt` ist frisch genug für den Alarm; `now` ist das korrigierte Jetzt (`serverNow`), sonst bliebe der Alarm auf
 * Geräten mit vorgehender Uhr stumm. Liegt `alarmAt` in der Zukunft (Uhr des Schreibers ohne Messung geht vor), zählt
 * das als frisch.
 */
export function isAlarmFresh(alarmAt: number, now: number): boolean {
	return now - alarmAt < ALARM_MAX_AGE_MS
}

/**
 * Alarm nur bei einer Änderung von `alarmAt` nach dem Mount: Bis `arm` (erster Abgleich des Kurs-Dokuments)
 * zählt nichts; ein beim Betreten schon gesetzter Wert löst keinen Alarm aus.
 */
export class AlarmWatcher {
	private last: number | null = null

	get armed(): boolean {
		return this.last !== null
	}

	/** Grundwert setzen (einmalig, beim ersten Abgleich). */
	arm(alarmAt: number) {
		if (this.last === null) this.last = alarmAt
	}

	/** `true` = Alarm auslösen. */
	check(alarmAt: number): boolean {
		if (this.last === null || alarmAt === this.last) return false
		this.last = alarmAt
		return alarmAt > 0
	}
}
