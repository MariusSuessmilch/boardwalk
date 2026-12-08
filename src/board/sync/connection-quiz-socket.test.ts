/**
 * Quiz-Kanal gegen einen Socket-Stellvertreter: Nach dem Schließen durch den Provider (Zustand CLOSING) sind `status`
 * und `isAuthenticated` noch Sekunden gültig, der Provider puffert aber, was man jetzt sendet, und schickt es nach dem
 * Wiederaufbau doch noch. Der Kanal darf dann nichts annehmen.
 */
import * as encoding from 'lib0/encoding'
import { describe, expect, it, vi } from 'vitest'
import { connectBoard } from './connection'

const KEY = 'frame:lokal-quiz-n8n#1'
const LAUF = 'Xy3kP0aQ9bR_'
const HASH = '0a1b2c3d4e5f'

class FakeWS {
	static alle: FakeWS[] = []
	readyState = 0
	binaryType = 'blob'
	identifier?: number
	gesendet: Uint8Array[] = []
	private hoerer = new Map<string, ((e: unknown) => void)[]>()
	url: string
	constructor(url: string) {
		this.url = url
		FakeWS.alle.push(this)
	}
	addEventListener(name: string, fn: (e: unknown) => void) {
		this.hoerer.set(name, [...(this.hoerer.get(name) ?? []), fn])
	}
	removeEventListener(name: string, fn: (e: unknown) => void) {
		this.hoerer.set(
			name,
			(this.hoerer.get(name) ?? []).filter((f) => f !== fn),
		)
	}
	send(d: Uint8Array) {
		this.gesendet.push(d)
	}
	/** Wie im Browser: close() setzt CLOSING, das close-Ereignis kommt erst nach dem Abbau. */
	close() {
		if (this.readyState < 2) this.readyState = 2
	}
	feuer(name: string, e: unknown) {
		for (const f of this.hoerer.get(name) ?? []) f(e)
	}
	oeffne() {
		this.readyState = 1
		this.feuer('open', {})
	}
	empfange(bytes: Uint8Array) {
		this.feuer('message', {
			data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
		})
	}
	schliesse() {
		this.readyState = 3
		this.feuer('close', { code: 1006, reason: '' })
	}
	enthaelt(text: string) {
		const td = new TextDecoder()
		return this.gesendet.some((b) => td.decode(b).includes(text))
	}
}

function authentifiziert(doc: string): Uint8Array {
	const e = encoding.createEncoder()
	encoding.writeVarString(e, doc)
	encoding.writeVarUint(e, 2) // MessageType.Auth
	encoding.writeVarUint(e, 2) // AuthMessageType.Authenticated
	encoding.writeVarString(e, 'readonly')
	return encoding.toUint8Array(e)
}

describe('Quiz-Kanal: Socket im Zustand CLOSING', () => {
	it('antworten liefert null, nichts wird gepuffert oder nach dem Wiederaufbau gesendet', async () => {
		FakeWS.alle = []
		const conn = connectBoard({
			url: 'ws://fake/board-ws',
			token: 't',
			courseId: 'k1',
			WebSocketPolyfill: FakeWS as unknown as typeof WebSocket,
			presence: false,
		})
		try {
			await vi.waitFor(() => expect(FakeWS.alle.length).toBe(1))
			const ws1 = FakeWS.alle[0]!
			ws1.oeffne()
			await new Promise((r) => setTimeout(r, 0))
			ws1.empfange(authentifiziert('k1/kurs'))
			await vi.waitFor(() => expect(conn.quiz.verbunden).toBe(true))

			// Verbindung hängt: der Provider schließt den Socket, Status und Anmeldung gelten noch.
			ws1.close()
			expect(conn.quiz.verbunden).toBe(false)
			const id = conn.quiz.antworten({ quiz: KEY, lauf: LAUF, hash: HASH, frage: 0, antwort: 2 })
			expect(id).toBeNull()
			expect(conn.quiz.ausstehend(KEY)).toBeNull()

			ws1.schliesse()
			await vi.waitFor(() => expect(FakeWS.alle.length).toBe(2), { timeout: 8000 })
			const ws2 = FakeWS.alle[1]!
			ws2.oeffne()
			await new Promise((r) => setTimeout(r, 0))
			ws2.empfange(authentifiziert('k1/kurs'))
			await vi.waitFor(() => expect(conn.quiz.verbunden).toBe(true))
			await new Promise((r) => setTimeout(r, 50))
			expect(ws1.enthaelt('quiz-antwort')).toBe(false)
			expect(ws2.enthaelt('quiz-antwort')).toBe(false)
		} finally {
			conn.destroy()
		}
	}, 15000)
})
