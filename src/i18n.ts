/**
 * Interface language: English by default, German on request (Settings, or the link on the join page).
 *
 * Every interface text is written where it is used, in both languages: `t('Start quiz', 'Quiz starten')`. There are no
 * message keys and no language files. The language is fixed while the page is loaded, so `t` may be used in constants
 * at module level; switching stores the choice and reloads the page.
 *
 * Order: the choice of this browser (cookie `board-language`, sent along so that the server answers in the same
 * language, server/language.ts), then the default of the installation (`VITE_BOARD_LANGUAGE`, set at build time from
 * `BOARD_LANGUAGE`), then English. Course content (slides, quiz questions, trainer notes) is never translated.
 */

export type Language = 'en' | 'de'

export const LANGUAGES: readonly { id: Language; name: string }[] = [
	{ id: 'en', name: 'English' },
	{ id: 'de', name: 'Deutsch' },
]

const COOKIE = 'board-language'
const YEAR_S = 365 * 24 * 60 * 60

const isLanguage = (value: unknown): value is Language => value === 'en' || value === 'de'

/** Language from a cookie string and the installation's default (pure, for tests). */
export function pickLanguage(cookie: string, installationDefault: unknown): Language {
	const own = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z]+)`).exec(cookie)?.[1]
	if (isLanguage(own)) return own
	return isLanguage(installationDefault) ? installationDefault : 'en'
}

export const language: Language = pickLanguage(
	typeof document === 'undefined' ? '' : document.cookie,
	// `env` is missing when a script runs this in Node
	import.meta.env?.VITE_BOARD_LANGUAGE,
)

/** Locale for dates and numbers of the interface. */
export const locale = language === 'de' ? 'de-DE' : 'en-GB'

/** The text in the language of the interface. */
export const t = (en: string, de: string): string => (language === 'de' ? de : en)

/** Stores the language for this browser and reloads the page. */
export function switchLanguage(next: Language): void {
	document.cookie = `${COOKIE}=${next}; Path=/; Max-Age=${YEAR_S}; SameSite=Lax`
	window.location.reload()
}
