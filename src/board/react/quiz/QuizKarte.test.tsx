// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type {
	QuizStaffNachricht,
	QuizSteuerung,
	QuizSumme,
} from '../../../../server/board/quiz-protokoll'
import type { ContentQuiz, QuizDatei } from '../../content/types'
import { KursState } from '../../sync'
import { erzeugeQuizKanal } from '../../sync/quiz-kanal'
import { leereQuizDateien } from './datei'
import { erzeugeLokalenKanal } from './lokal'
import { QuizKontext, STANDARD_QUIZ_KONTEXT, type QuizKontextWert } from './kontext'
import QuizKarte from './QuizKarte'

const HASH = '0a1b2c3d4e5f'
const LAUF = 'Xy3kP0aQ9bR_'
const FRAME = 'frame:lokal-quiz-n8n'
const KEY = `${FRAME}#1`

const DATEI: QuizDatei = {
	titel: 'n8n-Grundlagen',
	fragen: [1, 2, 3, 4, 5, 6].map((n) => ({
		frage: `Frage ${n}?`,
		antworten: [`A${n}`, `B${n}`, `C${n}`, `D${n}`] as [string, string, string, string],
		richtig: (n % 4) as 0 | 1 | 2 | 3,
		begruendung: `Darum ${n}.`,
	})),
}
const QUIZ: ContentQuiz = {
	nr: 1,
	titel: DATEI.titel,
	url: '/board-content/primary/quiz/lokal-quiz-n8n-1.json',
	hash: HASH,
	anzahl: 6,
	box: { x: 100, y: 200, w: 1000, h: 700 },
}

const steuerung = (phase: QuizSteuerung['phase'], frage = 1): QuizSteuerung => ({
	lauf: LAUF,
	hash: HASH,
	anzahl: 6,
	phase,
	frage,
})

interface Aufbau {
	kurs: KursState
	senden: ReturnType<typeof vi.fn<(text: string) => boolean>>
	kanal: ReturnType<typeof erzeugeQuizKanal>
	ansicht: ReturnType<typeof render>
}

function aufbau(
	opts: {
		staff?: boolean
		schreibbar?: boolean
		steuerung?: QuizSteuerung | null
		stand?: QuizSumme
		meine?: (number | null)[]
		staffDaten?: QuizStaffNachricht['personen']
		quiz?: ContentQuiz
	} = {},
): Aufbau {
	const kurs = new KursState(new Y.Doc(), { readOnly: opts.schreibbar === false })
	if (opts.steuerung) kurs.doc.getMap('quiz').set(KEY, opts.steuerung)
	if (opts.stand) kurs.doc.getMap('quizStand').set(KEY, opts.stand)
	const senden = vi.fn<(text: string) => boolean>(() => true)
	const kanal = erzeugeQuizKanal({ senden, verbunden: () => true })
	if (opts.meine) {
		kanal.empfange(
			JSON.stringify({ type: 'quiz-meine', quiz: KEY, lauf: LAUF, antworten: opts.meine }),
		)
	}
	if (opts.staffDaten) {
		kanal.empfange(
			JSON.stringify({
				type: 'quiz-staff',
				quiz: KEY,
				lauf: LAUF,
				hash: HASH,
				anzahl: 6,
				personen: opts.staffDaten,
			}),
		)
	}
	const staff = opts.staff ?? false
	const wert: QuizKontextWert = {
		...STANDARD_QUIZ_KONTEXT,
		kurs,
		kanal,
		rolle: staff ? 'trainer' : 'teilnehmer',
		staff,
		schreibbar: opts.schreibbar ?? staff,
		status: 'synced',
	}
	const ansicht = render(
		<QuizKontext.Provider value={wert}>
			<QuizKarte frame={{ id: FRAME }} quiz={opts.quiz ?? QUIZ} />
		</QuizKontext.Provider>,
	)
	return { kurs, senden, kanal, ansicht }
}

beforeEach(() => {
	leereQuizDateien()
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(JSON.stringify(DATEI), { status: 200 })),
	)
})
afterEach(() => {
	cleanup()
	vi.unstubAllGlobals()
})

const wurzel = (c: HTMLElement) => c.querySelector('[data-board-quiz]') as HTMLElement
const knopf = (c: HTMLElement, aktion: string) =>
	c.querySelector(`button[data-quiz-aktion="${aktion}"]`) as HTMLButtonElement | null
const bereit = (c: HTMLElement) => waitFor(() => expect(wurzel(c).dataset.phase).not.toBe('laedt'))

