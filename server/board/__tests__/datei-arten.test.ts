import { describe, expect, it } from 'vitest'
import {
	DATEI_ARTEN,
	DATEINAME_MAX_ZEICHEN,
	ENDUNG_FUER_MIME,
	GRUPPEN,
	SPEICHER_ENDUNGEN,
	artFuerEndung,
	artFuerSpeicherEndung,
	bereinigeDateiname,
	downloadName,
	endungAusName,
	endungFuerDatei,
	erlaubteArtenText,
} from '../datei-arten.js'

describe('Tabelle', () => {
	it('hat 27 Endungen, jede einmal', () => {
		expect(DATEI_ARTEN).toHaveLength(27)
		expect(new Set(DATEI_ARTEN.map((a) => a.endung)).size).toBe(27)
	})
	it('Grenzen je Gruppe', () => {
		const mib = 1024 * 1024
		expect(GRUPPEN.bild.grenzeBytes).toBe(20 * mib)
		expect(GRUPPEN.pdf.grenzeBytes).toBe(20 * mib)
		expect(GRUPPEN.video.grenzeBytes).toBe(50 * mib)
		expect(GRUPPEN.text.grenzeBytes).toBe(5 * mib)
		expect(GRUPPEN.office.grenzeBytes).toBe(20 * mib)
	})
	it('Anhang nur für Text und Office, nie text/html oder svg+xml', () => {
		for (const a of DATEI_ARTEN) {
			expect(a.anhang).toBe(a.gruppe === 'text' || a.gruppe === 'office')
			expect(a.contentType).not.toMatch(/html|svg/)
		}
		expect(artFuerEndung('html')?.contentType).toBe('text/plain; charset=utf-8')
		expect(artFuerEndung('docx')?.contentType).toBe('application/octet-stream')
		expect(artFuerEndung('mov')?.contentType).toBe('video/mp4')
	})
	it('jpeg wird als jpg abgelegt', () => {
		expect(artFuerEndung('JPEG')?.speicherEndung).toBe('jpg')
		expect(artFuerSpeicherEndung('jpg')?.endung).toBe('jpg')
		expect(artFuerSpeicherEndung('jpeg')).toBeUndefined()
		expect(SPEICHER_ENDUNGEN).not.toContain('jpeg')
	})
	it('Speicherendungen: längste zuerst', () => {
		for (let i = 1; i < SPEICHER_ENDUNGEN.length; i++) {
			expect(SPEICHER_ENDUNGEN[i - 1].length).toBeGreaterThanOrEqual(SPEICHER_ENDUNGEN[i].length)
		}
		expect(SPEICHER_ENDUNGEN.indexOf('json')).toBeLessThan(SPEICHER_ENDUNGEN.indexOf('js'))
		expect(SPEICHER_ENDUNGEN.indexOf('html')).toBeLessThan(SPEICHER_ENDUNGEN.indexOf('htm'))
	})
	it('MIME-Tabelle', () => {
		expect(ENDUNG_FUER_MIME['image/jpeg']).toBe('jpg')
		expect(Object.keys(ENDUNG_FUER_MIME)).toHaveLength(5)
	})
	it('erlaubteArtenText nennt alle Gruppen', () => {
		expect(erlaubteArtenText()).toContain('Videos (MP4, WebM, MOV)')
		expect(erlaubteArtenText()).toContain('Office (DOCX, XLSX, PPTX)')
	})
})

describe('Endungen', () => {
	it('endungAusName', () => {
		expect(endungAusName('Foto.JPG')).toBe('jpg')
		expect(endungAusName('notiz')).toBeNull()
		expect(endungAusName('a.b.csv')).toBe('csv')
	})
	it('endungFuerDatei: Name vor MIME', () => {
		expect(endungFuerDatei('daten.CSV', 'application/vnd.ms-excel')).toBe('csv')
		expect(endungFuerDatei('skript.ts', 'video/mp2t')).toBe('ts')
		expect(endungFuerDatei('image.png', '')).toBe('png')
		expect(endungFuerDatei('Screenshot', 'image/png')).toBe('png')
		expect(endungFuerDatei('x.bat', 'application/pdf')).toBe('pdf')
		expect(endungFuerDatei('x.bat', 'text/plain')).toBeNull()
		expect(endungFuerDatei('x', 'image/jpeg; charset=x')).toBe('jpg')
	})
})

describe('bereinigeDateiname', () => {
	it('entfernt Pfadteile', () => {
		expect(bereinigeDateiname('../../etc/passwd')).toBe('passwd')
		expect(bereinigeDateiname('C:\\Users\\x\\bericht.docx')).toBe('bericht.docx')
	})
	it('entfernt Steuer- und Bidi-Zeichen', () => {
		expect(bereinigeDateiname('a\u0000b\u202Ec\u0085.txt')).toBe('abc.txt')
	})
	it('ersetzt verbotene Zeichen und normalisiert Leerraum', () => {
		expect(bereinigeDateiname('a<b>:"c"|d?*  e\t\nf.txt')).toBe('a_b___c__d__ e f.txt')
	})
	it('Punkte und Leerzeichen an den Enden weg', () => {
		expect(bereinigeDateiname('  ..name.txt.. ')).toBe('name.txt')
		expect(bereinigeDateiname('...')).toBe('')
	})
	it('kürzt den Stamm und erhält die Endung', () => {
		const lang = 'ä'.repeat(300) + '.xlsx'
		const r = bereinigeDateiname(lang)
		expect(Array.from(r)).toHaveLength(DATEINAME_MAX_ZEICHEN)
		expect(r.endsWith('.xlsx')).toBe(true)
	})
	it('zählt Codepoints', () => {
		const r = bereinigeDateiname('😀'.repeat(200))
		expect(Array.from(r)).toHaveLength(DATEINAME_MAX_ZEICHEN)
	})
})

describe('downloadName', () => {
	it('gleichwertige Endung bleibt', () => {
		expect(downloadName('Foto.JPEG', 'jpg')).toBe('Foto.JPEG')
		expect(downloadName('a.jpg', 'jpg')).toBe('a.jpg')
	})
	it('andere erlaubte Endung wird ersetzt', () => {
		expect(downloadName('foto.png', 'webp')).toBe('foto.webp')
	})
	it('sonst wird angehängt', () => {
		expect(downloadName('notiz', 'txt')).toBe('notiz.txt')
		expect(downloadName('setup.bat', 'txt')).toBe('setup.bat.txt')
	})
	it('leer → Standardname der Gruppe', () => {
		expect(downloadName(undefined, 'png')).toBe('Bild.png')
		expect(downloadName('', 'pdf')).toBe('Dokument.pdf')
		expect(downloadName('///', 'mp4')).toBe('Video.mp4')
		expect(downloadName('..', 'csv')).toBe('Datei.csv')
	})
	it('erzwingt die Endung der Ablage', () => {
		expect(downloadName('rechnung.exe', 'txt')).toBe('rechnung.exe.txt')
		expect(downloadName('rechnung.html', 'txt')).toBe('rechnung.txt')
	})
	it('bleibt innerhalb der Länge', () => {
		const r = downloadName('x'.repeat(300), 'csv')
		expect(Array.from(r).length).toBeLessThanOrEqual(DATEINAME_MAX_ZEICHEN)
		expect(r.endsWith('.csv')).toBe(true)
	})
})
