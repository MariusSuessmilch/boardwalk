/**
 * server/board/inhalte.ts — Eingefrorener Folienstand eines Moduls (Spec docs/superpowers/specs/2026-11-19-kurs-boards-design.md).
 *
 * Ein Kurs-Board zeigt nicht die jeweils aktuellen Folien, sondern den Stand vom Anlegen. `friereInhalteEin()` holt das
 * Manifest des Moduls (`/board-content/<modul>/manifest.json`), bildet daraus den Stand `<modul>@<12 Hex SHA-256 des
 * Manifests>` und kopiert alle Dateien, auf die Manifest und Folien-HTML unter `/board-content/<modul>/` verweisen
 * (auch Dateien zum Herunterladen unter `docs/`, unverändert), nach
 *
 *   <AUTH_DATA_DIR oder server/data>/inhalte/<stand>/
 *
 * In Manifest und Folien-HTML wird `/board-content/<modul>/` durch `/board/inhalt/<stand>/` ersetzt. Ausgeliefert wird
 * der Ordner über `GET /board/inhalt/:stand/*` (`createInhalteRouter`); sync.ts verlangt davor eine gültige Sitzung
 * (Nutzer oder Gast), wie nginx für /board-content/.
 *
 * Videos einer Folie (`slideVideos[].url`) werden mit eingefroren, wenn die Quelle sie hat; fehlt eine MP4 (sie liegt nicht
 * im Git), zeigt der Stand weiter auf den aktuellen Pfad und das Anlegen gelingt trotzdem.
 *
 * Aktuell bleiben die MP4 (`videos[].video`) und die großen Dateien unter `interaktiv[].dateien`: Sie liegen nicht im Git,
 * fehlen oft und würden jeden Stand um Hunderte MB aufblähen. Der Leitfaden einer Staff-Route wird nicht kopiert; ein öffentlicher (`leitfaden.url`) ist Teil des Pakets und
 * wird wie jede Datei des Manifests eingefroren.
 *
 * Quelle der Dateien: Verzeichnis `public/board-content/` (Dev, Tests) oder HTTP (Produktion: das Sync-Image enthält nur
 * server/). Der Stand-Ordner entsteht vollständig in einem temporären Nachbarordner und wird dann umbenannt.
 */

import { t } from '../language.js'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Router, type Request, type Response } from 'express'
import type { Logger } from 'pino'
import { contentDir } from './content-dir.js'
import { courseStore } from './course-store.js'
import { courses } from './courses.js'
import { INHALT_SECURITY_HEADERS, inhaltContentType, STAND_PATTERN } from './inhalt-types.js'

/** Form eines Stands: `<modul>@<12 Hex>` (Schritt 7 und der Client brauchen dasselbe Muster). */
export const STAND_MUSTER = STAND_PATTERN

/** Marker file of a version published through the upload API (course-version.ts); such a folder is never deleted here. */
export const VERSION_MARKER_FILE = '.version.json'

/** Öffentlicher Pfad eines Stands, mit Schrägstrich am Ende. */
export const standUrl = (stand: string) => `/board/inhalt/${stand}/`

/** Liest eine Datei unter `/board-content/<modul>/<pfad>` (Pfad geprüft, dekodiert, ohne führenden Schrägstrich). */
export interface InhaltQuelle {
	lies(modul: string, pfad: string): Promise<Buffer>
}

/** Quelle aus dem Verzeichnis `public/board-content/` (oder einem anderen Wurzelordner). */
export function verzeichnisQuelle(wurzel: string): InhaltQuelle {
	return {
		async lies(modul, pfad) {
			const modulDir = path.join(wurzel, modul)
			const datei = path.join(modulDir, ...pfad.split('/'))
			const [dirReal, dateiReal] = await Promise.all([realpath(modulDir), realpath(datei)])
			if (!dateiReal.startsWith(dirReal + path.sep)) throw new Error('außerhalb des Moduls')
			return readFile(dateiReal)
		},
	}
}

/** Quelle über HTTP: `<basis>/board-content/<modul>/<pfad>`. */
export function httpQuelle(basis: string, fetchFn: typeof fetch = fetch): InhaltQuelle {
	const wurzel = basis.replace(/\/+$/, '')
	return {
		async lies(modul, pfad) {
			const url = `${wurzel}/board-content/${modul}/${pfad.split('/').map(encodeURIComponent).join('/')}`
			const res = await fetchFn(url)
			if (!res.ok) throw new Error(`HTTP ${res.status} für ${url}`)
			return Buffer.from(await res.arrayBuffer())
		},
	}
}

/** `public/board-content/` im Repo (neben server/) */
const REPO_INHALT_DIR = contentDir()
	? path.join(contentDir()!, 'public', 'board-content')
	: fileURLToPath(new URL('../../public/board-content/', import.meta.url))

