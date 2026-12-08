import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { boardMessageViolation, readBoardMessageHead } from '../limits.js'

/** Hocuspocus-Nachricht: varString Adresse, varUint Typ, bei Sync varUint Untertyp + varUint8Array Update. */
function message(type: number, syncType?: number, payload?: Uint8Array): Uint8Array {
	const varUint = (n: number) => {
		const out: number[] = []
		while (n > 0x7f) {
			out.push((n & 0x7f) | 0x80)
			n = Math.floor(n / 128)
		}
		out.push(n)
		return out
	}
	const address = new TextEncoder().encode('k1/arbeit@0')
	const parts = [...varUint(address.length), ...address, ...varUint(type)]
	if (syncType !== undefined) parts.push(...varUint(syncType))
	if (payload) parts.push(...varUint(payload.length), ...payload)
	return new Uint8Array(parts)
}

const doc = new Y.Doc()
doc.getMap('shapes').set('a', 'x'.repeat(1000))
const update = Y.encodeStateAsUpdate(doc)
const empty = Y.encodeStateAsUpdate(new Y.Doc())

describe('readBoardMessageHead', () => {
	it('liest Typ, Sync-Untertyp und Update-Länge', () => {
		expect(readBoardMessageHead(message(0, 2, update))).toEqual({
			type: 0,
			syncType: 2,
			payloadBytes: update.length,
		})
		expect(readBoardMessageHead(message(4, 1, empty))).toEqual({
			type: 4,
			syncType: 1,
			payloadBytes: 2,
		})
		expect(readBoardMessageHead(message(1))).toEqual({ type: 1 })
		expect(readBoardMessageHead(new Uint8Array([200]))).toBeNull()
	})
})

describe('boardMessageViolation', () => {
	const base = { writable: true, documentBytes: 0, maxUpdateBytes: 500, maxDocumentBytes: 10_000 }

	it('Update über maxUpdateBytes → update-too-large, SyncStep2 darf größer sein', () => {
		expect(boardMessageViolation({ ...base, data: message(0, 2, update) })).toBe('update-too-large')
		expect(boardMessageViolation({ ...base, data: message(1, undefined, update) })).toBe(
			'update-too-large',
		)
		expect(boardMessageViolation({ ...base, data: message(0, 1, update) })).toBeNull()
	})

	it('volles Arbeitsdokument: Änderungen abgelehnt, leerer SyncStep2 (schon abgeglichen) und Leser nicht', () => {
		const full = { ...base, maxUpdateBytes: 1_000_000, documentBytes: 9_900 }
		expect(boardMessageViolation({ ...full, data: message(0, 2, update) })).toBe(
			'document-too-large',
		)
		expect(boardMessageViolation({ ...full, data: message(0, 1, update) })).toBe(
			'document-too-large',
		)
		expect(boardMessageViolation({ ...full, data: message(0, 1, empty) })).toBeNull()
		expect(boardMessageViolation({ ...full, writable: false, data: message(0, 1, update) })).toBe(
			null,
		)
		// Kurs-Dokument: keine Dokument-Obergrenze
		expect(
			boardMessageViolation({ ...full, documentBytes: undefined, data: message(0, 2, update) }),
		).toBeNull()
	})
})
