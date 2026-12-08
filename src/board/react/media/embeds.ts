/**
 * Eingefügte Links → einbettbare URLs. Unterstützt YouTube (Video, Shorts, Live, youtu.be, Startzeit) und
 * Google Drive (Datei-Links; einbettbar ist nur die `/preview`-Form). Alles andere ergibt `null`.
 */
import {
	artFuerSpeicherEndung,
	SPEICHER_ENDUNGEN,
	type DateiGruppe,
} from '../../../../server/board/datei-arten'

export interface EmbedInfo {
	/** einbettbare URL fürs iframe */
	url: string
	label: string
	/** Breite / Höhe des Players */
	aspect: number
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/
const DRIVE_ID = /^[A-Za-z0-9_-]{10,}$/
const YOUTUBE_HOSTS = new Set([
	'youtube.com',
	'm.youtube.com',
	'music.youtube.com',
	'youtube-nocookie.com',
])

function parseUrl(input: string): URL | null {
	const text = input.trim()
	if (!/^https?:\/\/\S+$/i.test(text)) return null
	try {
		return new URL(text)
	} catch {
		return null
	}
}

/** "90", "90s", "1m30s", "1h2m3s" → Sekunden. */
function parseStart(value: string | null): number | undefined {
	if (!value) return undefined
	if (/^\d+$/.test(value)) return Number(value) || undefined
	const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value)
	if (!m || !value) return undefined
	const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
	return seconds || undefined
}

function youtubeId(url: URL): string | undefined {
	const host = url.hostname.replace(/^www\./, '')
	if (host === 'youtu.be') return url.pathname.split('/')[1]
	if (!YOUTUBE_HOSTS.has(host)) return undefined
	if (url.pathname === '/watch') return url.searchParams.get('v') ?? undefined
	const [, kind, id] = url.pathname.split('/')
	return kind === 'shorts' || kind === 'embed' || kind === 'live' ? id : undefined
}

function driveId(url: URL): string | undefined {
	if (url.hostname !== 'drive.google.com') return undefined
	const file = /^\/file\/d\/([^/]+)/.exec(url.pathname)
	if (file) return file[1]
	if (url.pathname === '/open') return url.searchParams.get('id') ?? undefined
	return undefined
}

export function toEmbed(input: string): EmbedInfo | null {
	const url = parseUrl(input)
	if (!url) return null
	const yt = youtubeId(url)
	if (yt && YOUTUBE_ID.test(yt)) {
		const start = parseStart(url.searchParams.get('t') ?? url.searchParams.get('start'))
		return {
			url: `https://www.youtube.com/embed/${yt}${start ? `?start=${start}` : ''}`,
			label: 'YouTube',
			aspect: 16 / 9,
		}
	}
	const drive = driveId(url)
	if (drive && DRIVE_ID.test(drive)) {
		return {
			url: `https://drive.google.com/file/d/${drive}/preview`,
			label: 'Google Drive',
			aspect: 16 / 9,
		}
	}
	return null
}

/**
 * Nur bekannte Player-URLs werden als iframe geladen (Shapes kommen von allen Teilnehmern): Die URL muss genau
 * die sein, die `toEmbed` aus ihr macht.
 */
export function isAllowedEmbedUrl(url: string): boolean {
	return toEmbed(url)?.url === url
}

/** Pfad eines Board-Assets, wie ihn der Server vergibt (server/board/asset-files.ts, Endungen aus datei-arten.ts). */
const ASSET_PATH = new RegExp(
	`^/board/assets/[A-Za-z0-9_-]+/[0-9a-f]{64}\\.(${SPEICHER_ENDUNGEN.join('|')})$`,
)

/** Alle Gruppen hochladbarer Dateien. */
export const ALLE_GRUPPEN: readonly DateiGruppe[] = ['bild', 'pdf', 'video', 'text', 'office']

export interface AssetSrcOptions {
	/** Eigene Origin (Standard: die der Seite) */
	origin?: string
	/** Object-URLs der eigenen Origin zulassen (Dev ohne Anmeldung, nicht geteilt) */
	allowBlob?: boolean
	/** Erlaubte Gruppen der Datei (aus ihrer Endung); ohne Angabe nur Bilder und PDFs */
	gruppen?: readonly DateiGruppe[]
}

/**
 * Geprüfte Quelle für hochgeladene Dateien (Shapes kommen von allen Teilnehmern): nur eigene Assets derselben Origin
 * ohne Query und Fragment, als normalisierter Pfad, deren Endung zu einer erlaubten Gruppe gehört (ohne `gruppen`
 * Bilder und PDFs); im Dev-Server zusätzlich Object-URLs der eigenen Origin. Alles andere (fremde Origins,
 * `javascript:`, `data:`, Pfade mit `..`) ergibt `null`: Dann geht kein Request raus.
 */
export function safeAssetSrc(
	src: unknown,
	{
		origin = globalThis.location?.origin ?? 'http://localhost',
		allowBlob = import.meta.env.DEV,
		gruppen = ['bild', 'pdf'],
	}: AssetSrcOptions = {},
): string | null {
	const url = resolveUrl(src, origin)
	if (!url) return null
	if (url.protocol === 'blob:') return allowBlob && url.origin === origin ? url.href : null
	if (url.origin !== origin || url.search !== '' || url.hash !== '') return null
	const match = ASSET_PATH.exec(url.pathname)
	if (!match) return null
	const art = artFuerSpeicherEndung(match[1])
	return art && gruppen.includes(art.gruppe) ? url.pathname : null
}

function resolveUrl(src: unknown, base: string): URL | null {
	if (typeof src !== 'string' || src === '') return null
	try {
		return new URL(src, base)
	} catch {
		return null
	}
}
