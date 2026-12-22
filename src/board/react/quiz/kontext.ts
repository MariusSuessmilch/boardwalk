import { createContext } from 'react'
import type { BoardIdentity, KursState, QuizKanal } from '../../sync'
import type { ConnectionStatus } from '../chrome/status'
import { isStaffRole } from '../kurs/gating'
import { t } from '../../../i18n'

/**
 * Was die Quiz-Karte (und der Hinweis „Quiz läuft“) von der Board-Seite braucht. `BoardPage` stellt es um das Board:
 * Die Karte hängt tief in `FrameView` (memo), das Kurs-Zustand, Rolle und Verbindung nicht kennt.
 */
export interface QuizKontextWert {
	kurs: KursState | null
	/** Quiz-Kanal der Verbindung; `null` ohne Sync (Dev ohne Anmeldung) */
	kanal: QuizKanal | null
	/** Rolle aus whoami; `null`, bis sie da ist */
	rolle: 'trainer' | 'freelancer' | 'teilnehmer' | null
	/** Trainer oder Freelancer */
	staff: boolean
	/** Kurs-Dokument beschreibbar (Trainer; Freelancer nicht in der Vorlage) */
	schreibbar: boolean
	status: ConnectionStatus
	/** Eigene Änderungen kommen seit Sekunden nicht an (die Verbindung hängt, gilt aber noch als offen) */
	haengt: boolean
	/** Dev ohne Anmeldung: lokaler Kurs-Zustand und lokaler Lauf (`lokal.ts`) */
	dev: boolean
	/** Vorlage: Staff spielt mit (Probelauf); der Server nimmt die Antworten nur dort an */
	vorlage: boolean
	/** Fußzeile für Staff ohne Schreibrecht */
	nurLesenHinweis: string
}

export const STANDARD_QUIZ_KONTEXT: QuizKontextWert = {
	kurs: null,
	kanal: null,
	rolle: null,
	staff: false,
	schreibbar: false,
	status: 'connecting',
	haengt: false,
	dev: false,
	vorlage: false,
	nurLesenHinweis: t('You can only view the quiz here.', 'Du kannst das Quiz hier nur ansehen.'),
}

export const QuizKontext = createContext<QuizKontextWert>(STANDARD_QUIZ_KONTEXT)

/** Kontext aus dem, was `BoardView` hat (Verbindung, Identität, Ziel). */
export function baueQuizKontext(e: {
	kurs: KursState | null
	kanal: QuizKanal | null
	me: BoardIdentity | null
	status: ConnectionStatus
	haengt?: boolean
	/** Dev ohne Anmeldung: lokaler Kurs-Zustand */
	dev: boolean
	ziel: { art: 'raum' | 'vorlage' | 'kurs-board'; nurLesen?: boolean }
}): QuizKontextWert {
	const staff = e.dev || isStaffRole(e.me?.role)
	return {
		kurs: e.kurs,
		kanal: e.kanal,
		rolle: e.me?.role ?? null,
		staff,
		schreibbar: e.kurs ? !e.kurs.readOnly && !e.ziel.nurLesen : false,
		status: e.status,
		haengt: e.haengt ?? false,
		dev: e.dev,
		vorlage: e.ziel.art === 'vorlage',
		nurLesenHinweis:
			e.ziel.art === 'vorlage'
				? t(
						'In the template, only trainers can run the quiz.',
						'In der Vorlage steuern Trainer das Quiz.',
					)
				: t('You can only view the quiz here.', 'Du kannst das Quiz hier nur ansehen.'),
	}
}
