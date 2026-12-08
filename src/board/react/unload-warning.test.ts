// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { warnBeforeUnload } from './unload-warning'

const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))

function unload(): Event {
	const event = new Event('beforeunload', { cancelable: true })
	window.dispatchEvent(event)
	return event
}

describe('warnBeforeUnload', () => {
	it('warnt genau dann, wenn nicht gesendete Änderungen vorliegen', () => {
		let unsent = false
		stops.push(
			warnBeforeUnload(
				() => {},
				() => unsent,
			),
		)
		expect(unload().defaultPrevented).toBe(false)
		unsent = true
		expect(unload().defaultPrevented).toBe(true)
		unsent = false
		expect(unload().defaultPrevented).toBe(false)
	})

	it('schreibt vorher die gedrosselte Texteingabe, damit sie mitzählt', () => {
		let unsent = false
		const flush = vi.fn(() => {
			unsent = true
		})
		stops.push(warnBeforeUnload(flush, () => unsent))
		expect(unload().defaultPrevented).toBe(true)
		expect(flush).toHaveBeenCalledTimes(1)
	})

	it('abgemeldet: keine Warnung mehr', () => {
		const stop = warnBeforeUnload(
			() => {},
			() => true,
		)
		stop()
		expect(unload().defaultPrevented).toBe(false)
	})
})
