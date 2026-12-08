/**
 * Import adapters: how one organisation's sources plug into the generic pack builder (`import.ts`).
 *
 * The generic import builds a course from a source folder with a `board.json` and slide folders. Everything that only
 * one organisation's sources need (its table of courses, a trainer guide that comes from some other document, extra
 * frame content from an external tool, videos selected by an external tool, asset folders outside the course folder)
 * is supplied by an adapter: a module whose default export is an `ImportAdapter` (or an array of them).
 *
 * Adapters are found in two ways: `--adapter <file>` on the command line (may be repeated) and the default list in
 * `scripts/board-content/adapters.local.ts` if that file exists (its default export is an adapter or an array of
 * adapters). Without any adapter the import still builds every course that has a `board.json` (see `module.ts`).
 *
 * Every hook is optional. When several adapters are active, the hooks are combined as stated on each hook.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ContentFrame, ContentVerbinder, LeitfadenDatei } from '../../src/board/content/types'
import type { DocDatei } from './docs'
import type { ModulKonfig } from './module'

/** The part of a manifest frame that guide builders need to match guide entries to frames. */
export type FrameKern = Pick<ContentFrame, 'id' | 'miroFrameId' | 'folie' | 'gruppe' | 'lokal'>

/** Result of building a trainer guide. `fehler` makes the import end with exit code 1, `warnungen` are printed. */
export interface LeitfadenErgebnis {
	datei: LeitfadenDatei
	fehler: string[]
	warnungen: string[]
	gelesen: { kapitel: number; artikel: number }
}

/** A folder outside the course folder whose files slides may reference. */
export interface AssetRoot {
	/** Absolute path of the folder. */
	ordner: string
	/** Prefix under `assets/` of the output (`<ziel>/<path inside the folder>`). */
	ziel: string
}

/** Where a course's trainer guide comes from when it is not made of the trainer notes (`leitfaden: 'adapter'`). */
export interface GuideSource {
	/** Name of the guide source in messages, e.g. 'trainer guide source'. */
	label: string
	/** Name of one part of it in messages, e.g. 'chapters'. */
	unit: string
	/** Folder of the guide source, relative to the course's source. It has to exist for a full import. */
	directory: string
	/** Extra line for the usage message when the folder is missing, e.g. how to build it. */
	setupHint?: string
	/** Reads the guide source and builds the guide file for the frames of the manifest. Writes nothing. */
	build(opts: {
		/** Absolute path of `directory`. */
		directory: string
		modul: string
		frames: FrameKern[]
		/** Repository name and commit id of the source, recorded in the guide file. */
		info: { repo: string; commit: string }
		importiertAm: string
	}): LeitfadenErgebnis & {
		/** Text for the console: what was read, e.g. '12 articles from 3 chapters of <path>'. */
		herkunft: string
	}
	/** `--pruefen`: differences between the guide source and the stored guide file; empty means unchanged. */
	check(directory: string, gespeichert: LeitfadenDatei): string[]
	/** Command line that rebuilds the guide, printed when `check` finds differences. */
	importCommand(quelle: string): string
}

export interface MergeContext {
	modul: string
	/** Absolute output folder of the course (`public/board-content/<modul>`), already created. */
	ausgabe: string
	/** URL prefix of the course, e.g. '/board-content/<modul>/'. */
	basisUrl: string
	/** The frames built from the source, with their copy texts. */
	frames: ContentFrame[]
}

export interface MergeResult {
	frames: ContentFrame[]
	/** Extra copy text files to write into the output folder. */
	dateien: DocDatei[]
	/** Connectors between frames for the manifest. */
	verbinder: ContentVerbinder[]
	/** Lines for the import report. */
	hinweise: string[]
	/** Counts of the extra files by origin for the report (`docs`), e.g. `{ external: 3 }`. */
	docsBericht?: Record<string, number>
}

export interface VideosContext {
	/** Absolute path of the source. */
	quelle: string
	konfig: ModulKonfig
	frames: ContentFrame[]
	ausgabe: string
	basisUrl: string
}

export interface VideosResult {
	frames: ContentFrame[]
	/** One line per video that was left out or taken. */
	meldungen: string[]
	/** Names of the videos that were taken. */
	uebernommen: string[]
}

