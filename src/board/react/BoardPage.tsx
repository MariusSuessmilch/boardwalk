import { t } from '../../i18n'
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from 'react'
import * as Y from 'yjs'
import { fetchWsToken, type AuthUser } from '../../auth'
import { AdminPanel } from '../../ui/AdminPanel'
import { getViewportPageBounds, unionBoxes, zoomToBounds } from '../core'
import type { Box, Camera, Size } from '../core'
import {
	bestimmeZiel,
	brauchtKursBoardListe,
	InhaltAbgewiesen,
	gemerktesModul,
	ladeKursBoards,
	ladeZielManifest,
	merkeModul,
	vorlageAdresse,
	type BoardZiel,
} from '../content/modul'
import type { BoardContentManifest, ContentDoc } from '../content/types'
import {
	KursState,
	boardWsUrl,
	connectBoard,
	isReadOnlyStatus,
	type BoardLoss,
	type BoardStatus,
	type FollowController,
	type QuizKanal,
} from '../sync'
import { useAuthGate } from './auth-gate'
import { BoardCanvas } from './BoardCanvas'
import { BoardTools } from './BoardTools'
import { buehnenHuelle, useBuehne } from './buehne/buehne'
import { BuehnenAbdeckung } from './buehne/BuehnenAbdeckung'
import { BuehnenLeiste } from './buehne/BuehnenLeiste'
import { CameraController } from './camera-controller'
import { BoardHeader } from './chrome/BoardHeader'
import { ConnectionNotices } from './chrome/ConnectionNotices'
import { FrameNav } from './chrome/FrameNav'
import { SettingsDialog } from './chrome/SettingsDialog'
import { ShortcutHelp } from './chrome/ShortcutHelp'
import type { ConnectionStatus } from './chrome/status'
import { TopRightPanel } from './chrome/TopRightPanel'
import { UndoRedo } from './chrome/UndoRedo'
import { ZoomBar } from './chrome/ZoomBar'
import { CAMERA_IDLE_MS } from './constants'
import { CopyNotice } from './CopyNotice'
import { DocPanel } from './DocPanel'
import { bindConnection } from './editor/bind-connection'
import { BoardEditor } from './editor/BoardEditor'
import { installClipboard } from './editor/clipboard'
import { BoardEditorProvider } from './editor/context'
import type { KeyInput } from './editor/types'
import { fitInsets, isCoarsePointer } from './fit'
import { FollowStatus } from './kurs/FollowStatus'
import { useModulSchriften } from './modul-schriften'
import { isStaffIdentity } from './kurs/gating'
import { HiddenCovers } from './kurs/HiddenCovers'
import { UploadPlatzhalter } from './media/UploadPlatzhalter'
import { useFollowState, useHiddenSet, usePeople, useSession, useViewerCount } from './kurs/hooks'
import { arrowNavigation, focusedFrame, stepFrame } from './kurs/navigation'
import { laufendeFrage } from './quiz/hinweis'
import { useQuizSteuerungen } from './quiz/hooks'
import { baueQuizKontext, QuizKontext } from './quiz/kontext'
import { erzeugeLokalenKanal } from './quiz/lokal'
import { useNewSlides } from './new-slides'
import { usePhone } from './quiz/phone'
import { PhoneQuiz } from './quiz/PhoneQuiz'
import { QuizHinweis } from './quiz/QuizHinweis'
import { TimerControl } from './kurs/TimerControl'
import { readBeta, writeBeta, type BetaFeatures } from './text-edit/beta'
import { TextEditContext } from './text-edit/context'
import { TextEditController } from './text-edit/controller'
import { useFollowController } from './kurs/useFollowController'
import { lastSlide, useLastSlide } from './last-slide'
import { gruppenName, layoutFrames, navigationBox } from './layout'
import { printAddress } from './print/print-layout'
import { folgenAusManifest } from './wege'
import { LeitfadenSlot } from './leitfaden/LeitfadenSlot'
import { PRAESENTIEREN } from './praesentieren'
import { ToolBar } from './ToolBar'
import { warnBeforeUnload } from './unload-warning'
import './board.css'
import './chrome/chrome.css'
import './kurs/kurs.css'
import './text-edit/text-edit.css'
import './buehne/buehne.css'

/** Nach so langer Kameraruhe (ms) gilt der Frame im Bild als aktuelle Folie. */
const FOCUS_IDLE_MS = CAMERA_IDLE_MS

/** Gleiche Kamera bis auf einen Bildschirm-px. */
const sameCamera = (a: Camera, b: Camera) =>
	Math.abs(a.z - b.z) <= b.z * 1e-3 &&
	Math.abs(a.x - b.x) * b.z < 1 &&
	Math.abs(a.y - b.y) * b.z < 1

