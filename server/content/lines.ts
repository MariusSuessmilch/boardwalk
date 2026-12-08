/**
 * Line numbers from a prefix table: the table of line starts is built once (linear) and every lookup is a binary
 * search. Never rescan the text from its start for a finding: a hostile file with many findings would make that
 * quadratic.
 */
export function makeLineAt(text: string, firstLine = 1): (offset: number) => number {
	let starts: number[] | undefined
	return (offset) => {
		if (starts === undefined) {
			starts = [0]
			for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
		}
		let low = 0
		let high = starts.length - 1
		while (low < high) {
			const middle = (low + high + 1) >> 1
			if (starts[middle] <= offset) low = middle
			else high = middle - 1
		}
		return firstLine + low
	}
}
