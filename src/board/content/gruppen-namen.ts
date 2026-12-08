import type { BoardContentManifest } from './types'

/**
 * Display names of course groups that an installation supplies for courses that do not name their groups themselves
 * (`gruppenNamen` in the course's `board.json`, carried into the manifest). The file `public/theme/group-names.json`
 * is a JSON object `{ "<group>": "<display name>" }`; without a theme the server answers with `{}` (see
 * `themeDefaults` in `vite.config.ts`). A name in the manifest always wins over a name from this file. A broken file is
 * reported once and counts as empty.
 */
const URL = '/theme/group-names.json'

/** Parses the file; throws a readable message for anything but an object of non-empty strings. */
export function parseInstallationGruppenNamen(raw: unknown): Record<string, string> {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		throw new Error('group-names.json: expected an object')
	}
	const names: Record<string, string> = {}
	for (const [group, name] of Object.entries(raw)) {
		if (typeof name !== 'string' || name.trim() === '' || name.length > 200) {
			throw new Error(`group-names.json, "${group}": expected a name of 1 to 200 characters`)
		}
		names[group] = name
	}
	return names
}

let pending: Promise<Record<string, string>> | null = null

async function lade(): Promise<Record<string, string>> {
	try {
		const res = await fetch(URL)
		if (!res.ok) return {}
		return parseInstallationGruppenNamen(await res.json())
	} catch (error) {
		console.warn(`Ignoring ${URL}: ${error instanceof Error ? error.message : String(error)}`)
		return {}
	}
}

/** Loads the file once per page load. */
export function installationGruppenNamen(): Promise<Record<string, string>> {
	pending ??= lade()
	return pending
}

/** For tests: forget the loaded names. */
export function resetInstallationGruppenNamen(): void {
	pending = null
}

/** The manifest with the installation's names under the names of the course itself; unchanged if there are none. */
export function mitInstallationsNamen(
	manifest: BoardContentManifest,
	namen: Readonly<Record<string, string>>,
): BoardContentManifest {
	if (Object.keys(namen).length === 0) return manifest
	return { ...manifest, gruppenNamen: { ...namen, ...manifest.gruppenNamen } }
}