/** Nur im Dev-Server: Handgriff für scripts/board-perf/measure.ts und scripts/board-e2e. */
export interface BoardDevHandle {
	ready: boolean
	controller: CameraController
	editor: BoardEditor
	frameIds: string[]
	/** aktuelle Folie (Index in frameIds, −1 = Übersicht) */
	index: number
	kurs: KursState | null
	/** Quiz-Kanal (Browser-Suite: Antworten schicken, Stände lesen); `null` ohne Verbindung */
	quiz: QuizKanal | null
	follow: FollowController | null
	goTo: (index: number, animate?: boolean) => Promise<void>
	showAll: (animate?: boolean) => Promise<void>
	fitBox: (box: Box, animate?: boolean) => Promise<void>
}

declare global {
	interface Window {
		__board?: BoardDevHandle
	}
}

function Screen({
	title,
	children,
	action,
}: {
	title: string
	children?: ReactNode
	/** Knopf unter dem Text (z. B. „Erneut versuchen“) */
	action?: ReactNode
}) {
	return (
		<div className="board-screen">
			<strong>{title}</strong>
			{children && <span>{children}</span>}
			{action}
		</div>
	)
}

/**
 * Board-Seite: Auth-Gate wie beim Board. Im Dev-Server mit ?dev=1 öffnet das Board auch ohne Anmeldung, dann
 * aber nur lokal (ohne Sync); synchronisiert wird immer nur mit echtem Session-Token.
 */
export default function BoardPage() {
	const devBypass = import.meta.env.DEV && new URLSearchParams(location.search).get('dev') === '1'
	const { auth, retry } = useAuthGate(devBypass)

	return (
		<div className="board-root">
			{auth.state === 'pruefen' && (
				<Screen title={t('Checking your sign-in …', 'Authentifizierung wird geprüft …')} />
			)}
			{auth.state === 'abgelehnt' && (
				<Screen title={t('Not signed in', 'Nicht angemeldet')}>
					{t(
						'Please use the invite link from your trainer.',
						'Bitte den Einladungslink vom Trainer verwenden.',
					)}
				</Screen>
			)}
			{auth.state === 'nicht-erreichbar' && (
				<Screen
					title={t('Cannot reach the server', 'Server nicht erreichbar')}
					action={
						<button type="button" onClick={retry} disabled={auth.retrying}>
							{auth.retrying
								? t('Trying …', 'Wird versucht …')
								: t('Try again', 'Erneut versuchen')}
						</button>
					}
				>
					{t(
						'The board cannot reach the server right now (Wi-Fi or server). It keeps trying automatically.',
						'Das Board erreicht den Server gerade nicht (WLAN oder Server) und versucht es automatisch weiter.',
					)}
				</Screen>
			)}
			{auth.state === 'ok' && <ManifestLoader user={auth.user} />}
		</div>
	)
}

// Eigener Chunk: Teilnehmende laden ihn nie, Staff erst beim Öffnen des Panels.
/** So lange (ms) dürfen eigene Änderungen unbestätigt sein, bevor die Verbindung als hängend gilt. */
const HAENGT_MS = 2500

/** `true`, sobald `an` ohne Unterbrechung `ms` lang gilt. */
function useAnhaltend(an: boolean, ms: number): boolean {
	const [lange, setLange] = useState(false)
	useEffect(() => {
		if (!an) return
		const id = window.setTimeout(() => setLange(true), ms)
		return () => {
			window.clearTimeout(id)
			setLange(false)
		}
	}, [an, ms])
	return an && lange
}

const KursBoardsPanel = lazy(() => import('./kurs-boards/KursBoardsPanel'))

/**
 * Bestimmt das Board-Ziel (content/modul.ts, `bestimmeZiel`) und lädt dessen Manifest: Kurs-Board der Anmeldung
 * (Gast, Teilnehmer), sonst für Staff `?board=` (Liste vom Server), `?vorlage=` oder ohne Angabe die Vorlage des
 * gemerkten Moduls (Start); das Board des eigenen Raums für Teilnehmer mit Konto und für Staff mit `?modul=`.
 */