describe('QuizKarte: festes Bezugsmaß und Farbe der Folie', () => {
	it('baut immer 1080 × 746 und passt gleichmäßig in die Box ein (1920er-Folie: Faktor 1,2)', async () => {
		const quiz: ContentQuiz = { ...QUIZ, box: { x: 10, y: 20, w: 1296, h: 895 } }
		const { ansicht } = aufbau({ quiz })
		await bereit(ansicht.container)
		const innen = ansicht.container.querySelector('.board-quiz-innen') as HTMLElement
		expect(innen.style.width).toBe('1080px')
		expect(innen.style.height).toBe('746px')
		expect(parseFloat(innen.style.transform.replace('scale(', ''))).toBeCloseTo(1.2, 2)
		expect(wurzel(ansicht.container).style.left).toBe('10px')
	})

	it('eine breitere Box wird über die Höhe eingepasst, oben links', async () => {
		const quiz: ContentQuiz = { ...QUIZ, box: { x: 0, y: 0, w: 3000, h: 746 } }
		const { ansicht } = aufbau({ quiz })
		await bereit(ansicht.container)
		const innen = ansicht.container.querySelector('.board-quiz-innen') as HTMLElement
		expect(innen.style.transform).toBe('scale(1)')
		expect(wurzel(ansicht.container).style.width).toBe('3000px')
	})

	it('leitet die Farben aus akzent und akzentDunkel ab', async () => {
		const quiz: ContentQuiz = { ...QUIZ, akzent: '#659df2', akzentDunkel: '#2457a8' }
		const { ansicht } = aufbau({ quiz })
		await bereit(ansicht.container)
		const el = wurzel(ansicht.container)
		expect(el.style.getPropertyValue('--quiz-akzent')).toBe('#659df2')
		expect(el.style.getPropertyValue('--quiz-akzent-text')).toBe('#2457a8')
		expect(el.style.getPropertyValue('--quiz-start')).toBe('#2457a8')
	})

	it('ohne Angabe gilt das neutrale Dunkelgrau', async () => {
		const { ansicht } = aufbau()
		await bereit(ansicht.container)
		expect(wurzel(ansicht.container).style.getPropertyValue('--quiz-akzent')).toBe('#4a4742')
	})
})

