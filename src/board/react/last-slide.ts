/**
 * The slide a person was on, kept for this tab: after a reload (their own, or the one for new slides, new-slides.ts)
 * the board shows it again instead of the first one.
 */
import { useEffect } from 'react'

const KEY = 'board-last-slide'

export function lastSlide(room: string): string | null {
	try {
		const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Record<string, string> | null
		return saved?.room === room ? (saved.frameId ?? null) : null
	} catch {
		return null
	}
}

export function useLastSlide(room: string, frameId: string | null): void {
	useEffect(() => {
		if (!frameId) return
		try {
			sessionStorage.setItem(KEY, JSON.stringify({ room, frameId }))
		} catch {
			// without storage the board starts with its first slide
		}
	}, [room, frameId])
}
