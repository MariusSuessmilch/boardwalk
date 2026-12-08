/**
 * server/board/inhalt-types.ts: what the board's content routes send for a file, shared by the sync server
 * (`/board/inhalt/…`), the Vite dev server (`/board-content/…`) and documented for nginx.
 *
 * An uploaded course is written by someone else's coding agent. The board fetches these files and never navigates to
 * them, so a file that a browser could execute when opened directly is served as plain text, and every response
 * carries headers that make a direct visit harmless: `Content-Security-Policy: sandbox; default-src 'none'` (no script
 * runs, no same-origin access), `nosniff` and `Cross-Origin-Resource-Policy: same-origin`.
 */

export const INHALT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
	'Content-Security-Policy': "sandbox; default-src 'none'",
	'X-Content-Type-Options': 'nosniff',
	'Cross-Origin-Resource-Policy': 'same-origin',
}

const PLAIN = 'text/plain; charset=utf-8'

/** Extensions that are served as text/plain whatever they are: a browser would run or render them. */
export const PLAIN_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
	'.html',
	'.htm',
	'.js',
	'.mjs',
	'.css',
	'.txt',
	'.md',
	'.csv',
])

const OTHER_TYPES: Record<string, string> = {
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	// subtitles of a video: a <track> needs its own type, and a text track cannot run anything
	'.vtt': 'text/vtt; charset=utf-8',
	'.webp': 'image/webp',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.pdf': 'application/pdf',
	'.wasm': 'application/wasm',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

/** Content type for a file extension (lower case, with the dot). */
export function inhaltContentType(ext: string): string {
	const e = ext.toLowerCase()
	if (PLAIN_TEXT_EXTENSIONS.has(e)) return PLAIN
	return OTHER_TYPES[e] ?? 'application/octet-stream'
}

/** Form of a version id: `<course>@<12 hex>`. */
export const STAND_PATTERN = /^[a-z0-9-]{1,40}@[0-9a-f]{12}$/