describe('QuizKarte: Teilnehmende', () => {
	it('sitzt an der Box, trägt Schlüssel, Rolle und Phase', async () => {
		const { ansicht } = aufbau()
		await bereit(ansicht.container)
		const el = wurzel(ansicht.container)
		expect(el.dataset.boardQuiz).toBe(KEY)
		expect(el.dataset.rolle).toBe('teilnehmer')
		expect(el.dataset.phase).toBe('bereit')
		expect(el.style.left).toBe('100px')
		expect(el.style.width).toBe('1000px')
		expect(el.textContent).toContain('n8n-Grundlagen')
		expect(el.textContent).toContain('Quiz mit 6 Fragen')
		expect(el.querySelector('button')).toBeNull()
	})

	it('Tippen auf C sendet Lauf, Hash, Frage und Antwort 2 an den Kanal', async () => {
		const { ansicht, senden } = aufbau({ steuerung: steuerung('frage', 1) })
		await bereit(ansicht.container)
		const c = ansicht.container.querySelector('button[data-quiz-antwort="2"]') as HTMLButtonElement
		fireEvent.click(c)
		expect(senden).toHaveBeenCalledTimes(1)
		const gesendet = JSON.parse(senden.mock.calls[0]![0] as string)
		expect(gesendet).toMatchObject({
			type: 'quiz-antwort',
			quiz: KEY,
			lauf: LAUF,
			hash: HASH,
			frage: 1,
			antwort: 2,
		})
		await waitFor(() =>
			expect(
				wurzel(ansicht.container)
					.querySelector('[data-quiz-status]')
					?.getAttribute('data-quiz-status'),
			).toBe('sendet'),
		)
		expect(c.getAttribute('aria-checked')).toBe('true')
		expect(c.dataset.gewaehlt).toBeDefined()
	})

	it('nach quiz-ok: „Antwort gesendet“', async () => {
		const { ansicht, kanal } = aufbau({ steuerung: steuerung('frage', 1) })
		await bereit(ansicht.container)
		fireEvent.click(ansicht.container.querySelector('button[data-quiz-antwort="0"]')!)
		act(() =>
			kanal.empfange(
				JSON.stringify({ type: 'quiz-ok', quiz: KEY, lauf: LAUF, frage: 1, antwort: 0, id: 1 }),
			),
		)
		await waitFor(() =>
			expect(
				ansicht.container.querySelector('[data-quiz-status="gesendet"]')?.textContent,
			).toContain('Antwort gesendet'),
		)
	})

	it('sieht keine Namen, auch wenn der Kanal Staff-Daten hätte', async () => {
		const { ansicht } = aufbau({
			steuerung: steuerung('aufgeloest', 1),
			stand: { lauf: LAUF, hash: HASH, frage: 1, antworten: 2, verteilung: [0, 1, 1, 0] },
			staffDaten: [
				{
					userId: 'a',
					anzeige: 'Anna Geheim',
					verbunden: true,
					antworten: [null, 1, null, null, null, null],
				},
			],
		})
		await bereit(ansicht.container)
		expect(wurzel(ansicht.container).textContent).not.toContain('Anna Geheim')
		expect(knopf(ansicht.container, 'namen')).toBeNull()
	})

	it('aufgelöst: Balken mit data-anzahl aus quizStand, data-richtig an der richtigen Antwort', async () => {
		const { ansicht } = aufbau({
			steuerung: steuerung('aufgeloest', 1),
			stand: { lauf: LAUF, hash: HASH, frage: 1, antworten: 10, verteilung: [1, 2, 6, 1] },
			meine: [null, 3, null, null, null, null],
		})
		await bereit(ansicht.container)
		const c = ansicht.container
		expect(wurzel(c).dataset.phase).toBe('aufgeloest')
		const anzahl = [0, 1, 2, 3].map((i) =>
			c.querySelector(`[data-quiz-balken="${i}"]`)?.getAttribute('data-anzahl'),
		)
		expect(anzahl).toEqual(['1', '2', '6', '1'])
		// Frage 2 (Index 1): richtig = 2 % 4 = 2
		expect(c.querySelector('[data-quiz-antwort="2"]')?.hasAttribute('data-richtig')).toBe(true)
		expect(c.querySelector('[data-quiz-antwort="3"]')?.hasAttribute('data-eigene')).toBe(true)
		expect(c.textContent).toContain('Darum 2.')
		expect(c.textContent).toContain('Nicht richtig. Richtig ist C.')
	})

	it('beendet: eigenes Ergebnis mit data-richtig und data-gesamt', async () => {
		// richtig je Frage n: n % 4 → 1, 2, 3, 0, 1, 2
		const { ansicht } = aufbau({
			steuerung: steuerung('beendet', 5),
			meine: [1, 2, 3, 0, 1, 0],
		})
		await bereit(ansicht.container)
		const erg = ansicht.container.querySelector('[data-quiz-ergebnis]') as HTMLElement
		expect(erg.dataset.richtig).toBe('5')
		expect(erg.dataset.gesamt).toBe('6')
		expect(erg.textContent).toContain('5 von 6 richtig')
	})

	it('geänderte Fragen: Hinweis, keine Antworten', async () => {
		const alt = { ...steuerung('frage', 0), hash: 'ffffffffffff' }
		const { ansicht } = aufbau({ steuerung: alt })
		await bereit(ansicht.container)
		expect(wurzel(ansicht.container).dataset.phase).toBe('geaendert')
		expect(wurzel(ansicht.container).textContent).toContain(
			'Die Fragen haben sich geändert. Lade die Seite neu.',
		)
		expect(ansicht.container.querySelector('[data-quiz-antwort]')).toBeNull()
	})
})

describe('QuizKarte: Fragedatei', () => {
	it('lädt: data-phase laedt, ohne Inhalt', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise(() => {})),
		)
		const { ansicht } = aufbau()
		expect(wurzel(ansicht.container).dataset.phase).toBe('laedt')
		expect(wurzel(ansicht.container).querySelector('.quiz-karte')).toBeNull()
	})

	it('nicht ladbar: Meldung und „Noch einmal“ lädt neu', async () => {
		const fetchMock = vi
			.fn()
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValue(new Response(JSON.stringify(DATEI), { status: 200 }))
		vi.stubGlobal('fetch', fetchMock)
		const { ansicht } = aufbau()
		await waitFor(() => expect(wurzel(ansicht.container).dataset.phase).toBe('fehler'))
		expect(wurzel(ansicht.container).textContent).toContain(
			'Die Fragen lassen sich gerade nicht laden.',
		)
		fireEvent.click(knopf(ansicht.container, 'nochmal')!)
		await waitFor(() => expect(wurzel(ansicht.container).dataset.phase).toBe('bereit'))
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('ungültige Datei zählt als nicht ladbar', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(JSON.stringify({ titel: 'x', fragen: [] }), { status: 200 })),
		)
		const { ansicht } = aufbau()
		await waitFor(() => expect(wurzel(ansicht.container).dataset.phase).toBe('fehler'))
	})
})