function ManifestLoader({ user }: { user: AuthUser | null }) {
	const [geladen, setGeladen] = useState<{
		ziel: BoardZiel
		manifest: BoardContentManifest
	} | null>(null)
	/** `abgewiesen`: 401 vom Inhalt (nginx liefert /board-content/ nur mit gültiger Sitzung, content/modul.ts) */
	const [error, setError] = useState<{ text: string; abgewiesen: boolean } | null>(null)
	const [attempt, setAttempt] = useState(0)

	useEffect(() => {
		let alive = true
		const suche = location.search
		const dev = import.meta.env.DEV
		const bestimme = async () => {
			const liste = brauchtKursBoardListe(user, suche) ? await ladeKursBoards() : null
			const ergebnis = bestimmeZiel(user, suche, dev, gemerktesModul(), liste)
			if ('fehler' in ergebnis) throw new Error(ergebnis.fehler)
			return { ziel: ergebnis.ziel, manifest: await ladeZielManifest(ergebnis.ziel) }
		}
		bestimme().then(
			(data) => alive && setGeladen(data),
			(e: unknown) => {
				if (!alive) return
				// Die Seite zeigt nur einen Satz; Einzelheiten bleiben für die Fehlersuche in der Konsole.
				console.warn('[board] Board-Ziel oder Manifest nicht geladen:', e)
				setError({
					text: e instanceof Error ? e.message : String(e),
					abgewiesen: e instanceof InhaltAbgewiesen,
				})
			},
		)
		return () => {
			alive = false
		}
	}, [user, attempt])

	const reload = useCallback(() => {
		setError(null)
		setAttempt((n) => n + 1)
	}, [])

	if (error?.abgewiesen)
		return <Screen title={t('Not signed in', 'Nicht angemeldet')}>{error.text}</Screen>
	if (error) {
		return (
			<Screen
				title={t('Could not load the board', 'Board nicht ladbar')}
				action={
					<button type="button" onClick={reload}>
						{t('Reload', 'Erneut laden')}
					</button>
				}
			>
				{error.text}
			</Screen>
		)
	}
	if (!geladen) return <Screen title={t('Loading board …', 'Lade Board …')} />
	return <BoardView manifest={geladen.manifest} user={user} ziel={geladen.ziel} />
}

/** Menü „Vorlagen“: Modul merken (der Start ohne Angabe öffnet es wieder) und die Vorlage öffnen (lädt die Seite neu). */
function wechsleVorlage(modul: string) {
	merkeModul(modul)
	window.location.assign(vorlageAdresse(modul, window.location.href))
}

interface BoardConnectionState {
	status: ConnectionStatus
	/** Kurs-Zustand (ausgeblendet, Timer, Folgen); lokal ein nicht geteilter, sonst `null` bis verbunden */
	kurs: KursState | null
	/** Kurs-Dokument mindestens einmal abgeglichen */
	kursSynced: boolean
	/** Quiz-Kanal der Verbindung; `null` ohne Verbindung (Dev ohne Anmeldung, vor dem Verbinden) */
	quiz: QuizKanal | null
	/** Lokale Änderungen, die der Server noch nicht bestätigt hat */
	unsent: boolean
	/** Folienstand, den das Kurs-Board laut Server zeigt; `null`, solange er es nicht gesagt hat */
	slidesStand: string | null
	/** Letzte Meldung über verworfene bzw. nicht speicherbare Arbeit (Reset, voll, zu groß); `null` = keine */
	loss: BoardLoss | null
	dismissLoss: () => void
}

/**
 * Verbindet den Editor mit dem Sync-Server (Token je Verbindungsaufbau über fetchWsToken, Raum und Modul des
 * Board-Ziels).
 */
function useBoardConnection(
	editor: BoardEditor,
	user: AuthUser | null,
	ziel: BoardZiel,
): BoardConnectionState {
	const { raum, modul, nurLesen = false } = ziel
	const [status, setStatus] = useState<ConnectionStatus>('connecting')
	const [kurs, setKurs] = useState<KursState | null>(null)
	const [kursSynced, setKursSynced] = useState(false)
	const [quiz, setQuiz] = useState<QuizKanal | null>(null)
	const [unsent, setUnsent] = useState(false)
	const [loss, setLoss] = useState<BoardLoss | null>(null)
	const [slidesStand, setSlidesStand] = useState<string | null>(null)
	const dismissLoss = useCallback(() => setLoss(null), [])
	// Dev ohne Anmeldung: Kurs-Funktionen zum Ausprobieren, nichts wird geteilt.
	const localKurs = useMemo(
		() => (user ? null : new KursState(new Y.Doc(), { readOnly: false })),
		[user],
	)
	// Dev ohne Anmeldung: Quiz-Kanal im Speicher, eine Person steuert und antwortet (`quiz/lokal.ts`)
	const localQuiz = useMemo(() => (localKurs ? erzeugeLokalenKanal(localKurs) : null), [localKurs])
	// Ohne Verbindung steht der Status fest: lokal (Dev ohne Anmeldung). Ist die Sitzung ungültig, liefert
	// fetchWsToken ein leeres Token und der Server weist ab (denied).
	const fixedStatus: ConnectionStatus | null = !user ? 'lokal' : null

	useEffect(() => {
		if (!user) {
			editor.setMe({ userId: 'lokal', name: t('Local', 'Lokal'), role: 'trainer' })
			editor.setReadOnly(false)
			return
		}
		const connection = connectBoard({
			url: boardWsUrl(),
			token: fetchWsToken,
			courseId: raum,
			modul,
		})
		let alive = true
		// Store + Presence der aktuellen Generation; nach einem Reset die frischen (Undo beginnt neu).
		const unbind = bindConnection(editor, connection)
		setKurs(connection.kurs)
		setQuiz(connection.quiz)
		connection.me.then(
			(me) => alive && editor.setMe(me),
			() => {},
		)
		const apply = (next: BoardStatus) => {
			setStatus(next)
			editor.setReadOnly(isReadOnlyStatus(next) || nurLesen)
			if (next === 'synced') setKursSynced(true)
		}
		apply(connection.status.get())
		const unsubscribe = connection.status.subscribe(apply)
		const unsubscribeUnsent = connection.unsent.subscribe(setUnsent)
		// Kommt eine Meldung, solange die vorige noch steht, bleiben die Texte beider zum Kopieren.
		const unsubscribeLoss = connection.subscribeLoss((next) =>
			setLoss((prev) =>
				prev ? { reason: next.reason, texts: [...prev.texts, ...next.texts] } : next,
			),
		)
		const unsubscribeSlides = connection.subscribeSlides(setSlidesStand)
		const stopWarning = warnBeforeUnload(() => editor.flushEdit(), connection.unsent.get)
		return () => {
			alive = false
			unsubscribe()
			unsubscribeUnsent()
			unsubscribeLoss()
			unsubscribeSlides()
			stopWarning()
			setUnsent(false)
			setSlidesStand(null)
			unbind()
			setKurs(null)
			setQuiz(null)
			setKursSynced(false)
			editor.detach()
			editor.setMe(null)
			connection.destroy()
		}
	}, [editor, user, raum, modul, nurLesen])

	const shown = fixedStatus ?? status
	return localKurs
		? {
				status: shown,
				kurs: localKurs,
				kursSynced: true,
				quiz: localQuiz,
				unsent,
				slidesStand,
				loss,
				dismissLoss,
			}
		: { status: shown, kurs, kursSynced, quiz, unsent, slidesStand, loss, dismissLoss }
}

