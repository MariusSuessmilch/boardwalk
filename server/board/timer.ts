/**
 * The end of the timer is written by the server, not by a trainer's browser: it rings for everyone also when the
 * trainer's laptop is closed, a device that slept through an older timer cannot stop the one that is running, and a
 * wrong clock on a device ends nothing early. Times are server time (GET /board/time).
 */
import type * as Y from 'yjs'

const TIMER_ORIGIN = Object.freeze({
	source: 'local',
	context: Object.freeze({ server: 'board-timer' }),
})

/** setTimeout takes at most 2^31 - 1 ms; a longer timer is looked at again then. */
const MAX_DELAY_MS = 2 ** 31 - 1

interface RunningTimer {
	running: true
	endsAt: number
}

function isRunning(value: unknown): value is RunningTimer {
	const timer = value as Partial<RunningTimer> | null | undefined
	return (
		typeof timer === 'object' &&
		timer !== null &&
		timer.running === true &&
		typeof timer.endsAt === 'number' &&
		Number.isFinite(timer.endsAt)
	)
}

/** Watches the timer of a course document while it is loaded; one that ran out before is ended at once. */
export function endTimerOnTime(document: Y.Doc): void {
	const session = document.getMap<unknown>('session')
	let timeout: ReturnType<typeof setTimeout> | undefined
	const plan = () => {
		clearTimeout(timeout)
		const timer = session.get('timer')
		if (!isRunning(timer)) return
		const rest = timer.endsAt - Date.now()
		if (rest > 0) {
			timeout = setTimeout(plan, Math.min(rest, MAX_DELAY_MS))
			timeout.unref?.()
			return
		}
		document.transact(() => {
			session.set('timer', {
				...timer,
				running: false,
				endsAt: 0,
				remainingMs: 0,
				alarmAt: timer.endsAt,
			})
		}, TIMER_ORIGIN)
	}
	session.observe((event) => {
		if (event.keysChanged.has('timer')) plan()
	})
	document.on('destroy', () => clearTimeout(timeout))
	plan()
}