describe('QuizKarte: Staff', () => {
	it('„Quiz starten“ schreibt die Steuerung mit Hash und Anzahl des Manifests', async () => {
		const { ansicht, kurs } = aufbau({ staff: true })
		await bereit(ansicht.container)
		expect(wurzel(ansicht.container).dataset.rolle).toBe('staff')
		fireEvent.click(knopf(ansicht.container, 'starten')!)
		expect(kurs.getQuiz(KEY)).toMatchObject({ hash: HASH, anzahl: 6, phase: 'frage', frage: 0 })
		await waitFor(() => expect(wurzel(ansicht.container).dataset.phase).toBe('frage'))
	})

	it('Antworten für Staff nicht klickbar, keine Markierung der richtigen', async () => {
		const { ansicht, senden } = aufbau({ staff: true, steuerung: steuerung('frage', 1) })
		await bereit(ansicht.container)
		const a = ansicht.container.querySelector('button[data-quiz-antwort="2"]') as HTMLButtonElement
		expect(a.disabled).toBe(true)
		fireEvent.click(a)
		expect(senden).not.toHaveBeenCalled()
		expect(ansicht.container.querySelector('[data-richtig]')).toBeNull()
	})

	it('Zähler, Auflösen und Weiter', async () => {
		const { ansicht, kurs } = aufbau({
			staff: true,
			steuerung: steuerung('frage', 0),
			stand: { lauf: LAUF, hash: HASH, frage: 0, antworten: 1, verteilung: null },
			staffDaten: [
				{
					userId: 'a',
					anzeige: 'Anna Teil',
					verbunden: true,
					antworten: [2, null, null, null, null, null],
				},
				{
					userId: 'b',
					anzeige: 'Carl Teil',
					verbunden: true,
					antworten: [null, null, null, null, null, null],
				},
			],
		})
		await bereit(ansicht.container)
		const z = ansicht.container.querySelector('[data-quiz-zaehler]') as HTMLElement
		expect(z.dataset.antworten).toBe('1')
		expect(z.dataset.gesamt).toBe('2')
		fireEvent.click(knopf(ansicht.container, 'aufloesen')!)
		expect(kurs.getQuiz(KEY)?.phase).toBe('aufgeloest')
		await waitFor(() => expect(knopf(ansicht.container, 'weiter')).not.toBeNull())
	})

	it('Namen erst nach „Namen zeigen“', async () => {
		localStorage.removeItem('kurs-board-quiz-namen')
		const { ansicht } = aufbau({
			staff: true,
			steuerung: steuerung('frage', 0),
			staffDaten: [
				{
					userId: 'b',
					anzeige: 'Carl Teil',
					verbunden: true,
					antworten: [null, null, null, null, null, null],
				},
			],
		})
		await bereit(ansicht.container)
		expect(ansicht.container.querySelector('[data-quiz-fehlt]')).toBeNull()
		expect(wurzel(ansicht.container).textContent).not.toContain('Carl Teil')
		fireEvent.click(knopf(ansicht.container, 'namen')!)
		await waitFor(() =>
			expect(ansicht.container.querySelectorAll('[data-quiz-fehlt] li')).toHaveLength(1),
		)
		expect(wurzel(ansicht.container).textContent).toContain('Carl Teil')
		localStorage.removeItem('kurs-board-quiz-namen')
	})

	it('„Zurücksetzen“ schreibt erst nach „Bestätigen“, „Abbrechen“ lässt alles', async () => {
		const { ansicht, kurs } = aufbau({ staff: true, steuerung: steuerung('frage', 2) })
		await bereit(ansicht.container)
		fireEvent.click(knopf(ansicht.container, 'zuruecksetzen')!)
		expect(kurs.getQuiz(KEY)?.lauf).toBe(LAUF)
		await waitFor(() => expect(knopf(ansicht.container, 'bestaetigen')).not.toBeNull())
		expect(wurzel(ansicht.container).textContent).toContain(
			'Alle Antworten dieses Durchlaufs löschen und neu beginnen?',
		)
		fireEvent.click(knopf(ansicht.container, 'abbrechen')!)
		expect(kurs.getQuiz(KEY)?.lauf).toBe(LAUF)
		await waitFor(() => expect(knopf(ansicht.container, 'bestaetigen')).toBeNull())
		fireEvent.click(knopf(ansicht.container, 'zuruecksetzen')!)
		await waitFor(() => expect(knopf(ansicht.container, 'bestaetigen')).not.toBeNull())
		fireEvent.click(knopf(ansicht.container, 'bestaetigen')!)
		const neu = kurs.getQuiz(KEY)!
		expect(neu.lauf).not.toBe(LAUF)
		expect(neu).toMatchObject({ phase: 'bereit', frage: 0, hash: HASH, anzahl: 6 })
	})

	it('nach einem Klick sind die Knöpfe 300 ms gesperrt (zwei Trainer, Doppelklick)', async () => {
		const { ansicht, kurs } = aufbau({ staff: true, steuerung: steuerung('frage', 0) })
		await bereit(ansicht.container)
		fireEvent.click(knopf(ansicht.container, 'aufloesen')!)
		expect(kurs.getQuiz(KEY)?.phase).toBe('aufgeloest')
		// ein anderer Trainer setzt zurück auf die Frage: der Knopf steht wieder da, ist aber noch gesperrt
		act(() => kurs.setQuiz(KEY, steuerung('frage', 0)))
		await waitFor(() => expect(knopf(ansicht.container, 'aufloesen')).not.toBeNull())
		expect(knopf(ansicht.container, 'aufloesen')!.disabled).toBe(true)
		await waitFor(() => expect(knopf(ansicht.container, 'aufloesen')!.disabled).toBe(false), {
			timeout: 1000,
		})
	})

	it('Staff nur lesend: keine Knöpfe außer „Namen“, Hinweis in der Fußzeile', async () => {
		const { ansicht } = aufbau({ staff: true, schreibbar: false, steuerung: steuerung('frage', 0) })
		await bereit(ansicht.container)
		expect(knopf(ansicht.container, 'aufloesen')).toBeNull()
		expect(knopf(ansicht.container, 'zuruecksetzen')).toBeNull()
		expect(wurzel(ansicht.container).textContent).toContain('Du kannst das Quiz hier nur ansehen.')
	})
})