/**
 * Standardquelle: `INHALT_BASE_URL` → HTTP; sonst das Verzeichnis `public/board-content` (Dev, Tests), falls es existiert;
 * sonst HTTP auf `http://web:8080`, den internen Port von nginx, der /board-content/ ohne Sitzung ausliefert (Produktion:
 * im Sync-Image fehlt public/; auf Port 80 verlangt nginx eine Sitzung, nginx.conf).
 */
export function standardQuelle(
	env: NodeJS.ProcessEnv = process.env,
	verzeichnis: string = REPO_INHALT_DIR,
): InhaltQuelle {
	if (env.INHALT_BASE_URL) return httpQuelle(env.INHALT_BASE_URL)
	if (existsSync(verzeichnis)) return verzeichnisQuelle(verzeichnis)
	return httpQuelle('http://web:8080')
}

/** Wurzel der Stände: `inhalte/` neben users.json (AUTH_DATA_DIR, sonst server/data/). */
export function inhalteDir(): string {
	const dir = process.env.AUTH_DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url))
	return path.join(dir, 'inhalte')
}

export interface EinfrierOptionen {
	/** Dateiquelle (Default `standardQuelle()`) */
	quelle?: InhaltQuelle
	/** Wurzel der Stände (Default `inhalteDir()`) */
	dir?: string
}

export class InhaltFehler extends Error {}

/**
 * Entfernt einen eingefrorenen Folienstand, wenn ihn kein Board mehr braucht (`benutzt`). Vorlagen brauchen keinen
 * Stand (sie zeigen die aktuellen Folien aus `/board-content/`). Gibt zurück, ob der Ordner entfernt wurde.
 */
export async function entferneStandWennUnbenutzt(
	stand: string,
	benutzt: (stand: string) => boolean,
	dir: string = inhalteDir(),
): Promise<boolean> {
	if (!STAND_MUSTER.test(stand) || benutzt(stand)) return false
	// a version listed in the registry of uploaded courses is never removed, whoever uses it
	if (courseStore().isVersion(stand)) return false
	const ziel = path.join(dir, stand)
	if (!existsSync(ziel)) return false
	// a folder with the marker was published through the API: whatever the registry says (it may have been lost), keep it
	if (existsSync(path.join(ziel, VERSION_MARKER_FILE))) return false
	await rm(ziel, { recursive: true, force: true })
	return true
}

/**
 * Prüft einen Verweis unter `/board-content/<modul>/`: schneidet Query und Fragment ab, dekodiert und liefert den
 * relativen Pfad (mit `/`). Wirft bei `..`, Backslash, NUL, kodiertem Schrägstrich, leeren Segmenten.
 */
