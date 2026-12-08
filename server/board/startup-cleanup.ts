/**
 * server/board/startup-cleanup.ts: removes what a stopped process left half done in the data directory of the upload
 * API. Nothing here is data: each file is a temporary copy that a rename would have turned into the real one.
 *
 *   inhalte/.tmp-*                    a version that was being built
 *   guides/*.tmp                      a staff guide that was being written
 *   courses.json.*.tmp                the registry that was being written
 *   drafts/<id>/.state/tmp/*          a file that was being received
 *   drafts/<id>/.state/draft.json.*.tmp   the draft record that was being written
 *
 * Runs once at start, before the server takes requests (so nothing running can lose a file it needs).
 */

import { readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const list = (dir: string): string[] => {
	try {
		return readdirSync(dir)
	} catch {
		return []
	}
}

/** Returns the paths it removed. */
export function removeLeftoverTemporaryFiles(dataDir: string): string[] {
	const removed: string[] = []
	const remove = (file: string) => {
		try {
			rmSync(file, { recursive: true, force: true })
			removed.push(file)
		} catch {
			// not removable now (permissions): it stays, and is tried again at the next start
		}
	}
	for (const name of list(path.join(dataDir, 'inhalte'))) {
		if (name.startsWith('.tmp-')) remove(path.join(dataDir, 'inhalte', name))
	}
	for (const name of list(path.join(dataDir, 'guides'))) {
		if (name.endsWith('.tmp')) remove(path.join(dataDir, 'guides', name))
	}
	for (const name of list(dataDir)) {
		if (/^courses\.json\..+\.tmp$/.test(name)) remove(path.join(dataDir, name))
	}
	for (const id of list(path.join(dataDir, 'drafts'))) {
		const state = path.join(dataDir, 'drafts', id, '.state')
		for (const name of list(path.join(state, 'tmp'))) remove(path.join(state, 'tmp', name))
		for (const name of list(state)) {
			if (/^draft\.json\..+\.tmp$/.test(name)) remove(path.join(state, name))
		}
	}
	return removed
}