describe('QuizKarte: Nachbesserung aus dem Review', () => {
	const NEU = 'Zz9zZ9zZ9zZ9'
	const person = (i: number, antworten: (number | null)[]) => ({
		userId: `u${i}`,
		anzeige: `Person ${String(i).padStart(2, '0')}`,
		verbunden: true,
		antworten: antworten as QuizStaffNachricht['personen'][number]['antworten'],
	})

	// Punkt 4
	it('Datei mit weniger Fragen als die Steuerung: „Fragen geändert“, kein „Quiz beenden“ auf geklemmter Frage', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(JSON.stringify({ ...DATEI, fragen: DATEI.fragen.slice(0, 3) }), {
						status: 200,
					}),
			),
		)
		const { ansicht } = aufbau({ staff: true, steuerung: steuerung('aufgeloest', 4) })
		await bereit(ansicht.container)
		expect(wurzel(ansicht.container).dataset.phase).toBe('geaendert')
		expect(knopf(ansicht.container, 'beenden')).toBeNull()
		expect(knopf(ansicht.container, 'zuruecksetzen')).not.toBeNull()
	})

	// Punkt 5
	it('offene Rückfrage „Zurücksetzen“ schließt, wenn ein anderer Staff zurücksetzt', async () => {
		const { ansicht, kurs } = aufbau({ staff: true, steuerung: steuerung('frage', 2) })
		await bereit(ansicht.container)
		fireEvent.click(knopf(ansicht.container, 'zuruecksetzen')!)
		await waitFor(() => expect(knopf(ansicht.container, 'bestaetigen')).not.toBeNull())
		act(() => kurs.setQuiz(KEY, { ...steuerung('bereit', 0), lauf: NEU }))
		await waitFor(() => expect(knopf(ansicht.container, 'starten')).not.toBeNull())
		expect(knopf(ansicht.container, 'bestaetigen')).toBeNull()
		await new Promise((r) => setTimeout(r, 350))
		fireEvent.click(knopf(ansicht.container, 'starten')!)
		await waitFor(() => expect(wurzel(ansicht.container).dataset.phase).toBe('frage'))
		expect(knopf(ansicht.container, 'bestaetigen')).toBeNull()
		expect(knopf(ansicht.container, 'zuruecksetzen')).not.toBeNull()
	})

	// Punkt 7
	it('beendet ohne quiz-meine: „Deine Antworten werden geladen …“ statt 0 von 6', async () => {
		const { ansicht, kanal } = aufbau({ steuerung: steuerung('beendet', 5) })
		await bereit(ansicht.container)
		expect(ansicht.container.querySelector('[data-quiz-ergebnis]')).toBeNull()
		expect(wurzel(ansicht.container).textContent).toContain('Deine Antworten werden geladen …')
		expect(wurzel(ansicht.container).textContent).not.toContain('0 von 6')
		act(() =>
			kanal.empfange(
				JSON.stringify({
					type: 'quiz-meine',
					quiz: KEY,
					lauf: LAUF,
					antworten: [1, 2, 3, 0, 1, 2],
				}),
			),
		)
		await waitFor(() =>
			expect(ansicht.container.querySelector('[data-quiz-ergebnis]')).not.toBeNull(),
		)
		expect(wurzel(ansicht.container).textContent).toContain('6 von 6 richtig')
	})

	// Punkt 8
	it('ausgeblendete Folie: Teilnehmende bekommen keine Karte, Staff behält sie', async () => {
		const tn = aufbau({ steuerung: steuerung('frage', 0) })
		await bereit(tn.ansicht.container)
		expect(wurzel(tn.ansicht.container)).not.toBeNull()
		act(() => tn.kurs.setHidden(FRAME, true))
		await waitFor(() => expect(wurzel(tn.ansicht.container)).toBeNull())
		expect(tn.ansicht.container.querySelector('button')).toBeNull()
		act(() => tn.kurs.setHidden(FRAME, false))
		await waitFor(() => expect(wurzel(tn.ansicht.container)).not.toBeNull())
		cleanup()
		const st = aufbau({ staff: true, steuerung: steuerung('frage', 0) })
		await bereit(st.ansicht.container)
		act(() => st.kurs.setHidden(FRAME, true))
		await new Promise((r) => setTimeout(r, 20))
		expect(wurzel(st.ansicht.container)).not.toBeNull()
	})

	// Punkt 9
	it('Pfeiltasten in der Antwortgruppe bewegen den Fokus und erreichen die Board-Navigation nicht', async () => {
		const { ansicht } = aufbau({ steuerung: steuerung('frage', 0) })
		await bereit(ansicht.container)
		const radios = [...ansicht.container.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
		expect(radios).toHaveLength(4)
		const aussen = vi.fn()
		window.addEventListener('keydown', aussen)
		try {
			radios[0]!.focus()
			fireEvent.keyDown(radios[0]!, { key: 'ArrowRight' })
			expect(document.activeElement).toBe(radios[1])
			fireEvent.keyDown(radios[1]!, { key: 'ArrowDown' })
			expect(document.activeElement).toBe(radios[2])
			fireEvent.keyDown(radios[2]!, { key: 'ArrowLeft' })
			expect(document.activeElement).toBe(radios[1])
			fireEvent.keyDown(radios[1]!, { key: 'ArrowUp' })
			expect(document.activeElement).toBe(radios[0])
			// nur Fokus, keine Wahl
			expect(radios.every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true)
			expect(aussen).not.toHaveBeenCalled()
		} finally {
			window.removeEventListener('keydown', aussen)
		}
	})

	it('Pfeiltasten außerhalb der Antwortgruppe bleiben beim Board', async () => {
		const { ansicht } = aufbau({ staff: true, steuerung: steuerung('frage', 0) })
		await bereit(ansicht.container)
		const aussen = vi.fn()
		window.addEventListener('keydown', aussen)
		try {
			const knopfNamen = knopf(ansicht.container, 'namen')!
			knopfNamen.focus()
			fireEvent.keyDown(knopfNamen, { key: 'ArrowRight' })
			expect(aussen).toHaveBeenCalled()
		} finally {
			window.removeEventListener('keydown', aussen)
		}
	})

	// Punkt 3
	it('Knöpfe geben den Fokus nach einem Zeigerklick ab, nach Tastenbedienung nicht', async () => {
		const { ansicht } = aufbau({ staff: true, steuerung: steuerung('frage', 0) })
		await bereit(ansicht.container)
		const b = knopf(ansicht.container, 'namen')!
		b.focus()
		fireEvent.click(b, { detail: 1 })
		expect(document.activeElement).toBe(document.body)
		localStorage.removeItem('kurs-board-quiz-namen')
		const b2 = knopf(ansicht.container, 'namen')!
		b2.focus()
		fireEvent.click(b2, { detail: 0 })
		expect(document.activeElement).toBe(b2)
		localStorage.removeItem('kurs-board-quiz-namen')
	})

	// Kleinigkeit c
	it('„keine Antwort“ ist ein mittiger Punkt mit Beschriftung, kein Strich', async () => {
		const { ansicht } = aufbau({
			steuerung: steuerung('beendet', 5),
			meine: [1, null, null, null, null, null],
		})
		await bereit(ansicht.container)
		const marken = ansicht.container.querySelectorAll('[aria-label="keine Antwort"]')
		expect(marken).toHaveLength(5)
		expect(marken[0]!.textContent).toBe('·')
		expect(wurzel(ansicht.container).textContent).not.toMatch(/[–—]/)
	})

	it('Staff-Übersicht: Punkt statt Strich bei Fragen ohne Antwort und in der Personentabelle', async () => {
		const { ansicht } = aufbau({
			staff: true,
			steuerung: steuerung('beendet', 5),
			staffDaten: [person(1, [1, null, null, null, null, null])],
		})
		await bereit(ansicht.container)
		fireEvent.click(knopf(ansicht.container, 'namen')!)
		await waitFor(() => expect(ansicht.container.querySelector('[data-person]')).not.toBeNull())
		expect(
			ansicht.container.querySelectorAll('[data-quiz-uebersicht] [aria-label="keine Antwort"]')
				.length,
		).toBeGreaterThanOrEqual(10)
		expect(wurzel(ansicht.container).textContent).not.toMatch(/[–—]/)
		localStorage.removeItem('kurs-board-quiz-namen')
	})

	// Kleinigkeit b
	it.each([
		[3, '24'],
		[8, '24'],
		[9, '20'],
		[15, '20'],
		[16, undefined],
	])('Ergebnisse je Person bei %i Personen: Schriftstufe %s', async (anzahl, stufe) => {
		const personen = Array.from({ length: anzahl }, (_, i) => person(i, [1, 2, 3, 0, 1, 2]))
		const { ansicht } = aufbau({
			staff: true,
			steuerung: steuerung('beendet', 5),
			staffDaten: personen,
		})
		await bereit(ansicht.container)
		fireEvent.click(knopf(ansicht.container, 'namen')!)
		await waitFor(() => expect(ansicht.container.querySelector('.quiz-personen')).not.toBeNull())
		const el = ansicht.container.querySelector<HTMLElement>('.quiz-personen')!
		expect(el.dataset.schrift).toBe(stufe)
		localStorage.removeItem('kurs-board-quiz-namen')
	})
})

