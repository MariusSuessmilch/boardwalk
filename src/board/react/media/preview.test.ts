import { describe, expect, it, vi } from 'vitest'
import { ladeVorschau, parseCsv, VORSCHAU_BYTES } from './preview'

describe('parseCsv', () => {
	it('liest Zeilen und erkennt ; als Trenner', () => {
		expect(parseCsv('Name;Ort\nAnna;Köln\nBen;Bonn\n', 8, 6)).toEqual([
			['Name', 'Ort'],
			['Anna', 'Köln'],
			['Ben', 'Bonn'],
		])
	})

	it('Tab und Komma als Trenner, bei Gleichstand ohne Treffer Komma', () => {
		expect(parseCsv('a\tb\tc\n1\t2\t3', 8, 6)).toEqual([
			['a', 'b', 'c'],
			['1', '2', '3'],
		])
		expect(parseCsv('a,b\n1,2', 8, 6)[0]).toEqual(['a', 'b'])
		expect(parseCsv('einzeln\nzwei', 8, 6)).toEqual([['einzeln'], ['zwei']])
	})

	it('Anführungszeichen mit Trenner, "" und Zeilenumbruch in der Zelle', () => {
		const text = 'a;b\n"x;y";"sagt ""hi"""\n"zwei\nzeilen";z\n'
		expect(parseCsv(text, 8, 6)).toEqual([
			['a', 'b'],
			['x;y', 'sagt "hi"'],
			['zwei\nzeilen', 'z'],
		])
	})

	it('Trenner in Anführungszeichen der ersten Zeile zählen nicht, CRLF geht', () => {
		expect(parseCsv('"a;b;c";d,e\r\n1,2\r\n', 8, 6)).toEqual([
			['a;b;c', 'd,e'],
			['1,2'],
		])
	})

	it('begrenzt Zeilen und Spalten', () => {
		const text = Array.from({ length: 20 }, (_, i) => `${i},b,c,d,e,f,g,h`).join('\n')
		const rows = parseCsv(text, 8, 6)
		expect(rows).toHaveLength(8)
		expect(rows[0]).toHaveLength(6)
	})

	it('abgeschnittener Text: die unvollständige letzte Zeile fällt weg', () => {
		expect(parseCsv('a;b\n1;2\n3;', 8, 6, true)).toEqual([
			['a', 'b'],
			['1', '2'],
		])
		expect(parseCsv('a;b\n1;2\n', 8, 6, true)).toEqual([
			['a', 'b'],
			['1', '2'],
		])
	})
})

function antwort(bytes: Uint8Array, stuecke: number, status = 200) {
	let gelesen = 0
	let abgebrochen = false
	const size = Math.ceil(bytes.length / stuecke)
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (gelesen >= bytes.length) return controller.close()
			controller.enqueue(bytes.subarray(gelesen, gelesen + size))
			gelesen += size
		},
		cancel() {
			abgebrochen = true
		},
	})
	return { res: new Response(body, { status }), stand: () => ({ gelesen, abgebrochen }) }
}

describe('ladeVorschau', () => {
	it('fragt mit Range an', async () => {
		const { res } = antwort(new TextEncoder().encode('hallo'), 1, 206)
		const fetchFn = vi.fn(async () => res)
		await expect(ladeVorschau('/board/assets/k/x.txt', fetchFn as never)).resolves.toEqual({
			text: 'hallo',
			abgeschnitten: false,
		})
		const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
		expect(init.headers).toEqual({ Range: 'bytes=0-65535' })
	})

	it('liest nach 65 536 Bytes nicht weiter, auch ohne Range-Antwort', async () => {
		const gross = new Uint8Array(1_000_000).fill(97)
		const { res, stand } = antwort(gross, 100)
		const v = await ladeVorschau('/x.txt', (async () => res) as never)
		expect(v.text).toHaveLength(VORSCHAU_BYTES)
		expect(v.abgeschnitten).toBe(true)
		expect(stand().abgebrochen).toBe(true)
		expect(stand().gelesen).toBeLessThan(200_000)
	})

	it('entfernt ein am Ende abgeschnittenes Zeichen („ä“ halb)', async () => {
		const bytes = new Uint8Array(VORSCHAU_BYTES + 10).fill(97)
		bytes[VORSCHAU_BYTES - 1] = 0xc3 // erstes Byte von „ä“, das zweite wäre beim Byte danach
		bytes[VORSCHAU_BYTES] = 0xa4
		const { res } = antwort(bytes, 3)
		const v = await ladeVorschau('/x.txt', (async () => res) as never)
		expect(v.text).toBe('a'.repeat(VORSCHAU_BYTES - 1))
	})

	it('Fehlerstatus wirft', async () => {
		const fetchFn = async () => new Response('nein', { status: 404 })
		await expect(ladeVorschau('/x.txt', fetchFn as never)).rejects.toThrow()
	})
})
