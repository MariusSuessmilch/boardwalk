/**
 * server/board/slide-text.ts: text overrides of slides in the course document (`kurs`).
 *
 * Staff can edit the text of an imported slide on the board. An edit does not change the slide file. It is stored as an
 * override in the Y.Map `slideTexts` of the course document, one entry per edited text block:
 *
 *   key    `<frame id>#<block index>`, for example `frame:karriere-tag01-03-check-in#4`. The index is the position of
 *          the block among the text blocks of the slide in document order (rule: src/board/react/text-edit/blocks.ts).
 *   value  { original, texte, von, am }
 *            original  hash of the original text of the block; an override applies only while the block still has it
 *            texte     the new content of the block's text nodes, in document order
 *            von       display name of the person who saved it
 *            am        ISO time of saving
 *
 * Shared by the client (reads, writes) and the server (guard in limits.ts). It has no dependency on Node, because the
 * client imports it, like quiz-protokoll.ts. Limits are documented in docs/board-protocol.md, section "Slide texts".
 */

/** Name of the Y.Map in the course document. */
export const SLIDE_TEXT_MAP = 'slideTexts'

/** Most strings (text nodes) in one entry. */
export const SLIDE_TEXT_MAX_STRINGS = 200
/** Most characters in one string. */
export const SLIDE_TEXT_MAX_CHARS = 2000
/** Most entries per board. */
export const SLIDE_TEXT_MAX_ENTRIES = 2000

/** `frame:<slug>#<index>`; the frame part is at most `frame:` plus 100 characters, like quiz keys. */
export const SLIDE_TEXT_KEY_PATTERN = /^(frame:[A-Za-z0-9_-]{1,100})#(0|[1-9][0-9]{0,3})$/
/** Hash of an original text: lower-case hex, see hashTexts in the client. */
export const SLIDE_TEXT_HASH_PATTERN = /^[0-9a-f]{1,16}$/

const MAX_NAME_CHARS = 200
const MAX_TIME_CHARS = 40

export interface SlideTextEntry {
	original: string
	texte: string[]
	von: string
	am: string
}

export type SlideTextViolation = 'key-invalid' | 'entry-invalid'

export const slideTextKey = (frameId: string, index: number) => `${frameId}#${index}`

/** Splits a key into frame id and block index; `null` if the key does not have the stated form. */
export function parseSlideTextKey(key: string): { frameId: string; index: number } | null {
	const match = SLIDE_TEXT_KEY_PATTERN.exec(key)
	return match ? { frameId: match[1], index: Number(match[2]) } : null
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v)

/** The value as an entry, or `null` if its shape is not exactly the stated one. */
export function readSlideTextEntry(value: unknown): SlideTextEntry | null {
	if (!isObject(value)) return null
	const keys = Object.keys(value)
	if (keys.length !== 4 || !['original', 'texte', 'von', 'am'].every((k) => keys.includes(k))) {
		return null
	}
	const { original, texte, von, am } = value
	if (typeof original !== 'string' || !SLIDE_TEXT_HASH_PATTERN.test(original)) return null
	if (
		!Array.isArray(texte) ||
		texte.length < 1 ||
		texte.length > SLIDE_TEXT_MAX_STRINGS ||
		!texte.every((t) => typeof t === 'string' && t.length <= SLIDE_TEXT_MAX_CHARS)
	) {
		return null
	}
	if (typeof von !== 'string' || von.length > MAX_NAME_CHARS) return null
	if (typeof am !== 'string' || am.length > MAX_TIME_CHARS || Number.isNaN(Date.parse(am))) {
		return null
	}
	return { original, texte: texte as string[], von, am }
}

/** Why a key and value must not stay in the map, or `null`. */
export function slideTextViolation(key: string, value: unknown): SlideTextViolation | null {
	if (!SLIDE_TEXT_KEY_PATTERN.test(key)) return 'key-invalid'
	return readSlideTextEntry(value) ? null : 'entry-invalid'
}
