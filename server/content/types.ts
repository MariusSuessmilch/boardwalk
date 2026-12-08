/** One problem found in content. The checks never repair anything, they only report. */
export interface Finding {
	/** Name of the rule that was violated, stable and readable, for example `element-script`. */
	rule: string
	/** Path of the file inside the pack (or a label such as `manifest.json`). */
	file: string
	/** 1-based line in the file, when known. */
	line?: number
	/** What exactly was found. */
	detail: string
}

export function finding(rule: string, file: string, detail: string, line?: number): Finding {
	return line === undefined ? { rule, file, detail } : { rule, file, line, detail }
}

/** A rule violation before a file is known (paths and URLs). */
export interface Problem {
	rule: string
	detail: string
}
