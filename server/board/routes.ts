/**
 * server/board/routes.ts — HTTP-Endpunkte des eigenen Boards (außer Assets, siehe assets.ts).
 *
 *   GET  /board/leitfaden/:modul           Trainer/Freelancer; Trainer-Leitfaden je Folie (leitfaden.ts)
 *   POST /board/rooms/:courseId/reset      Trainer; neue Generation des Arbeitsdokuments eines Boards
 *                                          (`?modul=`, Standard automation; generations.ts); 409 für Vorlage und
 *                                          Kurs-Boards (sie bleiben dauerhaft)
 *   POST /board/rooms/reset-all            Trainer; alle Boards mit Dokumenten (jeder Raum, jedes Modul) außer
 *                                          Vorlage und Kurs-Boards
 *   GET  /board/time                       ohne Anmeldung; Serverzeit für den Timer (time.ts)
 *
 * Rolle und Existenz des Nutzers kommen aus users.json (getUser), nicht aus dem Session-Token: Ein herabgestufter
 * oder gelöschter Nutzer verliert die Rechte sofort, nicht erst nach Ablauf des Tokens (30 Tage).
 */

import { t } from '../language.js'
import { Router, type NextFunction, type Request, type Response } from 'express'
import type { Logger } from 'pino'
import type { UserRole } from '../auth.js'
import { authMiddleware } from '../auth-middleware.js'
import type { BoardGenerations } from './generations.js'
import { LeitfadenStore } from './leitfaden.js'
import { courses } from './courses.js'
import { istReservierterRaum } from './module.js'
import { isValidCourseId } from './rooms.js'
import { createBoardTimeRouter } from './time.js'

export interface BoardRoutesOptions {
	board: { generations: BoardGenerations }
	logger: Logger
	/** Standard: server/board-content/ */
	leitfaden?: LeitfadenStore
}

/**
 * Wie requireRole, mit der aktuellen Rolle aus users.json (Gäste: teilnehmer; authMiddleware setzt req.user aus dem
 * Konto); ohne Konto → 401.
 */
function requireStoredRole(...roles: UserRole[]) {
	return (req: Request, res: Response, next: NextFunction): void => {
		const user = req.user
		if (!user) {
			res.status(401).json({ error: t('Not signed in', 'Nicht authentifiziert') })
			return
		}
		if (!roles.includes(user.role)) {
			res.status(403).json({ error: t('You do not have permission', 'Keine Berechtigung') })
			return
		}
		next()
	}
}

export function createBoardRoutes({
	board,
	logger,
	leitfaden = new LeitfadenStore(),
}: BoardRoutesOptions): Router {
	const router = Router()
	const log = (req: Request) => req.log ?? logger
	router.use(createBoardTimeRouter()) // GET /board/time ohne Anmeldung (time.ts)

	// Nur Staff: Teilnehmer bekommen 403, auch wenn sie die Adresse kennen. Kein public/, kein Client-Bundle.
	router.get(
		'/board/leitfaden/:modul',
		authMiddleware,
		requireStoredRole('trainer', 'freelancer'),
		(req: Request, res: Response) => {
			const inhalt = leitfaden.get(String(req.params.modul))
			if (!inhalt) {
				res.status(404).json({
					error: t('There is no trainer guide for this course', 'Kein Leitfaden für dieses Modul'),
				})
				return
			}
			res.set('Cache-Control', 'private, no-cache').type('application/json').send(inhalt)
		},
	)

	// Vor /:courseId/reset registriert, auch wenn sich die Pfade nicht überschneiden.
	router.post(
		'/board/rooms/reset-all',
		authMiddleware,
		requireStoredRole('trainer'),
		async (req: Request, res: Response) => {
			try {
				const { results, errors } = await board.generations.resetAll()
				log(req).info(
					{ boards: results.length, errors: errors.length },
					'Board: alle Boards zurückgesetzt (manuell)',
				)
				res.json({ success: errors.length === 0, results, errors })
			} catch (err) {
				log(req).error({ err }, 'Board-Reset aller Räume fehlgeschlagen')
				res.status(500).json({ error: t('Reset failed', 'Reset fehlgeschlagen') })
			}
		},
	)

	router.post(
		'/board/rooms/:courseId/reset',
		authMiddleware,
		requireStoredRole('trainer'),
		async (req: Request, res: Response) => {
			const courseId = String(req.params.courseId)
			if (!isValidCourseId(courseId)) {
				res.status(400).json({ error: t('Invalid courseId', 'Ungültige courseId') })
				return
			}
			const registry = courses()
			const modul = req.query.modul ?? registry.defaultCourse()
			if (!registry.has(modul)) {
				res.status(400).json({
					error: t(
						`Unknown course (allowed: ${registry.courses.map((c) => c.id).join(', ')})`,
						`Ungültiges Modul (erlaubt: ${registry.courses.map((c) => c.id).join(', ')})`,
					),
				})
				return
			}
			if (istReservierterRaum(courseId)) {
				res.status(409).json({
					error: t(
						'The template and course boards cannot be reset',
						'Vorlage und Kurs-Boards werden nicht zurückgesetzt',
					),
				})
				return
			}
			try {
				const result = await board.generations.reset(courseId, modul)
				if (!result) {
					res.status(404).json({
						error:
							modul === registry.defaultCourse()
								? t(
										`Room "${courseId}" has no board data`,
										`Raum "${courseId}" hat keine Board-Daten`,
									)
								: t(
										`Room "${courseId}" has no board data for ${modul}`,
										`Raum "${courseId}" hat keine Board-Daten für ${modul}`,
									),
					})
					return
				}
				res.json({ success: true, ...result })
			} catch (err) {
				log(req).error({ err, courseId, modul }, 'Board-Reset fehlgeschlagen')
				res.status(500).json({ error: t('Reset failed', 'Reset fehlgeschlagen') })
			}
		},
	)

	return router
}
