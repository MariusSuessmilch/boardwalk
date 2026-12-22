/**
 * The slides of a course board changed while it is open (server/board/slide-update.ts): the page reloads and returns
 * to the slide the person was on. It waits until nobody is interrupted: no text being typed, nothing unsaved.
 */
import { useEffect, useState } from 'react'

const KEY = 'board-new-slides'
/** Time to read the notice before the page reloads */
export const NEW_SLIDES_DELAY_MS = 2500

interface Reload {
	room: string
	/** Version the page reloaded for: never twice for the same one */
	stand: string
	frameId: string | null
}

function readReload(room: string): Reload | null {
	try {
		const reload = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Reload | null
		return reload?.room === room ? reload : null
	} catch {
		return null
	}
}

/** The slide to start with after such a reload (once), or null. */
export function slideBeforeReload(room: string): string | null {
	const reload = readReload(room)
	if (!reload?.frameId) return null
	write({ ...reload, frameId: null })
	return reload.frameId
}

function write(reload: Reload): void {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(reload))
	} catch {
		// without storage the board starts at its usual place
	}
}

export interface NewSlidesInput {
	room: string
	/** Version this page shows; undefined on a template, which has none */
	shown: string | undefined
	/** Version the board has, as the server says; null before it said so */
	current: string | null
	/** Typing or unsaved changes: do not reload yet */
	busy: boolean
	frameId: string | null
	reload?: () => void
}

const reloadPage = () => window.location.reload()

/** `true` while newer slides are waiting for the reload. */
export function useNewSlides({
	room,
	shown,
	current,
	busy,
	frameId,
	reload = reloadPage,
}: NewSlidesInput): boolean {
	const [doneFor] = useState(() => readReload(room)?.stand ?? null)
	const waiting =
		shown !== undefined && current !== null && current !== shown && current !== doneFor
	useEffect(() => {
		if (!waiting || busy) return
		const timer = window.setTimeout(() => {
			write({ room, stand: current!, frameId })
			reload()
		}, NEW_SLIDES_DELAY_MS)
		return () => window.clearTimeout(timer)
	}, [waiting, busy, room, current, frameId, reload])
	return waiting
}
