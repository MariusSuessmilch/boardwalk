import { describe, expect, it } from 'vitest'
import { kopfPasst, sniffAssetType, textPruefer } from '../asset-inhalt.js'
import { artFuerEndung } from '../datei-arten.js'

const art = (e: string) => {
	const a = artFuerEndung(e)
	if (!a) throw new Error(e)
	return a
}
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')])
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])

describe('kopfPasst', () => {
	it('Bild und PDF wie sniffAssetType', () => {
		expect(sniffAssetType(PNG)).toBe('image/png')
		expect(kopfPasst(art('png'), PNG)).toBe(true)
		expect(kopfPasst(art('jpg'), PNG)).toBe(false)
		expect(kopfPasst(art('jpeg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true)
		expect(kopfPasst(art('gif'), Buffer.from('GIF89a....'))).toBe(true)
		expect(kopfPasst(art('webp'), Buffer.from('RIFF....WEBPVP8 '))).toBe(true)
		expect(kopfPasst(art('pdf'), Buffer.from('%PDF-1.7'))).toBe(true)
		expect(kopfPasst(art('png'), Buffer.from('<svg xmlns='))).toBe(false)
		expect(kopfPasst(art('pdf'), PNG)).toBe(false)
	})
	it('Video: ftyp für mp4 und mov, EBML für webm', () => {
		expect(kopfPasst(art('mp4'), mp4)).toBe(true)
		expect(kopfPasst(art('mov'), mp4)).toBe(true)
		expect(kopfPasst(art('webm'), WEBM)).toBe(true)
		expect(kopfPasst(art('webm'), mp4)).toBe(false)
		expect(kopfPasst(art('mp4'), WEBM)).toBe(false)
		expect(kopfPasst(art('mp4'), Buffer.from('ftyp'))).toBe(false)
	})
	it('MOV: auch moov, mdat, wide und free an Byte 4 bis 8; mp4 bleibt bei ftyp', () => {
		const box = (name: string) =>
			Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`${name}rest-des-films`)])
		for (const name of ['ftyp', 'moov', 'mdat', 'wide', 'free']) {
			expect(kopfPasst(art('mov'), box(name))).toBe(true)
		}
		for (const name of ['moov', 'mdat', 'wide', 'free']) {
			expect(kopfPasst(art('mp4'), box(name))).toBe(false)
		}
		expect(kopfPasst(art('mp4'), box('ftyp'))).toBe(true)
		expect(kopfPasst(art('mov'), box('abcd'))).toBe(false)
	})
	it('Office: ZIP-Kopf', () => {
		for (const e of ['docx', 'xlsx', 'pptx']) {
			expect(kopfPasst(art(e), ZIP)).toBe(true)
			expect(kopfPasst(art(e), PNG)).toBe(false)
		}
		expect(kopfPasst(art('docx'), Buffer.from('PK'))).toBe(false)
	})
	it('Text hat keine Kopfprüfung', () => {
		expect(kopfPasst(art('txt'), Buffer.from('hallo'))).toBe(false)
	})
})

describe('textPruefer', () => {
	const pruefe = (...stuecke: Array<Buffer | string>) => {
		const p = textPruefer()
		for (const s of stuecke) if (!p.update(Buffer.from(s))) return false
		return p.ende()
	}
	it('nimmt UTF-8 an, auch leere Stücke und BOM', () => {
		expect(pruefe('Grüße, 😀\n')).toBe(true)
		expect(pruefe(Buffer.from([0xef, 0xbb, 0xbf]), 'a,b\n1,2')).toBe(true)
		expect(pruefe('')).toBe(true)
	})
	it('lehnt NUL ab', () => {
		expect(pruefe('ab\u0000cd')).toBe(false)
	})
	it('lehnt ungültiges UTF-8 ab', () => {
		expect(pruefe(Buffer.from([0xff, 0xfe, 0x41]))).toBe(false)
		expect(pruefe(Buffer.from([0xc3, 0x28]))).toBe(false)
	})
	it('Zeichen über Stückgrenzen sind gültig', () => {
		const euro = Buffer.from('€')
		expect(pruefe(euro.subarray(0, 1), euro.subarray(1, 2), euro.subarray(2))).toBe(true)
	})
	it('abgeschnittene Zeichenfolge am Ende ist ungültig', () => {
		const euro = Buffer.from('€')
		expect(pruefe('ab', euro.subarray(0, 2))).toBe(false)
	})
	it('bleibt nach einem Fehler false', () => {
		const p = textPruefer()
		expect(p.update(Buffer.from([0]))).toBe(false)
		expect(p.update(Buffer.from('ok'))).toBe(false)
		expect(p.ende()).toBe(false)
	})
})