function relPfad(roh: string): string {
	const ohne = roh.replace(/[?#].*$/s, '')
	if (/%(?:2f|5c|00)/i.test(ohne)) throw new InhaltFehler(`Unzulässiger Pfad: ${roh}`)
	let pfad: string
	try {
		pfad = decodeURIComponent(ohne)
	} catch {
		throw new InhaltFehler(`Unzulässiger Pfad: ${roh}`)
	}
	if (!pfad || pfad.includes('\0') || pfad.includes('\\') || pfad.startsWith('/')) {
		throw new InhaltFehler(`Unzulässiger Pfad: ${roh}`)
	}
	for (const teil of pfad.split('/')) {
		if (teil === '' || teil === '.' || teil === '..')
			throw new InhaltFehler(`Unzulässiger Pfad: ${roh}`)
	}
	return pfad
}

const maskiere = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Alle Strings eines JSON-Werts, die mit `praefix` beginnen; `ausnahmen` bleiben außen vor. */
function sammle(wert: unknown, praefix: string, ausnahmen: Set<string>, ziel: Set<string>) {
	if (typeof wert === 'string') {
		if (wert.startsWith(praefix) && !ausnahmen.has(wert)) ziel.add(wert.slice(praefix.length))
	} else if (Array.isArray(wert)) {
		for (const w of wert) sammle(w, praefix, ausnahmen, ziel)
	} else if (wert && typeof wert === 'object') {
		for (const w of Object.values(wert)) sammle(w, praefix, ausnahmen, ziel)
	}
}

function ersetze(wert: unknown, praefix: string, neu: string, ausnahmen: Set<string>): unknown {
	if (typeof wert === 'string') {
		return ausnahmen.has(wert) ? wert : wert.replaceAll(praefix, neu)
	}
	if (Array.isArray(wert)) return wert.map((w) => ersetze(w, praefix, neu, ausnahmen))
	if (wert && typeof wert === 'object') {
		return Object.fromEntries(
			Object.entries(wert).map(([k, w]) => [k, ersetze(w, praefix, neu, ausnahmen)]),
		)
	}
	return wert
}

/** Ausnahmen: MP4 und große Interaktiv-Dateien (nicht im Git) zeigen weiter auf den aktuellen Stand. */
function ausnahmenAusManifest(manifest: unknown): Set<string> {
	const aus = new Set<string>()
	const frames = (manifest as { frames?: unknown }).frames
	if (!Array.isArray(frames)) return aus
	for (const f of frames as Record<string, unknown>[]) {
		for (const v of (f.slideVideos as { url?: unknown }[] | undefined) ?? []) {
			if (typeof v.url === 'string') aus.add(v.url)
		}
		for (const v of (f.videos as { video?: unknown }[] | undefined) ?? []) {
			if (typeof v.video === 'string') aus.add(v.video)
		}
		for (const i of (f.interaktiv as { dateien?: { url?: unknown }[] }[] | undefined) ?? []) {
			for (const d of i.dateien ?? []) if (typeof d.url === 'string') aus.add(d.url)
		}
	}
	return aus
}

/** Adressen der Videos auf den Folien, jede einmal. */
function videoUrls(manifest: unknown, praefix: string): Set<string> {
	const frames = (manifest as { frames?: { slideVideos?: { url?: unknown }[] }[] }).frames ?? []
	return new Set(
		frames
			.flatMap((f) => f.slideVideos ?? [])
			.map((v) => v.url)
			.filter((url): url is string => typeof url === 'string' && url.startsWith(praefix)),
	)
}

async function mitLimit<T>(liste: T[], n: number, fn: (x: T) => Promise<void>) {
	let i = 0
	const arbeiter = Array.from({ length: Math.min(n, liste.length) }, async () => {
		while (i < liste.length) await fn(liste[i++])
	})
	await Promise.all(arbeiter)
}

/**
 * Friert das Modul ein und gibt den Stand zurück. Existiert der Ordner des Stands schon, passiert nichts (mehrere
 * Boards teilen ihn). Wirft `InhaltFehler`/`Error`, ohne Stand-Ordner oder Temp-Rest zu hinterlassen.
 */
export async function friereInhalteEin(
	modul: string,
	optionen: EinfrierOptionen = {},
): Promise<string> {
	if (!courses().has(modul)) {
		throw new InhaltFehler(`Unbekanntes Modul: ${modul}`)
	}
	const wurzel = optionen.dir ?? inhalteDir()
	// An uploaded current version is already immutable and in place: a new course board records it, nothing is copied.
	const aktuell = courses().currentVersion(modul)
	if (aktuell) {
		if (!existsSync(path.join(wurzel, aktuell))) {
			throw new InhaltFehler(`Die aktuelle Fassung von ${modul} fehlt auf dem Server: ${aktuell}`)
		}
		return aktuell
	}
	const quelle = optionen.quelle ?? standardQuelle()
	const praefix = `/board-content/${modul}/`

	const manifestBytes = await quelle.lies(modul, 'manifest.json')
	const stand = `${modul}@${createHash('sha256').update(manifestBytes).digest('hex').slice(0, 12)}`
	const ziel = path.join(wurzel, stand)
	if (existsSync(ziel)) return stand

	let manifest: unknown
	try {
		manifest = JSON.parse(manifestBytes.toString('utf8'))
	} catch {
		throw new InhaltFehler(`Manifest von ${modul} ist kein gültiges JSON`)
	}
	const neuPraefix = standUrl(stand)
	const ausnahmen = ausnahmenAusManifest(manifest)

	// 1. Verweise des Manifests, 2. Verweise der Folien-HTML (nur dort, nicht in Interaktiv-Seiten)
	const roh = new Set<string>()
	sammle(manifest, praefix, ausnahmen, roh)
	const htmlPfade = new Set<string>()
	for (const f of (manifest as { frames?: { slide?: { html?: unknown } }[] }).frames ?? []) {
		const h = f.slide?.html
		if (typeof h === 'string' && h.startsWith(praefix) && !ausnahmen.has(h)) {
			htmlPfade.add(relPfad(h.slice(praefix.length)))
		}
	}

	const dateien = new Map<string, Buffer>()
	const holen = async (rel: string) => {
		if (dateien.has(rel)) return
		try {
			dateien.set(rel, await quelle.lies(modul, rel))
		} catch (err) {
			throw new InhaltFehler(
				`Datei fehlt oder ist nicht lesbar: ${praefix}${rel} (${err instanceof Error ? err.message : String(err)})`,
			)
		}
	}

	const manifestPfade = [...roh].map(relPfad)
	await mitLimit([...new Set(manifestPfade)], 8, holen)

	const verweis = new RegExp(`${maskiere(praefix)}[^"'\\s)<>\\\\]+`, 'g')
	const htmlText = new Map<string, string>()
	await mitLimit([...htmlPfade], 8, async (rel) => {
		await holen(rel)
		const text = dateien.get(rel)!.toString('utf8')
		const refs = new Set<string>()
		for (const m of text.matchAll(verweis)) {
			if (!ausnahmen.has(m[0])) refs.add(relPfad(m[0].slice(praefix.length)))
		}
		await mitLimit([...refs], 8, holen)
		htmlText.set(
			rel,
			text.replace(verweis, (m) => (ausnahmen.has(m) ? m : neuPraefix + m.slice(praefix.length))),
		)
	})

	await mkdir(wurzel, { recursive: true })
	const temp = path.join(wurzel, `.tmp-${randomBytes(6).toString('hex')}`)
	try {
		await mkdir(temp)
		// Videos der Folien einzeln und nacheinander: je bis zu 50 MB, nie alle zugleich im Speicher
		for (const url of videoUrls(manifest, praefix)) {
			const rel = relPfad(url.slice(praefix.length))
			const inhalt = await quelle.lies(modul, rel).catch(() => null)
			if (!inhalt) continue
			const datei = path.join(temp, ...rel.split('/'))
			await mkdir(path.dirname(datei), { recursive: true })
			await writeFile(datei, inhalt)
			ausnahmen.delete(url)
		}
		const neuesManifest = ersetze(manifest, praefix, neuPraefix, ausnahmen)
		await writeFile(path.join(temp, 'manifest.json'), JSON.stringify(neuesManifest))
		for (const [rel, inhalt] of dateien) {
			const text = htmlText.get(rel)
			const datei = path.join(temp, ...rel.split('/'))
			await mkdir(path.dirname(datei), { recursive: true })
			await writeFile(datei, text === undefined ? inhalt : text)
		}
		try {
			await rename(temp, ziel)
		} catch (err) {
			// Ein gleichzeitiger zweiter Lauf war schneller: gleicher Inhalt, also Erfolg.
			if (!existsSync(ziel)) throw err
		}
	} finally {
		await rm(temp, { recursive: true, force: true })
	}
	return stand
}

export interface InhalteRouterOptions {
	/** Wurzel der Stände (Default `inhalteDir()`, bei jeder Anfrage ermittelt) */
	dir?: string
	logger?: Logger
}

/**
 * `GET /board/inhalt/:stand/*` — unveränderlich. Die Anmeldung prüft sync.ts davor (authMiddleware); deshalb `private`:
 * kein geteilter Cache darf eine Datei an jemanden ohne Sitzung ausliefern.
 */
export function createInhalteRouter(options: InhalteRouterOptions = {}): Router {
	const router = Router()

	router.get('/board/inhalt/:stand/*pfad', async (req: Request, res: Response) => {
		res.set(INHALT_SECURITY_HEADERS) // every answer, errors too
		const nichtGefunden = () => {
			res.status(404).json({ error: t('Not found', 'Nicht gefunden') })
		}
		try {
			const stand = String(req.params.stand)
			const teile = req.params.pfad as unknown as string[] | string
			const segmente = Array.isArray(teile) ? teile : [teile]
			if (!STAND_MUSTER.test(stand) || segmente.length === 0) return nichtGefunden()
			for (const s of segmente) {
				if (!s || s === '.' || s === '..' || /[\\/\0]/.test(s)) return nichtGefunden()
			}
			// the marker of a published version is the server's bookkeeping, not content
			if (segmente.length === 1 && segmente[0] === VERSION_MARKER_FILE) return nichtGefunden()
			const wurzel = options.dir ?? inhalteDir()
			if (!existsSync(path.join(wurzel, stand))) return nichtGefunden()
			const standReal = await realpath(path.join(wurzel, stand))
			let dateiReal: string
			try {
				dateiReal = await realpath(path.join(standReal, ...segmente))
			} catch {
				return nichtGefunden()
			}
			if (!dateiReal.startsWith(standReal + path.sep)) return nichtGefunden()
			if (!(await stat(dateiReal)).isFile()) return nichtGefunden()

			res.set({
				...INHALT_SECURITY_HEADERS,
				'Content-Type': inhaltContentType(path.extname(dateiReal)),
				'Cache-Control': 'private, max-age=31536000, immutable',
			})
			res.sendFile(
				dateiReal,
				{ cacheControl: false, lastModified: false, dotfiles: 'allow' },
				(err) => {
					if (err && !res.headersSent) nichtGefunden()
				},
			)
		} catch (err) {
			;(req.log ?? options.logger)?.error({ err }, 'Inhalt-Stand: Auslieferung fehlgeschlagen')
			if (!res.headersSent) res.status(500).json({ error: t('Error', 'Fehler') })
		}
	})

	return router
}