function BoardView({
	manifest,
	user,
	ziel,
}: {
	manifest: BoardContentManifest
	user: AuthUser | null
	/** Das offene Board: Raum der Verbindung, Modul (Manifest, Dokumentnamen), Name des Kurs-Boards */
	ziel: BoardZiel
}) {
	const { modul } = ziel
	const frames = manifest.frames
	const layouts = useMemo(() => layoutFrames(manifest), [manifest])
	const wege = useMemo(() => folgenAusManifest(manifest), [manifest])
	const all = useMemo(() => unionBoxes(layouts.map((l) => l.extent)) as Box, [layouts])
	/** Sprungziel je Frame: Folie samt Kopiertext-Karten, ohne die Video-Karte (layout.ts, navigationBox). */
	const sprungziele = useMemo(
		() => new Map(layouts.map((l) => [l.frame.id, navigationBox(l)])),
		[layouts],
	)
	const [editor] = useState(() => new BoardEditor({ frames, pageId: manifest.page.id }))
	const controller = editor.camera
	const [index, setIndex] = useState(-1)
	/** Frame, der das Bild füllt (wie `index`, aber `null`, sobald keiner es beherrscht): ohne Titel darüber */
	const [stageId, setStageId] = useState<string | null>(null)
	const [doc, setDoc] = useState<ContentDoc | null>(null)
	// Eingehängte Panels (Nutzerverwaltung) und Hilfe: Knöpfe sitzen in Kopf-Panel und oben rechts.
	const [adminOpen, setAdminOpen] = useState(false)
	const [helpOpen, setHelpOpen] = useState(false)
	const [leitfadenOpen, setLeitfadenOpen] = useState(false)
	const { status, kurs, kursSynced, quiz, unsent, slidesStand, loss, dismissLoss } =
		useBoardConnection(editor, user, ziel)
	const editing = useSyncExternalStore(editor.subscribe, () => editor.state.editingId !== null)
	const newSlides = useNewSlides({
		room: ziel.raum,
		shown: ziel.stand,
		current: slidesStand,
		busy: editing || unsent,
	})
	useLastSlide(ziel.raum, stageId)
	// Rolle aus whoami (connection.me), nie aus Annahmen des Clients.
	const me = useSyncExternalStore(editor.subscribe, () => editor.me)
	const presence = useSyncExternalStore(editor.subscribe, () => editor.presence)
	const staff = isStaffIdentity(me)
	const hidden = useHiddenSet(kurs)
	// Folientexte: Überschreibungen für alle sichtbar, bearbeiten nur, wer das Kurs-Dokument schreiben darf
	const textEdit = useMemo(() => (kurs ? new TextEditController(kurs.slideTexts) : null), [kurs])
	useEffect(() => () => textEdit?.destroy(), [textEdit])
	const canEditTexts = staff && kurs !== null && !kurs.readOnly
	const authorName = me?.name ?? ''
	// Beta „Folientext bearbeiten“: Einstellung dieses Browsers, standardmäßig aus
	const [beta, setBeta] = useState(readBeta)
	const changeBeta = useCallback((next: BetaFeatures) => {
		setBeta(next)
		writeBeta(next)
	}, [])
	useEffect(() => {
		textEdit?.configure({
			staff,
			canEdit: canEditTexts,
			author: authorName,
			beta: beta.folientext,
		})
	}, [textEdit, staff, canEditTexts, authorName, beta.folientext])
	useEffect(() => {
		textEdit?.setActive(stageId)
	}, [textEdit, stageId])
	const selectedFrameIds = useSyncExternalStore(
		editor.subscribe,
		() => editor.state.selectedFrameIds,
	)
	const session = useSession(kurs)
	const people = usePeople(presence)
	const follow = useFollowController(editor, kurs, me, PRAESENTIEREN)
	const followState = useFollowState(follow)
	const signedInStaff = staff && user !== null
	// Erklärt der Kurs seinen Leitfaden öffentlich, steht Knopf und Panel jeder Rolle offen (auch Gästen und der lokalen
	// Vorschau ohne Server); die Daten kommen dann aus der Datei des Pakets, nicht von der Staff-Route.
	const leitfadenUrl = manifest.leitfaden?.oeffentlich ? manifest.leitfaden.url : undefined
	const leitfadenFrei = signedInStaff || leitfadenUrl !== undefined
	// Ist Präsentieren aus, gilt ein im Kurs-Dokument noch gesetztes followUserId als nicht vorhanden.
	const broadcast = PRAESENTIEREN ? session.followUserId : null
	// Folgende übernehmen den ganzen Bildausschnitt der Präsentierenden: Beim Präsentieren hält das Einpassen den
	// Leitfaden nicht frei, sonst stünde die Folie bei allen nach links verschoben.
	const presenting = me !== null && broadcast === me.userId
	const reserveLeitfaden = leitfadenFrei && leitfadenOpen && !presenting
	// Präsentieren: wie viele gerade meine Ansicht sehen (Live-Pille)
	const viewers = useViewerCount(presence, controller, presenting)
	// Bühne: Präsentiere ich, wird mein Fenster zur Bühne (buehne/); Folgende und alle anderen sehen nichts davon.
	const buehne = useBuehne(presenting)

	// Eigene Schriften des Moduls (Manifest `schriften`) in die Seite; Module ohne nutzen die Schriften des Themes (theme.css).
	useModulSchriften(manifest.schriften)
	useEffect(() => () => controller.dispose(), [controller])
	useEffect(() => editor.mount(), [editor])
	useEffect(() => installClipboard(editor), [editor])
	// Teilnehmer: Shapes in ausgeblendeten Folien sind nicht bedienbar (Staff arbeitet überall).
	useEffect(() => editor.setBlockedFrameIds(staff ? [] : hidden), [editor, staff, hidden])

	// Der eigene Zeiger geht erst ab 2 Bildschirm-px Bewegung raus; dafür braucht die Presence den Zoom.
	useEffect(() => {
		if (!presence) return
		presence.setZoom(controller.camera.z)
		return controller.subscribe(({ z }) => presence.setZoom(z))
	}, [controller, presence])

	// Aktuelle Folie folgt der Kamera (Folgen, Zoomen): nach einer Bewegung der Frame, der das Bild beherrscht.
	useEffect(() => {
		let timer = 0
		const unsubscribe = controller.subscribe(() => {
			window.clearTimeout(timer)
			timer = window.setTimeout(() => {
				if (controller.viewport.w === 0) return
				const view = getViewportPageBounds(controller.camera, controller.viewport)
				const focused = focusedFrame(frames, view)
				if (focused >= 0) setIndex(focused)
				setStageId(focused >= 0 ? frames[focused].id : null)
			}, FOCUS_IDLE_MS)
		})
		return () => {
			unsubscribe()
			window.clearTimeout(timer)
		}
	}, [controller, frames])

	/** Einpassen mit Rändern für die Panels (oben, unten, Werkzeugleiste, offener Leitfaden), siehe fit.ts. */
	const fitCamera = useCallback(
		(box: Box, viewport: Size) =>
			zoomToBounds(
				box,
				viewport,
				fitInsets(viewport, { coarse: isCoarsePointer(), leitfaden: reserveLeitfaden }),
			),
		[reserveLeitfaden],
	)
	/** Zuletzt eingepasst: Box und Kamera (für das Nachführen, wenn sich die Ränder ändern). */
	const lastFit = useRef<{ box: Box; camera: Camera } | null>(null)
	const fitBox = useCallback(
		(box: Box, animate = true) => {
			const target = fitCamera(box, controller.viewport)
			lastFit.current = { box, camera: target }
			if (animate) return controller.animateTo(target)
			controller.set(target)
			return Promise.resolve()
		},
		[controller, fitCamera],
	)
	// Leitfaden auf/zu, Präsentieren an/aus: Steht die Kamera (oder ihr Fahrtziel) noch auf der zuletzt eingepassten
	// Folie, wird sie mit den neuen Rändern weich neu eingepasst; nach eigenem Verschieben oder Zoomen nicht.
	useEffect(() => {
		const fit = lastFit.current
		if (!fit || controller.viewport.w === 0) return
		const next = fitCamera(fit.box, controller.viewport)
		if (sameCamera(next, fit.camera) || !sameCamera(controller.target, fit.camera)) return
		lastFit.current = { box: fit.box, camera: next }
		void controller.animateTo(next)
	}, [controller, fitCamera])
	const showAll = useCallback(
		(animate = true) => {
			setIndex(-1)
			setStageId(null)
			return fitBox(all, animate)
		},
		[all, fitBox],
	)
	const goTo = useCallback(
		(i: number, animate = true) => {
			const frame = frames[Math.max(0, Math.min(frames.length - 1, i))]
			if (!frame) return Promise.resolve()
			setIndex(frames.indexOf(frame))
			setStageId(frame.id)
			// Hat die Folie Karten (Kopiertexte darunter, Videos darüber), kommen sie mit ins Bild.
			return fitBox(sprungziele.get(frame.id) ?? frame, animate)
		},
		[frames, fitBox, sprungziele],
	)
	const onFirstLayout = useCallback(
		(viewport: Size) => {
			// Die erste Folie statt der Übersicht, auf der bei einer langen Reihe nichts zu erkennen ist.
			// Nach dem Neuladen: zurück zu der Folie, auf der die Person war
			const vorher = lastSlide(ziel.raum)
			const start = frames.find((f) => f.id === vorher) ?? frames.at(0)
			if (start) {
				setIndex(frames.indexOf(start))
				setStageId(start.id)
			}
			const box = start ? (sprungziele.get(start.id) ?? start) : all
			const camera = fitCamera(box, viewport)
			lastFit.current = { box, camera }
			controller.set(camera)
			if (import.meta.env.DEV && window.__board) window.__board.ready = true
		},
		[all, controller, fitCamera, frames, sprungziele, ziel.raum],
	)
	const closeDoc = useCallback(() => setDoc(null), [])

	// Teilnehmer überspringen ausgeblendete Frames; Staff erreicht alle.
	const blocked = useCallback(
		(i: number) => !staff && hidden.has(frames[i].id),
		[staff, hidden, frames],
	)
	const prevIndex = stepFrame(frames.length, index, -1, blocked)
	const nextIndex = stepFrame(frames.length, index, 1, blocked)
	/** Eigene Navigation ist eine Kamera-Aktion: beendet das Folgen. */
	const navigateTo = useCallback(
		(target: number | null) => {
			if (target === null) return
			follow?.onUserCameraAction()
			void goTo(target)
		},
		[follow, goTo],
	)
	// Doppelklick auf eine Folie (Auswahl-Werkzeug) navigiert zu ihr wie die Folienliste; der Leitfaden folgt `index`.
	useEffect(
		() =>
			editor.subscribeFrameDoubleClick((frameId) => {
				const i = frames.findIndex((f) => f.id === frameId)
				if (i >= 0 && !blocked(i)) navigateTo(i)
			}),
		[editor, frames, blocked, navigateTo],
	)
	const onNavigationKey = useCallback(
		(key: KeyInput) => {
			const dir = arrowNavigation(key, editor.state)
			if (dir === null) return false
			navigateTo(dir === 1 ? nextIndex : prevIndex)
			return true
		},
		[editor, navigateTo, nextIndex, prevIndex],
	)
	const onUserCamera = useCallback(() => follow?.onUserCameraAction(), [follow])
	const showAllByUser = useCallback(() => {
		follow?.onUserCameraAction()
		void showAll()
	}, [follow, showAll])
	const stopFollow = useCallback(() => follow?.stop(), [follow])
	const followUser = useCallback((userId: string) => follow?.follow(userId), [follow])
	const openHelp = useCallback(() => setHelpOpen(true), [])
	const [settingsOpen, setSettingsOpen] = useState(false)
	const openSettings = useCallback(() => setSettingsOpen(true), [])
	const closeSettings = useCallback(() => setSettingsOpen(false), [])
	const closeHelp = useCallback(() => setHelpOpen(false), [])
	const openAdmin = useCallback(() => setAdminOpen(true), [])
	// Start ohne Angabe in der Adresse (Staff): Das Panel „Kurs-Boards“ ist gleich offen, die Vorlage liegt dahinter
	const [kursBoardsOpen, setKursBoardsOpen] = useState(ziel.start === true)
	const openKursBoards = useCallback(() => setKursBoardsOpen(true), [])
	const closeKursBoards = useCallback(() => setKursBoardsOpen(false), [])
	const raumId = ziel.raum
	// Token aus der Liste des Servers (nicht aus dem Dokument), der Chunk lädt erst hier
	const kopiereGruppenlink = useCallback(
		() => import('./kurs-boards/api').then((api) => api.kopiereGruppenlink(raumId)),
		[raumId],
	)
	// „Als PDF speichern“: die Reihe der aktuellen Folie, in der Übersicht die erste. Nur Staff, weil die Druckansicht auch
	// ausgeblendete Folien zeigt.
	const druckGruppe = (frames[index] ?? frames[0])?.gruppe
	const drucken =
		signedInStaff && druckGruppe
			? {
					name: gruppenName(druckGruppe, manifest.gruppenNamen),
					url: printAddress(raumId, druckGruppe, modul, ziel.stand),
				}
			: undefined
	const toggleLeitfaden = useCallback(() => setLeitfadenOpen((v) => !v), [])
	const closeLeitfaden = useCallback(() => setLeitfadenOpen(false), [])
	// Schleier der Bühne um die Folie, die das Bild füllt (keine: Übersicht, Zwischenraum)
	const stageFrame = useMemo(() => frames.find((f) => f.id === stageId) ?? null, [frames, stageId])

	useEffect(() => {
		if (!import.meta.env.DEV) return
		window.__board = {
			ready: controller.viewport.w > 0,
			controller,
			editor,
			frameIds: frames.map((f) => f.id),
			index,
			kurs,
			quiz,
			follow,
			goTo,
			showAll,
			fitBox,
		}
		return () => {
			delete window.__board
		}
	}, [controller, editor, frames, index, kurs, quiz, follow, goTo, showAll, fitBox])

	const current = index >= 0 ? frames[index] : undefined
	const currentId = current?.id
	useEffect(() => {
		if (currentId) editor.frameBecameCurrent(currentId)
	}, [editor, currentId])
	// Quiz: Kontext für die Karten (liegen tief in FrameView) und Hinweis „Quiz läuft“ auf anderen Folien.
	const dev = user === null
	const schreibbar = kurs ? !kurs.readOnly : false
	const haengt = useAnhaltend(unsent, HAENGT_MS)
	const quizKontext = useMemo(
		() => baueQuizKontext({ kurs, kanal: quiz, me, status, haengt, dev, ziel }),
		// `kurs.readOnly` ändert sich ohne eigenes Ereignis; Status und Identität kommen danach ohnehin
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[kurs, quiz, me, status, haengt, dev, ziel, schreibbar],
	)
	const quizSteuerungen = useQuizSteuerungen(kurs)
	const quizHinweis = useMemo(
		() => laufendeFrage(quizSteuerungen, frames, current?.id ?? null, hidden, staff),
		[quizSteuerungen, frames, current, hidden, staff],
	)
	// Auf dem Handy ist die Folie zu klein für das Quiz: Es liegt dort als eigenes Blatt über dem Board.
	const phone = usePhone()
	// Genau eine TimerControl (sie trägt den Alarm): oben rechts, auf der Bühne in der Bühnenleiste.
	const timer = <TimerControl kurs={kurs} staff={staff} synced={kursSynced} local={dev} />

	return (
		<BoardEditorProvider editor={editor}>
			{/* Hülle ohne eigene Box (display: contents): trägt den Bühnen-Zustand für buehne.css */}
			<div className="board-view" {...buehnenHuelle(buehne, status)}>
				<TextEditContext.Provider value={textEdit}>
					<QuizKontext.Provider value={quizKontext}>
						<BoardCanvas
							layouts={layouts}
							editor={editor}
							onOpenDoc={setDoc}
							onFirstLayout={onFirstLayout}
							onUserCamera={onUserCamera}
							onNavigationKey={onNavigationKey}
							worldOverlay={
								<>
									<HiddenCovers layouts={layouts} hidden={hidden} staff={staff} />
									<UploadPlatzhalter />
								</>
							}
							stageFrameId={stageId}
							wege={wege}
						/>
					</QuizKontext.Provider>
				</TextEditContext.Provider>
				{/* Bühne: Schleier außerhalb der aktuellen Folie (über dem Board, unter der Oberfläche) */}
				<BuehnenAbdeckung controller={controller} frame={buehne.an ? stageFrame : null} />
				{/* Oben links: Menü, Board-Name, Kurs, Verbindungsstatus */}
				<BoardHeader
					boardName={ziel.name ?? manifest.page.name}
					raum={user ? ziel.raum : null}
					status={status}
					staff={staff}
					onShowAll={showAllByUser}
					drucken={drucken}
					onHelp={openHelp}
					onSettings={openSettings}
					onOpenAdmin={signedInStaff ? openAdmin : undefined}
					boards={signedInStaff ? user?.boards : undefined}
					modul={modul}
					art={ziel.art}
					nurLesen={ziel.nurLesen}
					onSelectVorlage={signedInStaff ? wechsleVorlage : undefined}
					onOpenKursBoards={signedInStaff ? openKursBoards : undefined}
					onCopyGruppenlink={
						signedInStaff && ziel.art === 'kurs-board' ? kopiereGruppenlink : undefined
					}
				/>
				{/* Oben mittig unter den Panels: ohne Verbindung ein Banner, bei verworfener Arbeit eine Meldung mit Grund */}
				<ConnectionNotices
					status={status}
					unsent={unsent}
					loss={loss}
					onDismissLoss={dismissLoss}
					newSlides={newSlides}
				/>
				{/* Links: Werkzeuge, darunter Undo/Redo (gemeinsam senkrecht zentriert) */}
				<div className="board-left">
					<ToolBar />
					<UndoRedo />
				</div>
				<BoardTools raum={user ? ziel.raum : undefined} />
				<FollowStatus
					state={followState}
					broadcast={broadcast}
					people={people}
					onStop={stopFollow}
					onRejoin={followUser}
				/>
				{phone ? null : <QuizHinweis hinweis={quizHinweis} onGo={navigateTo} />}
				{/* Rechts unter dem Panel oben rechts, Staff (und jede Rolle bei öffentlichem Leitfaden): Leitfaden der aktuellen Folie (vor dem Panel oben rechts, damit dessen
			    Listen darüber liegen) */}
				<LeitfadenSlot
					staff={signedInStaff}
					url={leitfadenUrl}
					offen={leitfadenOpen}
					verborgen={buehne.an}
					frameId={current?.id ?? null}
					modul={manifest.modul}
					onClose={closeLeitfaden}
				/>
				{/* Oben rechts: Timer, Anwesende, Staff: Ausblenden, Präsentieren, Leitfaden */}
				<TopRightPanel
					me={me}
					people={people}
					staff={staff}
					following={followState.target}
					onFollow={followUser}
					onStopFollow={stopFollow}
					kurs={kurs}
					broadcast={broadcast}
					viewers={viewers}
					frameId={current?.id ?? null}
					hidden={hidden}
					selectedFrameIds={selectedFrameIds}
					leitfadenOpen={leitfadenOpen}
					onToggleLeitfaden={leitfadenFrei ? toggleLeitfaden : undefined}
					leitfadenOeffentlich={leitfadenUrl !== undefined}
					textEdit={textEdit}
					timer={timer}
					buehne={buehne.an}
					praesentieren={PRAESENTIEREN}
				/>
				{/* Unten: Folien-Navigation mittig, Zoom rechts; in schmalen Fenstern nebeneinander in einer Leiste (chrome.css).
			    Auf der Bühne wird die Navigation zur Bühnenleiste (Laser, Werkzeuge, Timer, Leitfaden, Live). */}
				<div className="board-bottom">
					<FrameNav
						frames={frames}
						index={index}
						prevIndex={prevIndex}
						nextIndex={nextIndex}
						blocked={blocked}
						pageName={manifest.page.name}
						gruppenNamen={manifest.gruppenNamen}
						onGo={navigateTo}
						buehne={
							buehne.an && (
								<BuehnenLeiste
									kurs={kurs}
									me={me}
									people={people}
									broadcast={broadcast}
									viewers={viewers}
									timer={timer}
									werkzeuge={buehne.werkzeuge}
									onWerkzeuge={buehne.umschaltenWerkzeuge}
									onLeitfadenFenster={signedInStaff ? closeLeitfaden : undefined}
								/>
							)
						}
					/>
					<ZoomBar
						controller={controller}
						onFit={showAllByUser}
						onUserCamera={onUserCamera}
						onHelp={openHelp}
					/>
				</div>
				{phone && (
					<QuizKontext.Provider value={quizKontext}>
						<PhoneQuiz
							states={quizSteuerungen}
							frames={frames}
							currentFrameId={current?.id ?? null}
							hidden={hidden}
							staff={staff}
						/>
					</QuizKontext.Provider>
				)}
				{/* Bestehende Panels wie im Altboard, Knöpfe oben; Admin nur für Staff (Rolle aus whoami). */}
				{signedInStaff && (
					<AdminPanel
						open={adminOpen}
						onOpenChange={setAdminOpen}
						board={
							user
								? {
										courseId: ziel.raum,
										modul,
										name: ziel.name ?? manifest.page.name,
										art: ziel.art,
									}
								: undefined
						}
					/>
				)}
				{signedInStaff && kursBoardsOpen && (
					<Suspense fallback={null}>
						<KursBoardsPanel
							boards={user?.boards ?? []}
							modul={modul}
							trainerName={user?.name ?? ''}
							onClose={closeKursBoards}
						/>
					</Suspense>
				)}
				{helpOpen && (
					<ShortcutHelp
						tools={editor
							.getTools()
							// Werkzeuge ohne Kürzel (Emoji) gehören nicht in die Kürzel-Hilfe
							.filter((t) => t.shortcut && (!t.staffOnly || staff))
							.map((t) => ({ label: t.label, shortcut: t.shortcut }))}
						onClose={closeHelp}
					/>
				)}
				{settingsOpen && (
					<SettingsDialog
						textEdit={textEdit}
						frameId={current?.id ?? null}
						beta={beta}
						onBeta={changeBeta}
						onClose={closeSettings}
						accessKeys={me?.role === 'trainer'}
					/>
				)}
				{doc && <DocPanel key={doc.url} doc={doc} onClose={closeDoc} />}
				<CopyNotice />
			</div>
		</BoardEditorProvider>
	)
}
