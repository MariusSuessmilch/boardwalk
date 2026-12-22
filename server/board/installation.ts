/**
 * server/board/installation.ts: settings of one installation, read from the environment of the sync server.
 *
 * | Variable             | Default                                  | Meaning                                              |
 * | -------------------- | ---------------------------------------- | ---------------------------------------------------- |
 * | `BOARD_NAME_PATTERN` | `{date} {course} {trainer} Group {group}`  | name of a new course board (board-name.ts); German: `Gruppe` |
 * | `BOARD_LANGUAGE`     | `en`                                     | `en` or `de`, default language of the interface       |
 * | `BOARD_TIMEZONE`     | empty = the time zone of the browser     | IANA zone for „today“ in the form for a course board  |
 * | `BASE_URL`           | empty = the address in the browser       | address of the board for others, used in copied links |
 * | `BOARD_UPLOADS`      | `on`                                     | `off` refuses every writing route of the course upload API (403) |
 *
 * An invalid value is logged and replaced by the default; the server still starts. Both are sent to staff with the
 * list of course boards (`GET /board/kurs-boards`), so the client has no copy of them. Docker Compose passes them
 * through (docker-compose.yml); an installation sets them in its own settings file (docs/board-deploy.md).
 */
import { currentLanguage, type Language } from '../language.js'
import { logger } from '../logger.js'
import { boardNamePatternError, defaultBoardNamePattern } from './board-name.js'

type Env = Readonly<Record<string, string | undefined>>

/** Pattern for new course board names. */
export function boardNamePattern(env: Env = process.env): string {
	const value = env.BOARD_NAME_PATTERN
	const fallback = defaultBoardNamePattern(currentLanguage())
	if (value === undefined || value === '') return fallback
	const error = boardNamePatternError(value)
	if (error === null) return value
	logger.error({ value }, `BOARD_NAME_PATTERN ignored, ${error}; using the default`)
	return fallback
}

/** Default language of the installation (`BOARD_LANGUAGE`; anything but `en` and `de` is logged and means `en`). */
export function boardLanguage(env: Env = process.env): Language {
	const value = env.BOARD_LANGUAGE
	if (value === 'de' || value === 'en') return value
	if (value) logger.error({ value }, 'BOARD_LANGUAGE ignored, use "en" or "de"; using "en"')
	return 'en'
}

/** IANA time zone for the date preset of the form, or '' (the browser's own zone). */
export function boardTimezone(env: Env = process.env): string {
	const value = env.BOARD_TIMEZONE
	if (value === undefined || value === '') return ''
	try {
		new Intl.DateTimeFormat('en', { timeZone: value })
		return value
	} catch {
		logger.error({ value }, 'BOARD_TIMEZONE ignored, not a time zone; using the browser zone')
		return ''
	}
}

/** Whether the course upload API accepts writes (`BOARD_UPLOADS`, `on` or `off`; anything else is logged and means `on`). */
export function uploadsEnabled(env: Env = process.env): boolean {
	const value = env.BOARD_UPLOADS?.trim().toLowerCase()
	if (value === undefined || value === '' || value === 'on') return true
	if (value === 'off') return false
	logger.error({ value }, 'BOARD_UPLOADS ignored, use "on" or "off"; using "on"')
	return true
}

/**
 * Address other people reach the board at (`BASE_URL`), or ''. A trainer who opens the board as `localhost` would
 * otherwise copy a group link that works on their own computer only.
 */
export function publicAddress(env: Env = process.env): string {
	const value = env.BASE_URL?.trim()
	if (!value) return ''
	if (URL.canParse(value) && /^https?:$/.test(new URL(value).protocol)) {
		return value.replace(/\/+$/, '')
	}
	logger.error({ value }, 'BASE_URL ignored for copied links, not an http or https address')
	return ''
}

/** What the client needs to know about the installation (part of the list of course boards). */
export interface InstallationSettings {
	namensmuster: string
	zeitzone: string
	/** `BASE_URL` without a slash at the end, or '': the client then uses the address it was opened with */
	adresse: string
}

export function installationSettings(env: Env = process.env): InstallationSettings {
	// only to log an invalid value; server/language.ts reads the variable itself
	boardLanguage(env)
	return {
		namensmuster: boardNamePattern(env),
		zeitzone: boardTimezone(env),
		adresse: publicAddress(env),
	}
}