export interface ImportAdapter {
	/** Name for messages. */
	name: string
	/**
	 * Course configurations in addition to the `board.json` files: the fallback table for courses whose source has no
	 * `name`, `order` and `guide` in its `board.json` yet. Keyed by course id; `board.json` fields win. Tables of
	 * several adapters are merged, the first adapter wins for an id.
	 */
	courses?: Record<string, ModulKonfig>
	/**
	 * Guide source for a course with `leitfaden: 'adapter'`. Called once per import, for the course being imported.
	 * The first adapter that returns a source wins.
	 */
	guide?(konfig: ModulKonfig): GuideSource | undefined
	/**
	 * Asset folders outside the course folder (for example a shared logo folder of the source). Called once with the
	 * absolute path of the source; the lists of all adapters are concatenated.
	 */
	assetRoots?(quelle: string): AssetRoot[]
	/**
	 * Extra frame content to merge into the frames built from the source (a full import only), before videos. Called
	 * once; adapters are applied one after the other, each getting the frames of the one before.
	 */
	mergeFrames?(ctx: MergeContext): MergeResult
	/**
	 * Videos for the frames (a full import only), after the merge. Called once; adapters are applied one after the
	 * other. Must not abort for missing videos, report them in `meldungen`.
	 */
	videos?(ctx: VideosContext): Promise<VideosResult>
}

function asList(wert: unknown, ort: string): ImportAdapter[] {
	const liste = Array.isArray(wert) ? wert : [wert]
	for (const a of liste) {
		if (typeof a !== 'object' || a === null || typeof (a as ImportAdapter).name !== 'string') {
			throw new Error(
				`${ort}: the default export must be an adapter ({ name, … }) or an array of adapters`,
			)
		}
	}
	return liste as ImportAdapter[]
}

/** Name of the file with the default adapter list, next to `import.ts`. */
export const DEFAULT_ADAPTERS_FILE = 'adapters.local.ts'

/**
 * Loads the adapters: the default list from `<scriptDir>/adapters.local.ts` if it exists, then every `--adapter <file>`
 * of `argv` in order.
 */
export async function loadAdapters(argv: string[], scriptDir: string): Promise<ImportAdapter[]> {
	const dateien: string[] = []
	const standard = join(scriptDir, DEFAULT_ADAPTERS_FILE)
	if (existsSync(standard)) dateien.push(standard)
	argv.forEach((arg, i) => {
		if (arg === '--adapter') {
			const datei = argv[i + 1]
			if (!datei) throw new Error('--adapter needs a file')
			dateien.push(resolve(datei))
		}
	})
	const adapters: ImportAdapter[] = []
	for (const datei of dateien) {
		if (!existsSync(datei)) throw new Error(`Adapter file not found: ${datei}`)
		const modul = (await import(pathToFileURL(datei).href)) as { default?: unknown }
		adapters.push(...asList(modul.default, datei))
	}
	return adapters
}

/** The course tables of all adapters merged into one (the first adapter wins for an id). */
export function courseTable(adapters: readonly ImportAdapter[]): Record<string, ModulKonfig> {
	const tabelle: Record<string, ModulKonfig> = {}
	for (const a of adapters) {
		for (const [id, konfig] of Object.entries(a.courses ?? {}))
			if (!(id in tabelle)) tabelle[id] = konfig
	}
	return tabelle
}

/** Guide source for a course with `leitfaden: 'adapter'`, or undefined if no adapter knows it. */
export function guideSourceFor(
	adapters: readonly ImportAdapter[],
	konfig: ModulKonfig,
): GuideSource | undefined {
	for (const a of adapters) {
		const quelle = a.guide?.(konfig)
		if (quelle) return quelle
	}
	return undefined
}

export function assetRootsOf(adapters: readonly ImportAdapter[], quelle: string): AssetRoot[] {
	return adapters.flatMap((a) => a.assetRoots?.(quelle) ?? [])
}

/** Applies every `mergeFrames` hook in turn; `null` if no adapter has one. */
export function mergeFramesWith(
	adapters: readonly ImportAdapter[],
	ctx: MergeContext,
): MergeResult | null {
	const hooks = adapters.filter((a) => a.mergeFrames)
	if (!hooks.length) return null
	const gesamt: MergeResult = {
		frames: ctx.frames,
		dateien: [],
		verbinder: [],
		hinweise: [],
		docsBericht: {},
	}
	for (const a of hooks) {
		const r = a.mergeFrames!({ ...ctx, frames: gesamt.frames })
		gesamt.frames = r.frames
		gesamt.dateien.push(...r.dateien)
		gesamt.verbinder.push(...r.verbinder)
		gesamt.hinweise.push(...r.hinweise)
		for (const [art, anzahl] of Object.entries(r.docsBericht ?? {})) {
			gesamt.docsBericht![art] = (gesamt.docsBericht![art] ?? 0) + anzahl
		}
	}
	return gesamt
}

/** Applies every `videos` hook in turn; nothing taken if no adapter has one. */
export async function videosWith(
	adapters: readonly ImportAdapter[],
	ctx: VideosContext,
): Promise<VideosResult> {
	const gesamt: VideosResult = { frames: ctx.frames, meldungen: [], uebernommen: [] }
	for (const a of adapters) {
		if (!a.videos) continue
		const r = await a.videos({ ...ctx, frames: gesamt.frames })
		gesamt.frames = r.frames
		gesamt.meldungen.push(...r.meldungen)
		gesamt.uebernommen.push(...r.uebernommen)
	}
	return gesamt
}
