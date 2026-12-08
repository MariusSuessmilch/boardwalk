/**
 * server/board/installation.ts: settings of one installation, read from the environment of the sync server.
 *
 * | Variable             | Default                                  | Meaning                                              |
 * | -------------------- | ---------------------------------------- | ---------------------------------------------------- |
 * | `BOARD_NAME_PATTERN` | `{date} {course} {trainer} Gruppe {group}` | name of a new course board (board-name.ts)           |
 * | `BOARD_TIMEZONE`     | empty = the time zone of the browser     | IANA zone for „today“ in the form for a course board  |
 * | `BOARD_UPLOADS`      | `on`                                     | `off` refuses every writing route of the course upload API (403) |
 *
 * An invalid value is logged and replaced by the default; the server still starts. Both are sent to staff with the
 * list of course boards (`GET /board/kurs-boards`), so the client has no copy of them. Docker Compose passes them
 * through (docker-compose.yml); an installation sets them in its own settings file (docs/board-deploy.md).
 */
import { logger } from '../logger.js'
import { boardNamePatternError, DEFAULT_BOARD_NAME_PATTERN } from './board-name.js'

type Env = Readonly<Record<string, string | undefined>>

/** Pattern for new course board names. */
export function boardNamePattern(env: Env = process.env): string {
	const value = env.BOARD_NAME_PATTERN
	if (value === undefined || value === '') return DEFAULT_BOARD_NAME_PATTERN
	const error = boardNamePatternError(value)
	if (error === null) return value
	logger.error({ value }, `BOARD_NAME_PATTERN ignored, ${error}; using the default`)
	return DEFAULT_BOARD_NAME_PATTERN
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

/** What the client needs to know about the installation (part of the list of course boards). */
export interface InstallationSettings {
	namensmuster: string
	zeitzone: string
}

export function installationSettings(env: Env = process.env): InstallationSettings {
	return { namensmuster: boardNamePattern(env), zeitzone: boardTimezone(env) }
}
