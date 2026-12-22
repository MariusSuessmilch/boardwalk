/**
 * server/board/kurs-board-routes.ts — HTTP-Endpunkte der Kurs-Boards (Spec docs/superpowers/specs/2026-11-19-kurs-boards-design.md,
 * „Routen“ und „Rechte“).
 *
 *   GET  /board/kurs-boards            Trainer, Freelancer; alle Kurs-Boards `{ boards: KursBoardInfo[], namensmuster, zeitzone }`,
 *                                      eigene zuerst, dann Datum absteigend, dann Name; nie die E-Mail des Erstellers;
 *                                      `namensmuster` und `zeitzone` sind Einstellungen der Installation (installation.ts)
 *   POST /board/kurs-boards            Trainer, Freelancer; `{ modul, datum, trainer, gruppe }` → 201 `{ board, link, hinweise }`
 *                                      Ablauf: Folien einfrieren → Raum-ID → Vorlage kopieren → Eintrag anlegen (zuletzt:
 *                                      vorher gibt raumRecht den Raum niemandem). Scheitert das Anlegen nach der Kopie,
 *                                      wird der kopierte Raumordner wieder entfernt.
 *   POST /board/kurs-boards/:id/link   Trainer immer, Freelancer nur bei selbst angelegten Boards; erneuert den Link und
 *                                      schließt alle offenen Gast-Verbindungen dieses Raums (Staff bleibt verbunden)
 *   DELETE /board/kurs-boards/:id      Trainer immer, Freelancer nur bei selbst angelegten Boards; Rumpf `{ name }` muss der
 *                                      genaue Name des Boards sein (400 mit `feld: 'name'`), Vorlagen 403, unbekannt 404.
 *                                      Reihenfolge: Eintrag aus kurs-boards.json → Verbindungen schließen und Dokumente
 *                                      ohne Zurückschreiben entladen → Raumordner → Folienstand, wenn kein Board ihn braucht.
 *                                      200 `{ id, dateienEntfernt, hinweis? }`; scheitert das Entfernen der Dateien, bleibt
 *                                      das Board unerreichbar und `dateienEntfernt` ist false.
 *
 * Die Rolle kommt live aus dem Konto (authMiddleware, kontoAusSitzung: users.json bzw. Gast-Eintrag), nie aus dem
 * Token. Fehler gehen als `{ error }` ohne Stacktrace an den Client und werden mit `req.log` protokolliert. Die öffentliche Auslieferung der
 * eingefrorenen Folien (`GET /board/inhalt/…`, inhalte.ts) hängt sync.ts getrennt ein, hinter authMiddleware.
 */

import { t } from '../language.js'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { Router, type NextFunction, type Request, type Response } from 'express'
import type { Hocuspocus } from '@hocuspocus/server'
import type { Logger } from 'pino'
import type { Konto } from '../auth.js'
import { authMiddleware } from '../auth-middleware.js'
import type { BoardGenerations } from './generations.js'
import { entferneStandWennUnbenutzt, friereInhalteEin } from './inhalte.js'
import {
	kopiereVorlage,
	type KopieErgebnis,
	type KopieOptionen,
	type VorlageZugriff,
} from './kopie.js'
import {
	gueltigesDatum,
	KURS_BOARD_ID,
	kursBoards,
	neueKursBoardId,
	textFeld,
	type KursBoard,
	type KursBoardLink,
	type KursBoardStore,
} from './kurs-boards.js'
import type { BoardQuiz } from './quiz.js'
import { courses } from './courses.js'
import { installationSettings } from './installation.js'
import { istVorlageRaum } from './module.js'
import { schliesseGastVerbindungen, verwerfeRaum, vorlageZugriff } from './server.js'
import { announceSlides, moveShapesOfBoard, slideBoxes } from './slide-update.js'

/** Was die Liste und das Anlegen über ein Kurs-Board melden (ohne E-Mail des Erstellers). */
export interface KursBoardInfo {
	id: string
	modul: KursBoard['modul']
	datum: string
	trainer: string
	gruppe: string
	name: string
	stand: string
	erstelltVonName: string
	erstelltAm: string
	/** vom abfragenden Konto angelegt (Vergleich über die E-Mail, Groß-/Kleinschreibung egal) */
	eigenes: boolean
	/** Trainer immer, Freelancer nur bei eigenen Boards */
	darfLinkErneuern: boolean
	/** Trainer immer, Freelancer nur bei eigenen Boards */
	darfLoeschen: boolean
	link: KursBoardLink
}

