import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setup } from '../editor/test-utils'
import type { MediaDeps } from './insert'
import { installMediaInput } from './install'

const deps = {
	upload: vi.fn(),
	prepareImage: vi.fn(),
	prepareVideo: vi.fn(),
	notify: vi.fn(),
} as unknown as MediaDeps

function fakeDocument() {
	const target = new EventTarget() as EventTarget & { querySelector: () => null }
	target.querySelector = () => null
	return target as unknown as Document
}

function dragEvent(type: string, types: string[]) {
	const event = new Event(type, { cancelable: true })
	Object.defineProperty(event, 'dataTransfer', {
		value: { types, files: [], items: [], getData: () => '', dropEffect: 'none' },
	})
	return event
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function start(readOnly = false) {
	const { editor } = setup()
	editor.state.readOnly = readOnly
	const doc = fakeDocument()
	const states: boolean[] = []
	const uninstall = installMediaInput(editor, deps, doc, { onDragState: (a) => states.push(a) })
	return { doc, states, uninstall }
}

describe('Ablege-Zustand (onDragState)', () => {
	it('dragenter mit Dateien → an, dragleave → aus', () => {
		const { doc, states } = start()
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		expect(states).toEqual([true])
		doc.dispatchEvent(dragEvent('dragleave', ['Files']))
		expect(states).toEqual([true, false])
	})

	it('verschachtelte dragenter/dragleave (Kindelemente) schalten erst beim letzten Verlassen aus', () => {
		const { doc, states } = start()
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		doc.dispatchEvent(dragEvent('dragleave', ['Files']))
		expect(states).toEqual([true])
		doc.dispatchEvent(dragEvent('dragleave', ['Files']))
		expect(states).toEqual([true, false])
	})

	it('drop und dragend beenden den Zug', () => {
		const { doc, states } = start()
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		doc.dispatchEvent(dragEvent('drop', ['Files']))
		expect(states).toEqual([true, false])
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		doc.dispatchEvent(new Event('dragend'))
		expect(states).toEqual([true, false, true, false])
	})

	it('nur lesend: nie an', () => {
		const { doc, states } = start(true)
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		doc.dispatchEvent(dragEvent('dragover', ['Files']))
		expect(states).toEqual([])
	})

	it('bloße Links (ohne Dateien): kein Rahmen', () => {
		const { doc, states } = start()
		doc.dispatchEvent(dragEvent('dragenter', ['text/uri-list']))
		doc.dispatchEvent(dragEvent('dragover', ['text/uri-list']))
		expect(states).toEqual([])
	})

	it('ohne dragover aus: 600 ms, jedes dragover verlängert', () => {
		const { doc, states } = start()
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		vi.advanceTimersByTime(500)
		doc.dispatchEvent(dragEvent('dragover', ['Files']))
		vi.advanceTimersByTime(500)
		expect(states).toEqual([true])
		vi.advanceTimersByTime(100)
		expect(states).toEqual([true, false])
	})

	it('ohne vorheriges dragenter schaltet dragover mit Dateien ein', () => {
		const { doc, states } = start()
		doc.dispatchEvent(dragEvent('dragover', ['Files']))
		expect(states).toEqual([true])
	})

	it('Aufräumen entfernt die Hörer und beendet den Zug', () => {
		const { doc, states, uninstall } = start()
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		uninstall()
		expect(states).toEqual([true, false])
		doc.dispatchEvent(dragEvent('dragenter', ['Files']))
		expect(states).toEqual([true, false])
	})
})
