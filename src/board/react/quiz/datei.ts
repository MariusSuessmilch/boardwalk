import { useCallback, useEffect, useState } from 'react'
import { pruefeQuizDatei } from '../../content/quiz'
import type { QuizDatei } from '../../content/types'

/** Fragedateien je Adresse; nur Erfolge bleiben stehen, damit „Noch einmal“ wirklich neu lädt. */
const cache = new Map<string, Promise<QuizDatei>>()

/** Fragedatei laden und prüfen (die Datei kommt vom Import, die Prüfung fängt eine kaputte oder verwechselte ab). */
export function ladeQuizDatei(url: string): Promise<QuizDatei> {
	let versprechen = cache.get(url)
	if (!versprechen) {
		versprechen = fetch(url)
			.then((antwort) => {
				if (!antwort.ok) throw new Error(`${url}: ${antwort.status}`)
				return antwort.json() as Promise<unknown>
			})
			.then((roh) => pruefeQuizDatei(roh, url))
		cache.set(url, versprechen)
		versprechen.catch(() => cache.delete(url))
	}
	return versprechen
}

export function leereQuizDateien(): void {
	cache.clear()
}

export interface DateiStand {
	datei: QuizDatei | null
	fehler: boolean
	nochmal: () => void
}

/** Lädt die Fragedatei beim Einhängen; `nochmal` versucht es nach einem Fehler erneut. */
export function useQuizDatei(url: string): DateiStand {
	const [stand, setStand] = useState<{ url: string; datei: QuizDatei | null; fehler: boolean }>({
		url,
		datei: null,
		fehler: false,
	})
	const [versuch, setVersuch] = useState(0)
	useEffect(() => {
		let aktiv = true
		ladeQuizDatei(url).then(
			(datei) => aktiv && setStand({ url, datei, fehler: false }),
			() => aktiv && setStand({ url, datei: null, fehler: true }),
		)
		return () => {
			aktiv = false
		}
	}, [url, versuch])
	const nochmal = useCallback(() => {
		setStand({ url, datei: null, fehler: false })
		setVersuch((v) => v + 1)
	}, [url])
	const aktuell = stand.url === url
	return { datei: aktuell ? stand.datei : null, fehler: aktuell && stand.fehler, nochmal }
}
