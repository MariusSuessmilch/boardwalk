/* eslint-disable no-control-regex -- control characters are exactly what these rules look for */
/**
 * URL rules (design C.5): every URL in a slide is either pack-internal, a fragment reference or, for links only, an
 * absolute http, https or mailto URL. Everything else is rejected. The URL is first normalised the way a browser does
 * before it looks at the scheme (leading and trailing controls and spaces removed, tab and newline removed inside).
 */
import {
	DATA_IMAGE_URL,
	FRAGMENT_URL,
	LINK_PACK_EXTENSIONS,
	LINK_PACK_FOLDER,
	LINK_URL,
	MAIL_URL,
	SCRIPT_SCHEMES,
} from './allowlist.js'
import { checkPackPath } from './paths.js'
import type { Problem } from './types.js'

/**
 * - `link`: `a href`
 * - `image`: `img src`, SVG `image href`: pack file or data image
 * - `css`: `url()` in CSS: like `image`, plus fragment references (`url(#arrow)`)
 * - `fragment`: SVG `use href`: only `#id`
 */
export type UrlSlot = 'link' | 'image' | 'css' | 'fragment'

export interface UrlContext {
	/** `/board-content/<course>/` or `null` when pack files are not known (then no pack path is accepted). */
	packPrefix: string | null
}

export interface UrlAnalysis {
	problem: Problem | null
	/** Decoded path inside the pack, for an accepted pack-internal reference. */
	packPath?: string
}

/** What a browser does to a URL before looking at it. */
export function normaliseUrl(raw: string): string {
	return raw.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '').replace(/[\t\n\r]/g, '')
}

const problem = (rule: string, detail: string): UrlAnalysis => ({ problem: { rule, detail } })

export function analyseUrl(raw: string, slot: UrlSlot, ctx: UrlContext): UrlAnalysis {
	const url = normaliseUrl(raw)
	const shown = JSON.stringify(url.length > 80 ? url.slice(0, 80) + '…' : url)
	if (url === '') return problem('url-empty', 'empty URL')

	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1].toLowerCase()
	if (scheme !== undefined) {
		if (SCRIPT_SCHEMES.includes(scheme)) return problem('url-javascript', `script URL ${shown}`)
		if (slot === 'fragment')
			return problem('url-not-fragment', `${shown} is not a fragment reference`)
		if (scheme === 'data') {
			if (slot === 'link') return problem('url-scheme-forbidden', `data URL in a link: ${shown}`)
			return DATA_IMAGE_URL.test(url)
				? { problem: null }
				: problem('url-data-forbidden', `data URL ${shown}`)
		}
		if (scheme === 'http' || scheme === 'https') {
			if (slot !== 'link') return problem('url-external', `external resource ${shown}`)
			if (!LINK_URL.test(url)) return problem('url-scheme-forbidden', `malformed link ${shown}`)
			// `https://trusted.example@evil.example/` reads like the first host and goes to the second.
			const authority = url.slice(url.indexOf('//') + 2).split(/[/?#]/, 1)[0]
			if (authority.includes('@')) {
				return problem(
					'url-userinfo',
					`user information in the address ${shown}; write the plain address without a user name`,
				)
			}
			return { problem: null }
		}
		if (scheme === 'mailto' && slot === 'link') {
			return MAIL_URL.test(url)
				? { problem: null }
				: problem('url-scheme-forbidden', `malformed link ${shown}`)
		}
		return problem('url-scheme-forbidden', `scheme "${scheme}" in ${shown}`)
	}

	if (url.startsWith('#')) {
		if (slot === 'image')
			return problem('url-fragment-invalid', `fragment ${shown} where a file is expected`)
		return FRAGMENT_URL.test(url)
			? { problem: null }
			: problem('url-fragment-invalid', `fragment ${shown}`)
	}
	if (slot === 'fragment')
		return problem('url-not-fragment', `${shown} is not a fragment reference`)
	if (/^[\\/]{2}/.test(url))
		return problem('url-protocol-relative', `protocol-relative URL ${shown}`)
	if (!url.startsWith('/')) return problem('url-relative', `relative URL ${shown}`)

	const prefix = ctx.packPrefix
	if (prefix === null || !url.startsWith(prefix)) {
		return problem('url-outside-pack', `${shown} is not inside this pack`)
	}
	const rest = url.slice(prefix.length)
	const hash = rest.indexOf('#')
	const rawPath = hash === -1 ? rest : rest.slice(0, hash)
	const fragment = hash === -1 ? '' : rest.slice(hash)
	if (rawPath.includes('?')) return problem('url-path-invalid', `query string in ${shown}`)
	if (fragment !== '' && (slot === 'link' || !FRAGMENT_URL.test(fragment))) {
		return problem('url-path-invalid', `fragment in ${shown}`)
	}
	const rawProblem = checkPackPath(rawPath)
	if (rawProblem) return { problem: rawProblem }
	let path: string
	try {
		path = decodeURIComponent(rawPath)
	} catch {
		return problem('url-path-invalid', `bad percent escape in ${shown}`)
	}
	const decodedProblem = checkPackPath(path)
	if (decodedProblem) return { problem: decodedProblem }
	if (slot === 'link') {
		const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
		if (!path.startsWith(LINK_PACK_FOLDER) || !LINK_PACK_EXTENSIONS.includes(extension)) {
			return problem(
				'url-pack-link-forbidden',
				`a link may only point to a document in ${LINK_PACK_FOLDER}: ${shown}`,
			)
		}
	}
	return { problem: null, packPath: path }
}

export function checkUrl(raw: string, slot: UrlSlot, ctx: UrlContext): Problem | null {
	return analyseUrl(raw, slot, ctx).problem
}

/**
 * A reference as the manifest writes it: exactly `<prefix><path>`, nothing is normalised, no query, no fragment.
 * Returns the decoded path inside the pack.
 */
export function packPathOfUrl(
	url: string,
	prefix: string,
): { path: string } | { problem: Problem } {
	if (!url.startsWith(prefix)) {
		return {
			problem: {
				rule: 'url-outside-pack',
				detail: `${JSON.stringify(url.slice(0, 80))} is not inside ${prefix}`,
			},
		}
	}
	const rest = url.slice(prefix.length)
	if (/[?#]/.test(rest)) {
		return {
			problem: {
				rule: 'url-path-invalid',
				detail: `query or fragment in ${JSON.stringify(url.slice(0, 80))}`,
			},
		}
	}
	const raw = checkPackPath(rest)
	if (raw) return { problem: raw }
	let path: string
	try {
		path = decodeURIComponent(rest)
	} catch {
		return {
			problem: {
				rule: 'url-path-invalid',
				detail: `bad percent escape in ${JSON.stringify(url.slice(0, 80))}`,
			},
		}
	}
	const decoded = checkPackPath(path)
	return decoded ? { problem: decoded } : { path }
}
