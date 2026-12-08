import { useCallback, useEffect, useState } from 'react'
import { leitfadenUrl, standardModul } from '../../content/modul'
import type { LeitfadenDatei, LeitfadenFolie } from '../../content/types'

export class LeitfadenFehler extends Error {
	readonly status: number
	constructor(status: number) {
		super(`HTTP ${status}`)
		this.status = status
	}
}

type Folien = ReadonlyMap<string, LeitfadenFolie>

/** Je Quelle (Staff-Route des Moduls oder öffentliche Datei des Pakets) eine Anfrage; ein Tab zeigt genau ein Modul. */
const anfragen = new Map<string, Promise<Folien>>()

/**
 * Lädt den Leitfaden des Moduls (server/board/leitfaden.ts; nur Staff bekommt ihn, sonst 401/403) beim ersten Aufruf
 * oder, wenn der Kurs ihn öffentlich erklärt (`manifest.leitfaden.url`), die Datei des Pakets (`url`, für jede Rolle)
 * und hält ihn im Speicher (für die ganze Seite, auch nach Schließen des Panels). Nach einem Fehler versucht es der
 * nächste Aufruf erneut.
 */
export function ladeLeitfaden(modul: string = standardModul(), url?: string): Promise<Folien> {
	const quelle = url ?? leitfadenUrl(modul)
	let anfrage = anfragen.get(quelle)
	if (!anfrage) {
		const neu = fetch(quelle, { credentials: 'same-origin' }).then(async (res) => {
			if (!res.ok) throw new LeitfadenFehler(res.status)
			const datei = (await res.json()) as LeitfadenDatei
			return new Map(datei.folien.map((f) => [f.frameId, f]))
		})
		neu.catch(() => {
			if (anfragen.get(quelle) === neu) anfragen.delete(quelle)
		})
		anfragen.set(quelle, neu)
		anfrage = neu
	}
	return anfrage
}

/** Nur für Tests: Speicher leeren. */
export function vergissLeitfaden(): void {
	anfragen.clear()
}

export type LeitfadenStand =
	| { stand: 'laden' }
	| { stand: 'ok'; folien: Folien }
	/** `status` 0 = keine Antwort (Netz) */
	| { stand: 'fehler'; status: number }

/** Stand des Leitfadens; geladen wird erst, wenn `aktiv` das erste Mal wahr ist. */
export function useLeitfaden(
	aktiv: boolean,
	modul: string = standardModul(),
	url?: string,
): { stand: LeitfadenStand; nochmal: () => void } {
	const [stand, setStand] = useState<LeitfadenStand>({ stand: 'laden' })
	const [versuch, setVersuch] = useState(0)

	useEffect(() => {
		if (!aktiv) return
		let alive = true
		ladeLeitfaden(modul, url).then(
			(folien) => alive && setStand({ stand: 'ok', folien }),
			(e: unknown) =>
				alive && setStand({ stand: 'fehler', status: e instanceof LeitfadenFehler ? e.status : 0 }),
		)
		return () => {
			alive = false
		}
	}, [aktiv, modul, url, versuch])

	const nochmal = useCallback(() => {
		setStand({ stand: 'laden' })
		setVersuch((v) => v + 1)
	}, [])
	return { stand, nochmal }
}