describe('QuizKarte: lokaler Lauf (Dev) und Probelauf in der Vorlage', () => {
	const antwortKnopf = (c: HTMLElement, i: number) =>
		c.querySelector(`button[data-quiz-antwort="${i}"]`) as HTMLButtonElement
	const hinweis = (c: HTMLElement) => c.querySelector('.quiz-dev')?.textContent ?? null

	function lokal() {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const kanal = erzeugeLokalenKanal(kurs)
		const wert: QuizKontextWert = {
			...STANDARD_QUIZ_KONTEXT,
			kurs,
			kanal,
			rolle: null,
			staff: true,
			schreibbar: true,
			status: 'lokal',
			dev: true,
		}
		const ansicht = render(
			<QuizKontext.Provider value={wert}>
				<QuizKarte frame={{ id: FRAME }} quiz={QUIZ} />
			</QuizKontext.Provider>,
		)
		return { kurs, ansicht }
	}

	it('Dev: starten, antworten, auflösen, weiter, beenden, zurücksetzen, ohne Sync-Schreibzugriff auf quizStand', async () => {
		const { kurs, ansicht } = lokal()
		const c = ansicht.container
		await bereit(c)
		expect(hinweis(c)).toContain('Lokale Vorschau')
		fireEvent.click(knopf(c, 'starten')!)
		await waitFor(() => expect(wurzel(c).dataset.phase).toBe('frage'))
		expect(hinweis(c)).toBe('Lokale Vorschau. Antworten bleiben nur in diesem Browser-Tab.')
		expect(c.textContent).not.toContain('Ohne Anmeldung')

		fireEvent.click(antwortKnopf(c, 0))
		await waitFor(() =>
			expect(c.querySelector('[data-quiz-status]')?.getAttribute('data-quiz-status')).toBe(
				'gesendet',
			),
		)
		expect(c.querySelector('[data-quiz-zaehler]')?.textContent).toBe('1 hat geantwortet')

		await waitFor(() => expect(knopf(c, 'aufloesen')!.disabled).toBe(false))
		fireEvent.click(knopf(c, 'aufloesen')!)
		await waitFor(() => expect(wurzel(c).dataset.phase).toBe('aufgeloest'))
		const zeile = c.querySelector('[data-quiz-balken="0"]') as HTMLElement
		expect(zeile.dataset.anzahl).toBe('1')
		expect(c.querySelector('[data-quiz-antwort="0"][data-eigene]')).not.toBeNull()
		// nichts in `quizStand`: nur die Steuerung liegt im lokalen Dokument
		expect(kurs.doc.getMap('quizStand').size).toBe(0)

		for (let i = 0; i < 5; i++) {
			await waitFor(() => expect(knopf(c, 'weiter')!.disabled).toBe(false))
			fireEvent.click(knopf(c, 'weiter')!)
			await waitFor(() => expect(wurzel(c).dataset.phase).toBe('frage'))
			await waitFor(() => expect(knopf(c, 'aufloesen')!.disabled).toBe(false))
			fireEvent.click(knopf(c, 'aufloesen')!)
			await waitFor(() => expect(wurzel(c).dataset.phase).toBe('aufgeloest'))
			await waitFor(() => expect(knopf(c, i === 4 ? 'beenden' : 'weiter')!.disabled).toBe(false))
		}
		await waitFor(() => expect(knopf(c, 'beenden')!.disabled).toBe(false))
		fireEvent.click(knopf(c, 'beenden')!)
		await waitFor(() => expect(wurzel(c).dataset.phase).toBe('beendet'))

		await waitFor(() => expect(knopf(c, 'zuruecksetzen')!.disabled).toBe(false))
		fireEvent.click(knopf(c, 'zuruecksetzen')!)
		fireEvent.click(knopf(c, 'bestaetigen')!)
		await waitFor(() => expect(wurzel(c).dataset.phase).toBe('bereit'))
	})

	it('Dev: eine zweite Antwort ersetzt die erste, Zähler bleibt bei einer Antwort', async () => {
		const { ansicht } = lokal()
		const c = ansicht.container
		await bereit(c)
		fireEvent.click(knopf(c, 'starten')!)
		await waitFor(() => expect(wurzel(c).dataset.phase).toBe('frage'))
		fireEvent.click(antwortKnopf(c, 1))
		await waitFor(() => expect(antwortKnopf(c, 1).dataset.gewaehlt).toBeDefined())
		await waitFor(() =>
			expect(c.querySelector('[data-quiz-status]')?.getAttribute('data-quiz-status')).toBe(
				'gesendet',
			),
		)
		fireEvent.click(antwortKnopf(c, 3))
		await waitFor(() => expect(antwortKnopf(c, 3).dataset.gewaehlt).toBeDefined())
		expect(antwortKnopf(c, 1).dataset.gewaehlt).toBeUndefined()
		expect(c.querySelector('[data-quiz-zaehler]')?.getAttribute('data-antworten')).toBe('1')
	})

	it('Vorlage als Trainer: Antwort geht an den Kanal, Steuerknöpfe da, Probelauf-Zeile', async () => {
		const { ansicht, senden } = aufbau({ staff: true, steuerung: steuerung('frage', 1) })
		ansicht.unmount()
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		kurs.doc.getMap('quiz').set(KEY, steuerung('frage', 1))
		const wert: QuizKontextWert = {
			...STANDARD_QUIZ_KONTEXT,
			kurs,
			kanal: erzeugeQuizKanal({ senden, verbunden: () => true }),
			rolle: 'trainer',
			staff: true,
			schreibbar: true,
			status: 'synced',
			vorlage: true,
		}
		const r = render(
			<QuizKontext.Provider value={wert}>
				<QuizKarte frame={{ id: FRAME }} quiz={QUIZ} />
			</QuizKontext.Provider>,
		)
		await bereit(r.container)
		expect(hinweis(r.container)).toBe(
			'Probelauf in der Vorlage. Kurs-Boards starten ohne diese Antworten.',
		)
		expect(knopf(r.container, 'aufloesen')).not.toBeNull()
		fireEvent.click(antwortKnopf(r.container, 2))
		expect(senden).toHaveBeenCalledTimes(1)
		expect(JSON.parse(senden.mock.calls[0]![0] as string)).toMatchObject({ frage: 1, antwort: 2 })
	})

	it('Vorlage als Freelancer (nur lesend): Antwort geht an den Kanal, keine Steuerknöpfe', async () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: true })
		kurs.doc.getMap('quiz').set(KEY, steuerung('frage', 1))
		const senden = vi.fn<(text: string) => boolean>(() => true)
		const wert: QuizKontextWert = {
			...STANDARD_QUIZ_KONTEXT,
			kurs,
			kanal: erzeugeQuizKanal({ senden, verbunden: () => true }),
			rolle: 'freelancer',
			staff: true,
			schreibbar: false,
			status: 'synced',
			vorlage: true,
		}
		const r = render(
			<QuizKontext.Provider value={wert}>
				<QuizKarte frame={{ id: FRAME }} quiz={QUIZ} />
			</QuizKontext.Provider>,
		)
		await bereit(r.container)
		expect(knopf(r.container, 'aufloesen')).toBeNull()
		expect(hinweis(r.container)).toContain('Probelauf in der Vorlage')
		fireEvent.click(antwortKnopf(r.container, 0))
		expect(senden).toHaveBeenCalledTimes(1)
	})

	it('Kurs-Board als Trainer: Antworten nicht klickbar und nicht als Knöpfe gezeigt, mit Hinweis', async () => {
		const { ansicht, senden } = aufbau({ staff: true, steuerung: steuerung('frage', 1) })
		await bereit(ansicht.container)
		expect(hinweis(ansicht.container)).toContain('Gruppenlink in einem privaten Fenster')
		expect(ansicht.container.querySelector('.quiz-karte[data-leitung]')).not.toBeNull()
		fireEvent.click(antwortKnopf(ansicht.container, 0))
		expect(senden).not.toHaveBeenCalled()
	})
})
