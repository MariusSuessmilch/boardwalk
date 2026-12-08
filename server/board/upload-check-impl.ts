/**
 * server/board/upload-check-impl.ts: the code that runs inside the check worker (upload-check-worker.mjs). It is the
 * only place of the upload API that calls `server/content/`, and it never runs on the event loop of the server.
 */

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { checkPack } from '../content/check-pack.js'
import { checkFragment } from '../content/fragment-check.js'
import {
	checkPackFile,
	classifyPackFile,
	PUBLIC_GUIDE_FILE,
	type PackAllowances,
	type PackFile,
} from '../content/files-check.js'
import { checkPackPath } from '../content/paths.js'
import { finding, type Finding } from '../content/types.js'

export type CheckJob =
	| { op: 'file'; course: string; path: string; tmp: string }
	| { op: 'pack'; course: string; dir: string; files: string[] }

export interface FileCheckResult {
	findings: Finding[]
	/** The serialisation of the checked tree, for slides: this is what is stored. */
	serialized?: string
}
export interface PackCheckResult {
	findings: Finding[]
	/** Pack paths the manifest's address fields and the slides refer to (check-pack.ts). */
	references: string[]
}

/**
 * Before the manifest is known, a single file may be one the manifest could allow (the public guide, a script of an
 * interactive area). The check of the whole pack at publish decides whether the manifest really allows it.
 */
export function lenientAllowances(path: string): PackAllowances {
	return {
		publicGuide: path === PUBLIC_GUIDE_FILE,
		interactiveScripts: new Set(/^interaktiv\/[^/]+\/[^/]+\.js$/.test(path) ? [path] : []),
	}
}

export function checkOneFile(job: Extract<CheckJob, { op: 'file' }>): FileCheckResult {
	const bad = checkPackPath(job.path)
	if (bad) return { findings: [finding(bad.rule, job.path, bad.detail)] }
	const file: PackFile = {
		path: job.path,
		size: statSync(job.tmp).size,
		read: () => readFileSync(job.tmp),
	}
	const allow = lenientAllowances(job.path)
	const result = checkPackFile(file, job.course, allow)
	if (result.findings.length > 0) return { findings: result.findings }
	if (classifyPackFile(job.path, allow) === 'slide') {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(file.read())
		const fragment = checkFragment(text, { file: job.path, course: job.course })
		if (fragment.findings.length > 0) return { findings: fragment.findings }
		return { findings: [], serialized: fragment.serialized }
	}
	return { findings: [] }
}

export function checkWholePack(job: Extract<CheckJob, { op: 'pack' }>): PackCheckResult {
	const files: PackFile[] = job.files.map((path) => {
		const full = join(job.dir, ...path.split('/'))
		return { path, size: statSync(full).size, read: () => readFileSync(full) }
	})
	const { findings, references } = checkPack({ course: job.course, files })
	return { findings, references }
}

export function run(job: CheckJob): FileCheckResult | PackCheckResult {
	return job.op === 'file' ? checkOneFile(job) : checkWholePack(job)
}
