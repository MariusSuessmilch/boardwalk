/**
 * Alarmton: drei aufsteigende Töne über Web Audio (wie der Alarm des alten Timers).
 *
 * Autoplay-Sperre: Browser lassen Ton erst nach einer Nutzeraktion auf der Seite zu (Klick, Tippen, Taste). Ein
 * AudioContext, der vorher entsteht, bleibt `suspended`. Deshalb gibt es genau einen AudioContext je Seite:
 * `prepareAlarmOnInteraction` legt ihn bei der ersten Nutzeraktion an bzw. setzt ihn fort, danach darf er jederzeit
 * spielen, auch wenn der Alarm Minuten später ohne neuen Klick kommt.
 *
 * Was der Browser grundsätzlich nicht zulässt: Wer seit dem Laden nie geklickt, getippt oder eine Taste gedrückt hat,
 * hört nichts und sieht nur das Blinken. Mausbewegung, Mausrad und Wischen über die Fläche zählen nicht als
 * Nutzeraktion. Auf iPhone und iPad schaltet der Stummschalter Web Audio ab, und im Hintergrund oder bei gesperrtem
 * Gerät hält Safari den Ton an.
 */

type AudioContextCtor = typeof AudioContext

/** So lange (ms) darf das Fortsetzen beim Alarm dauern; später bleibt er still statt verspätet zu klingeln. */
export const ALARM_RESUME_MS = 1000

/** Ereignisse, die als Nutzeraktion zählen (je nach Browser und Eingabegerät eines davon). */
const ACTIVATION_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const

let shared: AudioContext | null = null

function audioContextCtor(): AudioContextCtor | undefined {
	return (
		window.AudioContext ??
		(window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
	)
}

/** Der AudioContext der Seite; `null` ohne Web Audio oder wenn der Browser keinen anlegen lässt. */
function audioContext(): AudioContext | null {
	if (shared) return shared
	const Ctor = audioContextCtor()
	if (!Ctor) return null
	try {
		shared = new Ctor()
	} catch {
		return null
	}
	return shared
}

function resume(ctx: AudioContext): Promise<void> {
	try {
		return Promise.resolve(ctx.resume())
	} catch (err) {
		return Promise.reject(err)
	}
}

/**
 * Bereitet den Ton bei jeder Nutzeraktion vor, solange der AudioContext nicht läuft (auch nach einer Unterbrechung
 * durch den Browser). Lauscht in der Capture-Phase am Fenster, damit kein `stopPropagation` des Boards dazwischenkommt.
 * Gibt die Abmeldung zurück.
 */
export function prepareAlarmOnInteraction(target: Window = window): () => void {
	const prepare = () => {
		const ctx = audioContext()
		if (ctx && ctx.state !== 'running') resume(ctx).catch(() => {})
	}
	for (const type of ACTIVATION_EVENTS) {
		target.addEventListener(type, prepare, { capture: true, passive: true })
	}
	return () => {
		for (const type of ACTIVATION_EVENTS) target.removeEventListener(type, prepare, true)
	}
}

function playTones(ctx: AudioContext) {
	try {
		const tone = (frequency: number, at: number) => {
			const osc = ctx.createOscillator()
			const gain = ctx.createGain()
			osc.type = 'sine'
			osc.frequency.value = frequency
			gain.gain.setValueAtTime(0.3, at)
			gain.gain.exponentialRampToValueAtTime(0.01, at + 0.3)
			osc.connect(gain)
			gain.connect(ctx.destination)
			osc.start(at)
			osc.stop(at + 0.3)
		}
		const t = ctx.currentTime
		tone(660, t)
		tone(880, t + 0.35)
		tone(1100, t + 0.7)
	} catch {
		// Web Audio defekt o. Ä.: Anzeige blinkt trotzdem.
	}
}

/**
 * Spielt den Alarm, sofern der Browser Ton erlaubt; sonst still (die Anzeige blinkt trotzdem). Läuft der AudioContext
 * nicht, wird er fortgesetzt; ohne frühere Nutzeraktion bleibt das hängen oder scheitert, und ein erst beim nächsten
 * Klick gelingendes Fortsetzen spielt den alten Alarm nicht nach.
 */
export function playAlarm(): void {
	const ctx = audioContext()
	if (!ctx) return
	if (ctx.state === 'running') {
		playTones(ctx)
		return
	}
	const deadline = Date.now() + ALARM_RESUME_MS
	resume(ctx).then(
		() => {
			if (ctx.state === 'running' && Date.now() <= deadline) playTones(ctx)
		},
		() => {},
	)
}
