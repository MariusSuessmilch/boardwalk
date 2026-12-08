import { useCallback, useEffect, useState } from 'react'
import { initAuth, type AuthUser } from '../../auth'
import { ladeKursIndex } from '../content/modul'

/** Abstand der automatischen Versuche, solange der Server nicht erreichbar ist: 1, 2, 4, 8 s, dann alle 15 s. */
export function authRetryDelay(attempt: number): number {
	return attempt < 4 ? 1000 * 2 ** attempt : 15_000
}

export type AuthGate =
	| { state: 'pruefen' }
	| { state: 'abgelehnt' }
	| {
			state: 'nicht-erreichbar'
			/** ein neuer Versuch läuft gerade */
			retrying: boolean
	  }
	| { state: 'ok'; user: AuthUser | null }

/**
 * Anmeldung beim Start. Ist der Server nicht erreichbar, folgt ein neuer Versuch mit wachsendem Abstand
 * (`authRetryDelay`) oder sofort über `retry`; sobald er antwortet, geht es ohne Neuladen weiter. Im Dev-Server mit
 * ?dev=1 öffnet das Board ohne Anmeldung auch ohne Server (nur lokal, ohne Sync).
 */
export function useAuthGate(devBypass: boolean): { auth: AuthGate; retry: () => void } {
	const [attempt, setAttempt] = useState(0)
	// Ergebnis des zuletzt abgeschlossenen Versuchs
	const [settled, setSettled] = useState<{ attempt: number; auth: AuthGate } | null>(null)

	useEffect(() => {
		let alive = true
		let timer: ReturnType<typeof setTimeout> | undefined
		void initAuth().then(async (result) => {
			// lokale Vorschau ohne Anmeldung: Kursindex aus dem Paketordner (`/board-content/courses.json`)
			if (devBypass && result.status !== 'angemeldet') await ladeKursIndex()
			if (!alive) return
			let auth: AuthGate
			if (result.status === 'angemeldet') auth = { state: 'ok', user: result.user }
			else if (devBypass) auth = { state: 'ok', user: null }
			else if (result.status === 'abgemeldet') auth = { state: 'abgelehnt' }
			else {
				auth = { state: 'nicht-erreichbar', retrying: false }
				timer = setTimeout(() => setAttempt((n) => n + 1), authRetryDelay(attempt))
			}
			setSettled({ attempt, auth })
		})
		return () => {
			alive = false
			clearTimeout(timer)
		}
	}, [devBypass, attempt])

	const retry = useCallback(() => setAttempt((n) => n + 1), [])
	if (!settled) return { auth: { state: 'pruefen' }, retry }
	// Nach „nicht erreichbar“ bleibt der Zustand stehen, solange der nächste Versuch läuft (kein Flackern).
	const auth: AuthGate =
		settled.auth.state === 'nicht-erreichbar' && settled.attempt !== attempt
			? { state: 'nicht-erreichbar', retrying: true }
			: settled.auth
	return { auth, retry }
}
