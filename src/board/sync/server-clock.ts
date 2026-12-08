/**
 * Uhrversatz zum Sync-Server für den gemeinsamen Timer (`endsAt`, `alarmAt` in Serverzeit, siehe kurs.ts).
 *
 * Messung über GET /board/time (server/board/time.ts, läuft wie alle `/board/`-Routen durch nginx): Der Server
 * antwortet mit seinem `Date.now()`. Der Client nimmt an, dass dieser Wert in der Mitte zwischen Absenden und Antwort
 * entstand (halbe Antwortzeit als Laufzeit); der Fehler ist höchstens die halbe Antwortzeit. Je Messung drei
 * Anfragen, es zählt die schnellste (die erste baut oft noch die Verbindung auf und ist dadurch unsymmetrisch).
 * Antworten über CLOCK_MAX_RTT_MS zählen nicht, so bleibt der Fehler unter einer Sekunde.
 *
 * Ohne gelungene Messung gilt die Geräteuhr (Versatz 0), wie vor dieser Messung. Schlägt eine spätere Messung fehl,
 * bleibt der zuletzt gemessene Versatz (Geräteuhren driften nur Bruchteile einer Sekunde am Tag).
 */

export const SERVER_TIME_PATH = '/board/time'

/** Anfragen je Messung */
export const CLOCK_SAMPLES = 3
/** Längste brauchbare Antwortzeit (ms): Fehler höchstens die Hälfte */
export const CLOCK_MAX_RTT_MS = 2000
/** Abstand der Messungen (ms) */
export const CLOCK_REMEASURE_MS = 10 * 60_000
/** Erster neuer Versuch nach einer gescheiterten Messung (ms); danach doppelt so lange, höchstens CLOCK_REMEASURE_MS */
export const CLOCK_RETRY_MS = 30_000

export interface ClockSample {
	/** Server minus Gerät (ms) */
	offsetMs: number
	/** Antwortzeit (ms) */
	rttMs: number
}

/** Eine Anfrage: abgeschickt und beantwortet nach Geräteuhr, dazwischen `serverNow` vom Server. */
export function clockSample(sentAt: number, serverNow: number, receivedAt: number): ClockSample {
	return { offsetMs: serverNow - (sentAt + receivedAt) / 2, rttMs: receivedAt - sentAt }
}

/** Serverzeit (Unix ms); wirft bei Netzfehler, Zeitüberschreitung oder unbrauchbarer Antwort. */
export async function fetchServerTime(): Promise<number> {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), CLOCK_MAX_RTT_MS)
	try {
		const res = await fetch(SERVER_TIME_PATH, {
			cache: 'no-store',
			credentials: 'omit',
			signal: controller.signal,
		})
		if (!res.ok) throw new Error(`Serverzeit: HTTP ${res.status}`)
		const body = (await res.json()) as { now?: unknown } | null
		const now = body?.now
		if (typeof now !== 'number' || !Number.isFinite(now)) throw new Error('Serverzeit fehlt')
		return now
	} finally {
		clearTimeout(timeout)
	}
}

export interface ServerClockOptions {
	/** Standard: fetchServerTime */
	fetchTime?: () => Promise<number>
	/** Standard: Date.now */
	deviceNow?: () => number
}

export class ServerClock {
	private offset: number | null = null
	private pending: Promise<boolean> | null = null
	private readonly fetchTime: () => Promise<number>
	private readonly deviceNow: () => number

	constructor({ fetchTime = fetchServerTime, deviceNow = Date.now }: ServerClockOptions = {}) {
		this.fetchTime = fetchTime
		this.deviceNow = deviceNow
	}

	/** Versatz Server minus Gerät (ms); `null`, solange keine Messung gelungen ist. */
	get offsetMs(): number | null {
		return this.offset
	}

	/** Jetzt in Serverzeit; ohne Messung die Geräteuhr. */
	now(): number {
		return this.deviceNow() + (this.offset ?? 0)
	}

	/** Misst neu; läuft schon eine Messung, deren Ergebnis. `true` = Versatz gemessen. */
	measure(): Promise<boolean> {
		this.pending ??= this.run().finally(() => {
			this.pending = null
		})
		return this.pending
	}

	/**
	 * Misst sofort und dann alle CLOCK_REMEASURE_MS, nach einer gescheiterten Messung früher (CLOCK_RETRY_MS, dann
	 * doppelt so lange) und sofort, sobald das Gerät wieder online ist. Gibt die Abmeldung zurück.
	 */
	watch(): () => void {
		let timer: ReturnType<typeof setTimeout> | undefined
		let failures = 0
		let stopped = false
		const run = () => {
			clearTimeout(timer)
			void this.measure().then((ok) => {
				if (stopped) return
				failures = ok ? 0 : failures + 1
				const delay = ok
					? CLOCK_REMEASURE_MS
					: Math.min(CLOCK_REMEASURE_MS, CLOCK_RETRY_MS * 2 ** (failures - 1))
				clearTimeout(timer)
				timer = setTimeout(run, delay)
			})
		}
		window.addEventListener('online', run)
		run()
		return () => {
			stopped = true
			clearTimeout(timer)
			window.removeEventListener('online', run)
		}
	}

	private async run(): Promise<boolean> {
		let best: ClockSample | null = null
		for (let i = 0; i < CLOCK_SAMPLES; i++) {
			const sentAt = this.deviceNow()
			let serverNow: number
			try {
				serverNow = await this.fetchTime()
			} catch {
				continue
			}
			const sample = clockSample(sentAt, serverNow, this.deviceNow())
			if (sample.rttMs < 0 || sample.rttMs > CLOCK_MAX_RTT_MS) continue
			if (!best || sample.rttMs < best.rttMs) best = sample
		}
		if (!best) return false
		this.offset = best.offsetMs
		return true
	}
}

/** Die Uhr dieser Seite; die Messung startet TimerControl (`serverClock.watch()`). */
export const serverClock = new ServerClock()

/** Jetzt in Serverzeit (ohne Messung: Geräteuhr). Standard für alle Timer-Zeitpunkte. */
export const serverNow = (): number => serverClock.now()
