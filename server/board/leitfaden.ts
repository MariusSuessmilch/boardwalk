/**
 * server/board/leitfaden.ts — Trainer-Leitfaden je Folie, ausgeliefert über GET /board/leitfaden/:modul (routes.ts).
 *
 * Der Content-Import (scripts/board-content/import.ts) schreibt server/board-content/<modul>/leitfaden.json. Die
 * Datei liegt bewusst unter server/: nginx liefert public/ ohne Anmeldung aus, das Sync-Image enthält nur
 * server/ (nicht server/data/, das ist das Volume). Sie ändert sich nur mit einem Deploy; der Store liest sie
 * deshalb einmal und hält sie im Speicher.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentDir } from './content-dir.js'
import { dataDir } from './course-store.js'
import { courses } from './courses.js'

/** server/board-content/ neben diesem Ordner */
export const LEITFADEN_DIR = contentDir()
	? join(contentDir()!, 'server', 'board-content')
	: fileURLToPath(new URL('../board-content/', import.meta.url))

const MODUL = /^[a-z0-9-]{1,40}$/

export class LeitfadenStore {
	private readonly dateien = new Map<string, Buffer>()
	private readonly dir: string

	constructor(dir: string = LEITFADEN_DIR) {
		this.dir = dir
	}

	/** JSON des Moduls (LeitfadenDatei, src/board/content/types.ts) oder `null`, wenn es keinen gibt. */
	get(modul: string): Buffer | null {
		if (!MODUL.test(modul)) return null
		// An uploaded current version brings its own staff guide (guides/<stand>.json, written at publish, never part
		// of the version itself). Read on every request: it is small, and a publish or a switch shows at once.
		const stand = courses().currentVersion(modul)
		if (stand) {
			try {
				return readFileSync(join(dataDir(), 'guides', `${stand}.json`))
			} catch {
				return null
			}
		}
		const geladen = this.dateien.get(modul)
		if (geladen) return geladen
		const datei = join(this.dir, modul, 'leitfaden.json')
		if (!existsSync(datei)) return null
		const inhalt = readFileSync(datei)
		this.dateien.set(modul, inhalt)
		return inhalt
	}
}
