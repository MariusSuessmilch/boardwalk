/* eslint-disable no-control-regex -- control characters are exactly what these rules look for */
/**
 * Path rules for files of a course pack (design section C.5 "Paths").
 *
 * The same rules apply to the names of files in a pack and to the path part of pack-internal URLs after they are decoded.
 * They are stricter than the rules of `relPfad` in server/board/inhalte.ts: no leading dot, no control characters,
 * at most 200 characters, and no two paths that differ only in case (macOS volumes do not distinguish them).
 */
import type { Problem } from './types.js'

export const MAX_PATH_LENGTH = 200

/** C0 and C1 controls, DEL, format characters (zero width, bidi), line and paragraph separators. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/u
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const INVALID_CHARACTER = /[?#"<>|*:]/
const RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** `null` when the path is acceptable, otherwise the first rule it violates. */
export function checkPackPath(path: string): Problem | null {
	if (path === '') return { rule: 'path-empty', detail: 'empty path' }
	if (path.length > MAX_PATH_LENGTH) {
		return {
			rule: 'path-too-long',
			detail: `${path.length} characters, at most ${MAX_PATH_LENGTH}`,
		}
	}
	if (/%00/i.test(path) || CONTROL.test(path)) {
		return {
			rule: 'path-control-character',
			detail: `control character in ${JSON.stringify(path)}`,
		}
	}
	if (/%(?:2f|5c)/i.test(path)) {
		return { rule: 'path-encoded-slash', detail: `encoded slash in ${JSON.stringify(path)}` }
	}
	if (/%2e/i.test(path)) {
		return { rule: 'path-encoded-dot', detail: `encoded dot in ${JSON.stringify(path)}` }
	}
	if (path.includes('\\')) {
		return { rule: 'path-backslash', detail: `backslash in ${JSON.stringify(path)}` }
	}
	if (path.startsWith('/')) {
		return { rule: 'path-leading-slash', detail: `${JSON.stringify(path)} is not relative` }
	}
	if (LONE_SURROGATE.test(path) || INVALID_CHARACTER.test(path)) {
		return {
			rule: 'path-character-invalid',
			detail: `character not allowed in ${JSON.stringify(path)}`,
		}
	}
	for (const segment of path.split('/')) {
		if (segment === '') {
			return { rule: 'path-empty-segment', detail: `empty segment in ${JSON.stringify(path)}` }
		}
		if (segment === '..') {
			return { rule: 'path-dotdot', detail: `".." in ${JSON.stringify(path)}` }
		}
		if (segment.startsWith('.')) {
			return {
				rule: 'path-leading-dot',
				detail: `segment ${JSON.stringify(segment)} starts with a dot`,
			}
		}
		if (/[. ]$/.test(segment) || RESERVED_NAME.test(segment.split('.')[0])) {
			return {
				rule: 'path-reserved-name',
				detail: `segment ${JSON.stringify(segment)} is not portable`,
			}
		}
	}
	return null
}

/** Key under which two paths count as the same file on a case-insensitive or normalising file system. */
function collisionKey(path: string): string {
	return path.normalize('NFKC').toLowerCase()
}

/** Paths that collide with an earlier one in the list, and files that are also used as directories. */
export function checkPathCollisions(paths: string[]): (Problem & { path: string })[] {
	const problems: (Problem & { path: string })[] = []
	const seen = new Map<string, string>()
	for (const path of paths) {
		const key = collisionKey(path)
		const other = seen.get(key)
		if (other !== undefined) {
			problems.push({
				rule: 'path-case-collision',
				detail: `${JSON.stringify(path)} and ${JSON.stringify(other)} differ only in case or normalisation`,
				path,
			})
		} else seen.set(key, path)
	}
	const directories = new Set<string>()
	for (const key of seen.keys()) {
		const parts = key.split('/')
		for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'))
	}
	for (const [key, path] of seen) {
		if (directories.has(key)) {
			problems.push({
				rule: 'path-file-directory-collision',
				detail: `${JSON.stringify(path)} is a file and also a directory`,
				path,
			})
		}
	}
	return problems
}