export interface KursBoardRoutesOptions {
	/** Hocuspocus des Boards: offene Dokumente (Kopie, Gast-Verbindungen schließen, neue Folien) und Generationen */
	board: Pick<Hocuspocus, 'documents' | 'openDirectConnection'> & {
		generations: Pick<BoardGenerations, 'current'>
		quiz?: Pick<BoardQuiz, 'verwerfen'>
	}
	/** Wurzel der Board-Dateien (`server/data/board`) */
	dataDir: string
	logger: Logger
	/** Standard: `kursBoards()` */
	store?: KursBoardStore
	/** Standard: `friereInhalteEin` */
	friere?: (modul: string) => Promise<string>
	/** Standard: `kopiereVorlage` */
	kopiere?: (optionen: KopieOptionen) => Promise<KopieErgebnis>
	/** Standard: aus `board` (Generation der Vorlage, Stand aus dem Speicher) */
	zugriff?: VorlageZugriff
	/** Standard: schließt die Gast-Verbindungen im Hocuspocus des Boards; Rückgabe: Zahl der geschlossenen */
	schliesseGaeste?: (raum: string) => number
	/** Standard: `verwerfeRaum` auf `board`; schließt alle Verbindungen, entlädt die Dokumente ohne Schreiben */
	verwerfe?: (raum: string) => Promise<number>
	/** Wurzel der eingefrorenen Folienstände (Standard: `inhalteDir()`) */
	inhalteDir?: string
	/** Standard: `entferneStandWennUnbenutzt` (Tests: verlangsamen) */
	entferneStand?: typeof entferneStandWennUnbenutzt
	/** So lange (ms) bleibt ein abgelöster Folienstand liegen, offene Seiten laden daraus noch (Standard 10 min) */
	alterStandMs?: number
	/** Standard: `rm -rf` des Raumordners (Tests: Fehler einspritzen) */
	entferneRaumordner?: (ordner: string) => Promise<void>
}

const ALTER_STAND_MS = 10 * 60 * 1000

const istStaff = (konto: Konto) => konto.role === 'trainer' || konto.role === 'freelancer'
const gleicheMail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const istEigenes = (board: KursBoard, konto: Konto) =>
	gleicheMail(board.erstelltVon.email, konto.email)

/** Trainer immer, sonst nur wer das Board angelegt hat. */
const darfLinkErneuern = (board: KursBoard, konto: Konto) =>
	konto.role === 'trainer' || (istStaff(konto) && istEigenes(board, konto))

/** Dasselbe Recht wie beim Erneuern des Links: Trainer immer, sonst nur wer das Board angelegt hat. */
const darfLoeschen = darfLinkErneuern

export function kursBoardInfo(board: KursBoard, konto: Konto): KursBoardInfo {
	return {
		id: board.id,
		modul: board.modul,
		datum: board.datum,
		trainer: board.trainer,
		gruppe: board.gruppe,
		name: board.name,
		stand: board.stand,
		erstelltVonName: board.erstelltVon.name,
		erstelltAm: board.erstelltAm,
		eigenes: istEigenes(board, konto),
		darfLinkErneuern: darfLinkErneuern(board, konto),
		darfLoeschen: darfLoeschen(board, konto),
		link: { ...board.link },
	}
}

/** Reihenfolge der Liste: eigene zuerst, dann Datum absteigend, dann Name. */
function sortiere(boards: KursBoardInfo[]): KursBoardInfo[] {
	return [...boards].sort(
		(a, b) =>
			Number(b.eigenes) - Number(a.eigenes) ||
			b.datum.localeCompare(a.datum) ||
			a.name.localeCompare(b.name, 'de'),
	)
}

type MitKonto = Response & { locals: { konto: Konto } }

/** Nur Trainer und Freelancer, mit aktuellem Konto (users.json); unbekanntes Konto → 401, Gast und Teilnehmer → 403. */
function staffKonto(req: Request, res: Response, next: NextFunction): void {
	const konto = req.user ?? null
	if (!konto) {
		res.status(401).json({ error: t('Not signed in', 'Nicht authentifiziert') })
		return
	}
	if (!istStaff(konto) || konto.gast) {
		res.status(403).json({ error: t('You do not have permission', 'Keine Berechtigung') })
		return
	}
	res.locals.konto = konto
	next()
}

