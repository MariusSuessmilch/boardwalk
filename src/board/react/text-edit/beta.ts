/**
 * Beta features of the board, switched on per browser in the settings dialog („Einstellungen …“). One localStorage key
 * holds all of them as JSON. Without storage (private window, blocked data) or with unreadable data every feature is off.
 */

export const BETA_KEY = 'kurs-board-beta'

export interface BetaFeatures {
	/** „Folientext bearbeiten“: edit the text of a slide on the board */
	folientext: boolean
}

export const NO_BETA: Readonly<BetaFeatures> = Object.freeze({ folientext: false })

export function readBeta(): BetaFeatures {
	try {
		const raw = localStorage.getItem(BETA_KEY)
		const data = raw ? (JSON.parse(raw) as Partial<Record<keyof BetaFeatures, unknown>>) : {}
		return { folientext: data.folientext === true }
	} catch {
		return { ...NO_BETA }
	}
}

/** Stores the features; a failing storage is ignored (the setting then lasts until the page is reloaded). */
export function writeBeta(beta: BetaFeatures): void {
	try {
		localStorage.setItem(BETA_KEY, JSON.stringify(beta))
	} catch {
		// no storage: the choice is kept in memory only
	}
}
