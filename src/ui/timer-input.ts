export function parseTimerInput(input: string) {
	const trimmed = input.trim()
	if (!trimmed) return 0

	if (trimmed.includes(':')) {
		const [m, s] = trimmed.split(':').map(Number)
		if (Number.isNaN(m) || Number.isNaN(s)) return 0
		return m * 60 + s
	}

	if (!/^\d+$/.test(trimmed)) return 0

	if (trimmed.length === 1) {
		return Number(trimmed) * 60
	}

	const minutes = Number(trimmed.slice(0, -2) || '0')
	const seconds = Number(trimmed.slice(-2))
	if (Number.isNaN(minutes) || Number.isNaN(seconds)) return 0
	return minutes * 60 + seconds
}

export function getTimerEditResult(input: string, source: 'enter' | 'blur') {
	const seconds = parseTimerInput(input)
	if (seconds <= 0) return null
	return {
		seconds,
		start: source === 'enter',
	}
}
