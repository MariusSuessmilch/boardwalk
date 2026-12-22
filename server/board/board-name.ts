/**
 * server/board/board-name.ts: how a course board is named.
 *
 * One definition for the server (`kursBoardName` in kurs-boards.ts) and the client (the preview in the form „Neues
 * Kurs-Board“). The pattern is an installation setting (`BOARD_NAME_PATTERN`, read in installation.ts) that the server
 * sends to staff, so the preview never has its own copy. Like datei-arten.ts the file sits under `server/` because the
 * sync image contains only that folder, and it has no imports and no Node APIs, so the browser bundle takes it too.
 */

/** Placeholders of a pattern: date `YYYY-MM-DD`, course name, trainer, group */
export const BOARD_NAME_PLACEHOLDERS = ['date', 'course', 'trainer', 'group'] as const

export type BoardNamePlaceholder = (typeof BOARD_NAME_PLACEHOLDERS)[number]

/** Engine default in German; `defaultBoardNamePattern` picks the pattern of a language. */
export const DEFAULT_BOARD_NAME_PATTERN = '{date} {course} {trainer} Gruppe {group}'

/** Engine default with the word for „group“ in the language of the interface. */
export const defaultBoardNamePattern = (language: 'en' | 'de'): string =>
	language === 'de' ? DEFAULT_BOARD_NAME_PATTERN : '{date} {course} {trainer} Group {group}'

/** Longest pattern in characters (the name itself is bounded by the length limits of its parts) */
export const BOARD_NAME_PATTERN_MAX = 200

const PLACEHOLDER = /\{([^{}]*)\}/g

/**
 * `null` if the pattern is usable, else the reason. Allowed: 1 to 200 characters without control characters, only the
 * placeholders `{date}`, `{course}`, `{trainer}` and `{group}`, and no other brace.
 */
export function boardNamePatternError(pattern: string): string | null {
	if (pattern.trim().length === 0) return 'the pattern is empty'
	if (pattern.length > BOARD_NAME_PATTERN_MAX) {
		return `the pattern is longer than ${BOARD_NAME_PATTERN_MAX} characters`
	}
	if (/\p{Cc}/u.test(pattern)) return 'the pattern contains a control character'
	for (const [, name] of pattern.matchAll(PLACEHOLDER)) {
		if (!(BOARD_NAME_PLACEHOLDERS as readonly string[]).includes(name)) {
			return `unknown placeholder {${name}} (allowed: ${BOARD_NAME_PLACEHOLDERS.map((p) => `{${p}}`).join(', ')})`
		}
	}
	if (pattern.replace(PLACEHOLDER, '').match(/[{}]/)) return 'unbalanced brace in the pattern'
	return null
}

/** Fills the pattern in one pass: a value that looks like a placeholder is not substituted again. */
export function formatBoardName(
	pattern: string,
	values: Readonly<Record<BoardNamePlaceholder, string>>,
): string {
	return pattern.replace(PLACEHOLDER, (whole, name: string) =>
		Object.hasOwn(values, name) ? values[name as BoardNamePlaceholder] : whole,
	)
}