/** Prüft den Rumpf des Anlegens; liefert die Felder oder die erste verständliche Meldung. */
function pruefeEingabe(
	body: unknown,
):
	| { ok: true; modul: KursBoard['modul']; datum: string; trainer: string; gruppe: string }
	| { ok: false; feld: string; error: string } {
	const rumpf = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
	const registry = courses()
	// offered = not archived, and an uploaded course needs a current version (boardList)
	const angeboten = registry.boardList().map((b) => b.modul)
	if (typeof rumpf.modul !== 'string' || !angeboten.includes(rumpf.modul)) {
		return {
			ok: false,
			feld: 'modul',
			error: t(
				`Please choose a course (${angeboten.join(', ')}).`,
				`Bitte ein Modul wählen (${angeboten.join(', ')}).`,
			),
		}
	}
	if (!gueltigesDatum(rumpf.datum)) {
		return {
			ok: false,
			feld: 'datum',
			error: t(
				'Please enter a valid date as YYYY-MM-DD.',
				'Bitte ein gültiges Datum im Format JJJJ-MM-TT angeben.',
			),
		}
	}
	const trainer = textFeld(rumpf.trainer)
	if (trainer === null) {
		return {
			ok: false,
			feld: 'trainer',
			error: t(
				'The trainer name must be 1 to 40 characters long, without line breaks or control characters.',
				'Der Name des Trainers muss 1 bis 40 Zeichen lang sein, ohne Zeilenumbrüche und Steuerzeichen.',
			),
		}
	}
	const gruppe = textFeld(rumpf.gruppe)
	if (gruppe === null) {
		return {
			ok: false,
			feld: 'gruppe',
			error: t(
				'The group must be 1 to 40 characters long, without line breaks or control characters.',
				'Die Gruppe muss 1 bis 40 Zeichen lang sein, ohne Zeilenumbrüche und Steuerzeichen.',
			),
		}
	}
	return { ok: true, modul: rumpf.modul, datum: rumpf.datum, trainer, gruppe }
}

