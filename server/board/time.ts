/**
 * server/board/time.ts: GET /board/time, die Serverzeit für den gemeinsamen Timer.
 *
 * Der Timer im Kurs-Dokument führt `endsAt` und `alarmAt` in Serverzeit. Jeder Client misst damit seinen Uhrversatz
 * (src/board/sync/server-clock.ts) und rechnet die Restzeit mit seiner korrigierten Uhr, so zeigen auch Geräte mit
 * falsch gehender Uhr dieselbe Restzeit. Ohne Anmeldung: Die Antwort enthält nur die Uhrzeit. Nie zwischenspeichern,
 * sonst stimmt die Messung nicht.
 */

import { Router, type Request, type Response } from 'express'

export const BOARD_TIME_PATH = '/board/time'

export function createBoardTimeRouter(now: () => number = Date.now): Router {
	const router = Router()
	router.get(BOARD_TIME_PATH, (_req: Request, res: Response) => {
		res.set('Cache-Control', 'no-store').json({ now: now() })
	})
	return router
}