export function createKursBoardRoutes(options: KursBoardRoutesOptions): Router {
	const { board, dataDir, logger } = options
	const friere = options.friere ?? ((modul: string) => friereInhalteEin(modul))
	const kopiere = options.kopiere ?? kopiereVorlage
	const zugriff = options.zugriff ?? vorlageZugriff(board)
	const schliesseGaeste =
		options.schliesseGaeste ?? ((raum: string) => schliesseGastVerbindungen(board, raum))
	const verwerfe = options.verwerfe ?? ((raum: string) => verwerfeRaum(board, raum))
	const entferneRaumordner =
		options.entferneRaumordner ?? ((ordner: string) => rm(ordner, { recursive: true, force: true }))
	const store = () => options.store ?? kursBoards()
	const entferneStand = options.entferneStand ?? entferneStandWennUnbenutzt
	// Folienstände, die ein Anlegen gerade verwendet (nach dem Einfrieren, bis der Eintrag steht), und solche, die ein
	// Löschen gerade entfernt. Nur das Entfernen eines Standes schließt sich mit dem Anlegen aus, nichts sonst.
	const reserviert = new Map<string, number>()
	const entfernend = new Map<string, Promise<unknown>>()
	const log = (req: Request) => req.log ?? logger
	const router = Router()

	/**
	 * Entfernt einen Folienstand, wenn ihn kein Board und kein Anlegen mehr braucht. Läuft schon eine Entfernung für
	 * denselben Stand, wird sie abgewartet statt eine zweite zu starten; der Eintrag in `entfernend` gehört dem, der
	 * ihn angelegt hat, und nur der löscht ihn wieder. So sieht ein Anlegen eine laufende Entfernung immer.
	 */
	async function entferneStandGeordnet(stand: string): Promise<void> {
		const laufende = entfernend.get(stand)
		if (laufende) {
			await laufende
			return
		}
		// Prüfung und Eintrag ohne Unterbrechung
		const lauf = entferneStand(
			stand,
			(s) => store().standBenutzt(s) || (reserviert.get(s) ?? 0) > 0,
			options.inhalteDir,
		)
		entfernend.set(stand, lauf)
		try {
			await lauf
		} finally {
			if (entfernend.get(stand) === lauf) entfernend.delete(stand)
		}
	}

	/** Friert ein; wird der Stand gerade entfernt, abwarten und neu einfrieren (er entsteht dann neu). */
	async function friereGeordnet(modul: string): Promise<string> {
		for (;;) {
			const stand = await friere(modul)
			const entfernt = entfernend.get(stand)
			if (!entfernt) return stand
			await entfernt.catch(() => undefined)
		}
	}

	router.get('/board/kurs-boards', authMiddleware, staffKonto, (_req: Request, res: Response) => {
		const konto = (res as MitKonto).locals.konto
		const boards = store()
			.alle()
			.map((b) => kursBoardInfo(b, konto))
		res.json({ boards: sortiere(boards), ...installationSettings() })
	})

	router.post(
		'/board/kurs-boards',
		authMiddleware,
		staffKonto,
		async (req: Request, res: Response) => {
			const konto = (res as MitKonto).locals.konto
			// Ohne Kursindex weiß der Server nicht, welche Kurse es gibt: keine neuen Boards
			if (!courses().ok) {
				log(req).error(
					{ problem: courses().problem },
					'Kurs-Board nicht angelegt: Kursindex unbrauchbar',
				)
				res.status(503).json({
					error: t(
						'The course list is missing or broken, so boards cannot be created.',
						'Der Kursindex fehlt oder ist ungültig; Boards können nicht angelegt werden.',
					),
				})
				return
			}
			const eingabe = pruefeEingabe(req.body)
			if (!eingabe.ok) {
				res.status(400).json({ error: eingabe.error, feld: eingabe.feld })
				return
			}
			const { modul, datum, trainer, gruppe } = eingabe
			{
				let stand: string
				try {
					stand = await friereGeordnet(modul)
				} catch (err) {
					log(req).error({ err, modul }, 'Kurs-Board: Folien einfrieren fehlgeschlagen')
					res.status(502).json({
						error: t(
							'Could not fetch the slides of this course. Please try again later.',
							'Die Folien des Moduls konnten nicht geholt werden. Bitte später noch einmal versuchen.',
						),
					})
					return
				}

				reserviert.set(stand, (reserviert.get(stand) ?? 0) + 1)
				let eintragGeschrieben = false
				try {
					let id = neueKursBoardId(datum, modul)
					// gelöschte IDs nie wieder vergeben (sonst passten alte Gast-Sitzungen zu einem neuen Board)
					for (let i = 0; i < 10 && (store().warGeloescht(id) || store().get(id)); i++) {
						id = neueKursBoardId(datum, modul)
					}
					let hinweise: string[] = []
					try {
						const kopie = await kopiere({
							modul,
							zielRaum: id,
							dataDir,
							zugriff,
							logger: log(req),
						})
						hinweise = kopie.fehlendeAssets.map((datei) =>
							t(`File missing in the template: ${datei}`, `Datei in der Vorlage fehlt: ${datei}`),
						)
					} catch (err) {
						log(req).error({ err, modul, id }, 'Kurs-Board: Kopie der Vorlage fehlgeschlagen')
						res.status(500).json({
							error: t(
								'Could not create the board from the template.',
								'Das Board konnte nicht aus der Vorlage angelegt werden.',
							),
						})
						return
					}

					let angelegt: KursBoard
					try {
						angelegt = store().anlegen({
							id,
							modul,
							datum,
							trainer,
							gruppe,
							stand,
							erstelltVon: { email: konto.email, name: konto.name },
						})
					} catch (err) {
						log(req).error({ err, modul, id }, 'Kurs-Board: Eintrag anlegen fehlgeschlagen')
						await rm(path.join(dataDir, id), { recursive: true, force: true }).catch((e: unknown) =>
							log(req).error({ err: e, id }, 'Kurs-Board: Raumordner nicht entfernt'),
						)
						res.status(500).json({
							error: t('Could not create the board.', 'Das Board konnte nicht angelegt werden.'),
						})
						return
					}

					if (hinweise.length > 0) {
						log(req).warn({ id, hinweise }, 'Kurs-Board angelegt, Dateien der Vorlage fehlen')
					}
					eintragGeschrieben = true
					log(req).info({ id, modul, stand }, 'Kurs-Board angelegt')
					res.status(201).json({
						board: kursBoardInfo(angelegt, konto),
						link: angelegt.link,
						hinweise,
					})
				} finally {
					const rest = (reserviert.get(stand) ?? 1) - 1
					if (rest > 0) reserviert.set(stand, rest)
					else reserviert.delete(stand)
					// Scheiterte das Anlegen, hat eine Löschung den Stand womöglich nur wegen der Reservierung stehen lassen
					if (!eintragGeschrieben) {
						await entferneStandGeordnet(stand).catch((err: unknown) =>
							log(req).error({ err, stand }, 'Kurs-Board: Folienstand nicht entfernt'),
						)
					}
				}
			}
		},
	)

	router.post(
		'/board/kurs-boards/:id/link',
		authMiddleware,
		staffKonto,
		(req: Request, res: Response) => {
			const konto = (res as MitKonto).locals.konto
			const id = String(req.params.id)
			const vorhanden = store().get(id)
			if (!vorhanden) {
				res.status(404).json({ error: t('Course board not found', 'Kurs-Board nicht gefunden') })
				return
			}
			if (!darfLinkErneuern(vorhanden, konto)) {
				res.status(403).json({
					error: t(
						'Only trainers or the person who created the board can renew the link',
						'Nur Trainer oder wer das Board angelegt hat, darf den Link erneuern',
					),
				})
				return
			}
			try {
				const neu = store().linkErneuern(id)
				if (!neu) {
					res.status(404).json({ error: t('Course board not found', 'Kurs-Board nicht gefunden') })
					return
				}
				const geschlossen = schliesseGaeste(id)
				log(req).info({ id, version: neu.link.version, geschlossen }, 'Kurs-Board: Link erneuert')
				res.json({ link: neu.link })
			} catch (err) {
				log(req).error({ err, id }, 'Kurs-Board: Link erneuern fehlgeschlagen')
				res
					.status(500)
					.json({ error: t('Could not renew the link.', 'Der Link konnte nicht erneuert werden.') })
			}
		},
	)

	// Aktuelle Folien des Kurses auf ein bestehendes Board übernehmen (slide-update.ts); Link und Inhalte bleiben
	router.post(
		'/board/kurs-boards/:id/slides',
		authMiddleware,
		staffKonto,
		async (req: Request, res: Response) => {
			const konto = (res as MitKonto).locals.konto
			const id = String(req.params.id)
			const vorher = store().get(id)
			if (!vorher) {
				res.status(404).json({ error: t('Course board not found', 'Kurs-Board nicht gefunden') })
				return
			}
			if (!darfLinkErneuern(vorher, konto)) {
				res.status(403).json({
					error: t(
						'Only trainers or the person who created the board can update its slides',
						'Nur Trainer oder wer das Board angelegt hat, darf die Folien aktualisieren',
					),
				})
				return
			}
			let stand: string
			try {
				stand = await friereGeordnet(vorher.modul)
			} catch (err) {
				log(req).error({ err, id }, 'Kurs-Board: Folien einfrieren fehlgeschlagen')
				res.status(502).json({
					error: t(
						'Could not fetch the slides of this course. Please try again later.',
						'Die Folien des Moduls konnten nicht geholt werden. Bitte später noch einmal versuchen.',
					),
				})
				return
			}
			if (stand === vorher.stand) {
				res.json({ board: kursBoardInfo(vorher, konto), updated: false })
				return
			}
			reserviert.set(stand, (reserviert.get(stand) ?? 0) + 1)
			try {
				const [alt, neu] = await Promise.all([
					// Fehlt der alte Stand, ist nicht bekannt, welche Notiz zu welcher Folie gehört: nichts verschieben
					slideBoxes(vorher.stand, options.inhalteDir).catch(() => []),
					slideBoxes(stand, options.inhalteDir),
				])
				// Hat ein zweiter Aufruf die Folien inzwischen getauscht, sind die Notizen schon verschoben
				const inzwischen = store().get(id)
				if (inzwischen && inzwischen.stand !== vorher.stand) {
					res.json({ board: kursBoardInfo(inzwischen, konto), updated: inzwischen.stand === stand })
					return
				}
				const nachher = store().standSetzen(id, stand)
				if (!nachher) {
					res.status(404).json({ error: t('Course board not found', 'Kurs-Board nicht gefunden') })
					return
				}
				let verschoben: number
				try {
					verschoben = await moveShapesOfBoard(board, nachher, alt, neu)
				} catch (err) {
					store().standSetzen(id, vorher.stand)
					throw err
				}
				const benachrichtigt = announceSlides(board, nachher)
				log(req).info(
					{ id, vorher: vorher.stand, stand, verschoben, benachrichtigt },
					'Kurs-Board: Folien aktualisiert',
				)
				setTimeout(() => {
					void entferneStandGeordnet(vorher.stand).catch((err: unknown) =>
						logger.error({ err, stand: vorher.stand }, 'Kurs-Board: Folienstand nicht entfernt'),
					)
				}, options.alterStandMs ?? ALTER_STAND_MS).unref()
				res.json({ board: kursBoardInfo(nachher, konto), updated: true })
			} catch (err) {
				log(req).error({ err, id, stand }, 'Kurs-Board: Folien aktualisieren fehlgeschlagen')
				res.status(500).json({
					error: t('Could not update the slides.', 'Die Folien konnten nicht aktualisiert werden.'),
				})
			} finally {
				const rest = (reserviert.get(stand) ?? 1) - 1
				if (rest > 0) reserviert.set(stand, rest)
				else reserviert.delete(stand)
			}
		},
	)

	router.delete(
		'/board/kurs-boards/:id',
		authMiddleware,
		staffKonto,
		async (req: Request, res: Response) => {
			const konto = (res as MitKonto).locals.konto
			const id = String(req.params.id)
			if (istVorlageRaum(id.toLowerCase())) {
				res.status(403).json({
					error: t('Templates cannot be deleted', 'Vorlagen können nicht gelöscht werden'),
				})
				return
			}
			const vorhanden = KURS_BOARD_ID.test(id) ? store().get(id) : null
			if (!vorhanden) {
				res.status(404).json({ error: t('Course board not found', 'Kurs-Board nicht gefunden') })
				return
			}
			if (!darfLoeschen(vorhanden, konto)) {
				res.status(403).json({
					error: t(
						'Only trainers or the person who created the board can delete it',
						'Nur Trainer oder wer das Board angelegt hat, darf es löschen',
					),
				})
				return
			}
			const rumpf = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
				string,
				unknown
			>
			if (rumpf.name !== vorhanden.name) {
				res.status(400).json({
					error: t(
						'The name you entered does not match the name of the board.',
						'Der eingegebene Name stimmt nicht mit dem Namen des Boards überein.',
					),
					feld: 'name',
				})
				return
			}

			const rolle = konto.role
			// 1. Eintrag: danach lösen weder Gruppenlink noch Gast-Sitzungen noch raumRecht den Raum noch auf
			try {
				const entfernt = store().loeschen(id)
				if (!entfernt) {
					res.status(404).json({ error: t('Course board not found', 'Kurs-Board nicht gefunden') })
					return
				}
			} catch (err) {
				log(req).error({ err, id }, 'Kurs-Board: Eintrag löschen fehlgeschlagen')
				log(req).info(
					{ id, modul: vorhanden.modul, rolle, ergebnis: 'fehlgeschlagen' },
					'Kurs-Board gelöscht',
				)
				res.status(500).json({
					error: t('Could not delete the board.', 'Das Board konnte nicht gelöscht werden.'),
				})
				return
			}

			// 2. Verbindungen schließen, Dokumente ohne Zurückschreiben entladen; 3. Dateien
			let dateienEntfernt = true
			let geschlossen = 0
			try {
				geschlossen = await verwerfe(id)
				await entferneRaumordner(path.join(dataDir, id))
			} catch (err) {
				dateienEntfernt = false
				log(req).error({ err, id }, 'Kurs-Board: Dateien nach dem Löschen nicht entfernt')
			}

			// 4. Folienstand, wenn kein anderes Board ihn braucht (kein Personenbezug, Fehler nur protokolliert)
			try {
				await entferneStandGeordnet(vorhanden.stand)
			} catch (err) {
				log(req).error(
					{ err, id, stand: vorhanden.stand },
					'Kurs-Board: Folienstand nicht entfernt',
				)
			}

			log(req).info(
				{
					id,
					modul: vorhanden.modul,
					rolle,
					geschlossen,
					ergebnis: dateienEntfernt ? 'gelöscht' : 'gelöscht, Dateien verbleiben',
				},
				'Kurs-Board gelöscht',
			)
			res.json(
				dateienEntfernt
					? { id, dateienEntfernt: true }
					: {
							id,
							dateienEntfernt: false,
							hinweis: t(
								'The board is deleted, but its files could not be removed. Please ask your administrator to remove the folder.',
								'Das Board ist gelöscht, aber seine Dateien konnten nicht entfernt werden. Bitte die Administration bitten, den Ordner zu entfernen.',
							),
						},
			)
		},
	)

	return router
}
