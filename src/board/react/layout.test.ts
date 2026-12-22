import { describe, expect, it } from 'vitest'
import { fixtureManifest } from './__fixtures__/manifest'
import {
	DOC_GAP,
	DOC_HEIGHT,
	DOC_MAX_SCALE,
	DOC_OFFSET_Y,
	DOC_WIDTH,
	PILL_HEIGHT,
	PILL_INSET,
} from './constants'
import type { ContentFrame, ContentLink, ContentVerbinder } from '../content/types'
import {
	connectorRoute,
	dateiEndung,
	dateiName,
	dateiUnterzeile,
	docCards,
	escapeHtml,
	fitPillText,
	groesseText,
	groupFields,
	gruppenName,
	layoutFrame,
	layoutFrames,
	markdownHtml,
	pillGroups,
	placeConnector,
	placeElement,
	roomAbove,
	sideMidpoint,
	titelNenntGruppe,
	withoutTitleLine,
} from './layout'

const [checkin, erwartung, wand] = fixtureManifest.frames
const s = 3200 / 1200

describe('pillGroups', () => {
	it('Box hat Vorrang, fuss als Reihe unten im Frame, auf ohne Box fällt auf fuss', () => {
		const groups = pillGroups(checkin)
		const box = groups.find((g) => g.kind === 'box')
		expect(box?.box).toEqual({ x: 145, y: 2332, w: 730, h: 51 })
		expect(box?.felder.flat().map((l) => l.label)).toEqual(['Workflow auf GitHub'])
		const fuss = groups.find((g) => g.key === 'fuss')
		expect(fuss?.felder.map((f) => f.map((l) => l.label))).toEqual([
			['Tarife: n8n.io'],
			['Zapier'],
			['n8n Docs'],
		])
		expect(fuss?.box.x).toBeCloseTo(PILL_INSET * s)
		expect(fuss?.box.w).toBeCloseTo(3200 - 2 * PILL_INSET * s)
		expect(fuss?.box.h).toBeCloseTo(PILL_HEIGHT * s)
		expect(fuss!.box.y + fuss!.box.h).toBeCloseTo(2400 - PILL_INSET * s)
	})

	it('unter: Reihe unterhalb der Unterkante, bündig links', () => {
		const [unter] = pillGroups(erwartung)
		expect(unter.key).toBe('unter')
		expect(unter.box.x).toBe(0)
		expect(unter.box.y).toBeCloseTo(2400 + PILL_INSET * s)
		expect(unter.box.w).toBe(3200)
	})

	it('skaliert mit dem Folienmaß (breite Wand)', () => {
		const groups = pillGroups({ ...wand, links: [checkin.links[0]] })
		expect(groups[0].box.h).toBeCloseTo(PILL_HEIGHT * (16000 / 6000))
	})

	it('ohne Links keine Gruppen', () => {
		expect(pillGroups(wand)).toEqual([])
	})
})

describe('Link-Felder', () => {
	const link = (label: string, feld?: string, box?: ContentLink['box']): ContentLink => ({
		url: `https://example.com/${label}`,
		label,
		lage: box ? 'auf' : 'fuss',
		herkunft: 'miro',
		...(box ? { box } : {}),
		...(feld ? { feld } : {}),
	})
	const feldBox = { x: 145, y: 1423, w: 378, h: 51 }

	it('groupFields: gleiche Kennung = ein Feld, Reihenfolge des ersten Auftretens, ohne Kennung je Link ein Feld', () => {
		const links = [link('a', 'f1'), link('b'), link('c', 'f2'), link('d', 'f1'), link('e')]
		expect(groupFields(links).map((f) => f.map((l) => l.label))).toEqual([
			['a', 'd'],
			['b'],
			['c'],
			['e'],
		])
	})

	it('ein Miro-Textfeld mit zwei Links ist eine Box-Pille, Schrift für die Beschriftung mit „ · “', () => {
		const frame = {
			...checkin,
			links: [
				link('Workflow 1', 'f1', feldBox),
				link('n8n Docs', 'f1', feldBox),
				link('Workflow 2', 'f2', { ...feldBox, y: 1560 }),
				link('Fuß A', 'f3'),
				link('Fuß B', 'f3'),
			],
		}
		const groups = pillGroups(frame)
		const boxes = groups.filter((g) => g.kind === 'box')
		expect(boxes.map((g) => g.felder.map((f) => f.map((l) => l.label)))).toEqual([
			[['Workflow 1', 'n8n Docs']],
			[['Workflow 2']],
		])
		expect(boxes[0].box).toEqual(feldBox)
		expect(boxes[0]).toMatchObject(fitPillText('Workflow 1 · n8n Docs', feldBox))
		const fuss = groups.find((g) => g.key === 'fuss')
		expect(fuss?.felder.map((f) => f.map((l) => l.label))).toEqual([['Fuß A', 'Fuß B']])
	})
})

describe('fitPillText', () => {
	it('kurze Beschriftung: eine Zeile, Schrift aus der Boxhöhe', () => {
		expect(fitPillText('Workflow auf GitHub', { x: 0, y: 0, w: 730, h: 51 })).toEqual({
			fontSize: 51 * 0.42,
			lines: 1,
		})
	})

	it('lange URL in hoher Box: mehrere Zeilen statt starker Kürzung', () => {
		const label = 'github.com/example-org-name/primary-modul-n8n-workflows'
		const fit = fitPillText(label, { x: 0, y: 0, w: 522, h: 136 })
		expect(fit.lines).toBe(3)
		expect(fit.fontSize).toBeCloseTo(136 / 4)
	})
})

describe('docCards', () => {
	it('eine Reihe unter der Unterkante, bündig links, vergrößert, solange alle unter die Folie passen', () => {
		const cards = docCards(checkin)
		const w = DOC_WIDTH * DOC_MAX_SCALE
		expect(cards.map((c) => c.box.x)).toEqual([0, w + DOC_GAP])
		expect(cards.every((c) => c.box.y === 2400 + DOC_OFFSET_Y && c.box.w === w)).toBe(true)
		expect(cards[0].doc.titel).toBe('Beispiel-Prompt')
		const row = (n: number) => docCards({ ...checkin, kopiertexte: Array(n).fill(cards[0].doc) })
		expect(row(3).at(-1)!.box.x + row(3)[0].box.w).toBeCloseTo(checkin.w)
		expect(row(9)[0].box).toMatchObject({ w: DOC_WIDTH, h: DOC_HEIGHT })
		expect(row(0)).toEqual([])
	})
})

describe('Datei-Karten: Name und Unterzeile', () => {
	const datei = (dateiname: string | undefined, bytes?: number) => ({
		url: '/board-content/trail/docs/tag01-07-material-1.csv',
		dateiname,
		bytes,
	})

	it('Typ aus der Endung des Dateinamens, Größe in KB (aufgerundet) bzw. MB', () => {
		expect(dateiUnterzeile(datei('kunden.csv', 700))).toBe('CSV-Datei · 1 KB')
		expect(dateiUnterzeile(datei('Bericht 2026.PDF', 1024 * 1024 * 2.25))).toBe(
			'PDF-Datei · 2,3 MB',
		)
		expect(dateiUnterzeile(datei('vorlage.xlsx', 5 * 1024 + 1))).toBe('Excel-Datei · 6 KB')
		expect(dateiUnterzeile(datei('notiz.txt', 0))).toBe('Textdatei · 0 KB')
		expect(dateiUnterzeile(datei('daten.json', 2048))).toBe('JSON-Datei · 2 KB')
		expect(dateiUnterzeile(datei('liesmich.md', 10))).toBe('Markdown-Datei · 1 KB')
		expect(dateiUnterzeile(datei('ohne-endung', 10))).toBe('Datei · 1 KB')
		expect(dateiUnterzeile(datei('kunden.csv'))).toBe('CSV-Datei')
	})

	it('Dateiname aus dem Manifest, sonst der Name in der URL', () => {
		expect(dateiName(datei('kunden.csv'))).toBe('kunden.csv')
		expect(dateiName(datei(undefined))).toBe('tag01-07-material-1.csv')
		expect(dateiUnterzeile(datei(undefined, 1))).toBe('CSV-Datei · 1 KB')
		expect(dateiEndung('Bericht 2026.PDF')).toBe('pdf')
		expect(dateiEndung('.csv')).toBe('')
		expect(groesseText(1024 * 1024)).toBe('1,0 MB')
	})
})

describe('placeElement', () => {
	it('zeigt Rechteck, abgerundetes Rechteck, Kreis und Text; ignoriert Unbekanntes', () => {
		const placed = erwartung.elemente.map(placeElement)
		expect(placed.map((p) => p?.element.form ?? p?.element.art ?? null)).toEqual([
			'round_rectangle',
			'circle',
			'text',
			null,
			null,
			null,
		])
	})

	it('Bild mit src füllt seine Box, ohne src oder Fläche nicht', () => {
		const bild = { art: 'bild' as const, box: { x: 885, y: 975, w: 480, h: 543 }, src: '/qr.jpg' }
		expect(placeElement(bild)?.style).toEqual({ left: 885, top: 975, width: 480, height: 543 })
		expect(placeElement({ ...bild, src: undefined })).toBeNull()
		expect(placeElement({ ...bild, box: { ...bild.box, w: 0 } })).toBeNull()
	})

	it('übersetzt Stil in CSS', () => {
		const pfad = placeElement(erwartung.elemente[0])!
		expect(pfad.style).toMatchObject({
			left: 700,
			top: 3050,
			width: 440,
			height: 100,
			background: '#5db8b5',
			color: '#ffffff',
			fontSize: 28,
			fontWeight: 700,
			borderRadius: 20,
			justifyContent: 'center',
			alignItems: 'center',
		})
		expect(pfad.style.border).toBeUndefined()
		const kreis = placeElement(erwartung.elemente[1])!
		expect(kreis.style.borderRadius).toBe('50%')
		expect(kreis.style.border).toBe('2px dashed #87cdcb')
		const text = placeElement(erwartung.elemente[2])!
		expect(text.style).toMatchObject({ justifyContent: 'flex-start', alignItems: 'flex-start' })
		expect(text.style.background).toBeUndefined()
	})
})

describe('layoutFrame', () => {
	it('Ausdehnung umfasst Frame, Pillen darunter, Karten und Elemente außerhalb (Seite)', () => {
		const a = layoutFrame(checkin)
		expect(a.extent.x).toBe(checkin.x)
		expect(a.extent.y).toBe(checkin.y)
		expect(a.extent.w).toBe(3200)
		expect(a.extent.y + a.extent.h).toBe(
			checkin.y + 2400 + DOC_OFFSET_Y + DOC_HEIGHT * DOC_MAX_SCALE,
		)
		const b = layoutFrame(erwartung)
		expect(b.extent.y + b.extent.h).toBe(erwartung.y + 3050 + 100)
		expect(b.elements).toHaveLength(3)
		expect(layoutFrame(wand).extent).toEqual({ x: wand.x, y: wand.y, w: 16000, h: 5200 })
		expect(a.connectors).toEqual([])
	})

	it('gruppenName: ohne Namen gilt der Schlüssel der Gruppe mit großem Anfangsbuchstaben', () => {
		expect(gruppenName('basics')).toBe('Basics')
		expect(gruppenName('tag01')).toBe('Tag01')
		expect(gruppenName('cowork')).toBe('Cowork')
	})

	it('gruppenName: Anzeigenamen des Moduls (Manifest gruppenNamen) gehen vor', () => {
		const namen = { tour: 'Tour', create: 'Build your own' }
		expect(gruppenName('create', namen)).toBe('Build your own')
		expect(gruppenName('tour', namen)).toBe('Tour')
		expect(gruppenName('basics', namen)).toBe('Basics')
		expect(gruppenName('tag01', { ...namen, tag01: 'Tag 1' })).toBe('Tag 1')
		expect(titelNenntGruppe('Build your own slides', 'create', namen)).toBe(true)
		expect(titelNenntGruppe('Import and check', 'create', namen)).toBe(false)
	})

	it('titelNenntGruppe: ganze Gruppe im Titel, ohne Groß/klein, nicht als Teil einer längeren Zahl', () => {
		const namen = { tag01: 'Tag 1', tag02: 'Tag 2' }
		expect(titelNenntGruppe('Agenda Tag 1', 'tag01', namen)).toBe(true)
		expect(titelNenntGruppe('TAG 2: Erste Schritte mit n8n', 'tag02', namen)).toBe(true)
		expect(titelNenntGruppe('Ergebnis-Wand Tag 1', 'tag01', namen)).toBe(true)
		expect(titelNenntGruppe('Rückblick auf Tag 10', 'tag01', namen)).toBe(false)
		expect(titelNenntGruppe('Agenda', 'tag01', namen)).toBe(false)
		expect(titelNenntGruppe('Cowork einrichten', 'cowork')).toBe(true)
		expect(titelNenntGruppe('Coworking', 'cowork')).toBe(false)
	})
})

describe('roomAbove', () => {
	const at = (id: string, x: number, y: number, w = 3200, h = 2400) => {
		const frame = { ...checkin, id, x, y, w, h }
		return { ...layoutFrame(frame), extent: { x, y, w, h } }
	}

	it('Platz bis zum Inhalt darüber, der den Frame waagrecht überlappt', () => {
		const oben = at('oben', 0, 0)
		const daneben = at('daneben', 5000, 2000)
		const unten = at('unten', 1000, 3000)
		const room = roomAbove([oben, daneben, unten])
		expect(room.get('unten')).toBe(600)
		expect(room.get('oben')).toBe(Infinity)
		expect(room.get('daneben')).toBe(Infinity)
	})

	it('breite Wand: ragt die Zeile darüber bis an die Oberkante, bleibt kein Platz', () => {
		const zeile = at('zeile', 0, 0)
		const wand = at('wand', 2000, 2400, 16000, 5200)
		expect(roomAbove([zeile, wand]).get('wand')).toBe(0)
	})
})

describe('Verbinder', () => {
	const rect = (x: number, y: number) => ({ x, y, w: 3200, h: 2400 })
	// Tag-2-Weiche: Weiche rechts → Übung links (gerade), Weiche unten → Pfad B oben (rechtwinklig)
	const weiche = rect(105800, 74000)
	const email = rect(109300, 74000)
	const html = rect(109300, 77200)
	const ergebnisB = rect(112800, 77200)
	const apiDemo = rect(116300, 74000)

	it('Endpunkt ist die Mitte der Seite', () => {
		expect(sideMidpoint(weiche, 'rechts')).toEqual({ x: 109000, y: 75200 })
		expect(sideMidpoint(weiche, 'unten')).toEqual({ x: 107400, y: 76400 })
		expect(sideMidpoint(email, 'links')).toEqual({ x: 109300, y: 75200 })
		expect(sideMidpoint(html, 'oben')).toEqual({ x: 110900, y: 77200 })
	})

	it('rechtwinklig: unten → oben mit Knick auf halber Höhe, rechts → unten mit einem Knick', () => {
		const a = { x: 0, y: 0 }
		expect(connectorRoute(a, 'unten', { x: 100, y: 200 }, 'oben', 'elbowed')).toEqual([
			a,
			{ x: 0, y: 100 },
			{ x: 100, y: 100 },
			{ x: 100, y: 200 },
		])
		expect(connectorRoute(a, 'rechts', { x: 300, y: -200 }, 'unten', 'elbowed')).toEqual([
			a,
			{ x: 300, y: 0 },
			{ x: 300, y: -200 },
		])
		expect(connectorRoute(a, 'rechts', { x: 300, y: 0 }, 'links', 'straight')).toEqual([
			a,
			{ x: 300, y: 0 },
		])
	})

	it('frame-lokal zum Quell-Frame, Spitze auf der Zielseite, Beschriftung auf halber Länge', () => {
		const v: ContentVerbinder = {
			von: { frameId: 'b', seite: 'rechts' },
			nach: { frameId: 'api', seite: 'unten' },
			label: 'Pfad B · weiter',
			stil: { stroke: '#db73a6', strokeWidth: '4.0', shape: 'elbowed', arrow: 'end' },
		}
		const c = placeConnector(v, ergebnisB, apiDemo, 'v')
		expect(c.color).toBe('#db73a6')
		expect(c.width).toBe(4)
		expect(c.points[0]).toEqual({ x: 3200, y: 1200 })
		expect(c.points[1]).toEqual({ x: 5100, y: 1200 })
		expect(c.head[0]).toEqual({ x: 5100, y: -800 })
		// Linie endet am Ansatz der Spitze (Länge 7 × Strichstärke)
		expect(c.points[2]).toEqual({ x: 5100, y: -800 + 28 })
		// Weg 1900 + 2000, Hälfte 1950 → 50 nach dem Knick
		expect(c.label?.at).toEqual({ x: 5100, y: 1150 })
		expect(c.box.y).toBeLessThanOrEqual(-804)
		expect(c.box.x + c.box.w).toBeGreaterThan(5100)
	})

	it('layoutFrames hängt Verbinder an den Quell-Frame und erweitert dessen Ausdehnung', () => {
		const frame = (id: string, r: { x: number; y: number }): ContentFrame => ({
			...checkin,
			id,
			x: r.x,
			y: r.y,
			links: [],
			kopiertexte: [],
		})
		const frames = [frame('weiche', weiche), frame('email', email), frame('html', html)]
		const layouts = layoutFrames({
			frames,
			verbinder: [
				{ von: { frameId: 'weiche', seite: 'rechts' }, nach: { frameId: 'email', seite: 'links' } },
				{
					von: { frameId: 'weiche', seite: 'unten' },
					nach: { frameId: 'html', seite: 'oben' },
					stil: { shape: 'elbowed' },
				},
				{ von: { frameId: 'weiche', seite: 'unten' }, nach: { frameId: 'fehlt', seite: 'oben' } },
			],
		})
		expect(layouts.map((l) => l.connectors.length)).toEqual([2, 0, 0])
		const [gerade, knick] = layouts[0].connectors
		expect(gerade.points[0]).toEqual({ x: 3200, y: 1200 })
		expect(gerade.head[0]).toEqual({ x: 3500, y: 1200 })
		expect(knick.head[0]).toEqual({ x: 5100, y: 3200 })
		expect(layouts[0].extent.x + layouts[0].extent.w).toBeGreaterThanOrEqual(weiche.x + 5100)
		expect(layouts[0].extent.y + layouts[0].extent.h).toBeGreaterThanOrEqual(weiche.y + 3200)
		expect(layoutFrames({ frames })[0].connectors).toEqual([])
	})
})

describe('Kopiertexte: Titelzeile und Markdown', () => {
	it('lässt die erste Zeile weg, wenn sie nur den Titel wiederholt (# oder **)', () => {
		expect(withoutTitleLine('# Pfad A · Prompt\n\nKopiere alles.', 'Pfad A · Prompt')).toBe(
			'Kopiere alles.',
		)
		expect(withoutTitleLine('\n**Quelle ·  Übung**\n[a](https://a.de)', 'Quelle · Übung')).toBe(
			'[a](https://a.de)',
		)
		const inhalt = '**# AUFGABE** Hilf mir, Claude Desktop zu installieren'
		expect(withoutTitleLine(inhalt, 'AUFGABE Hilf mir, Claude Desktop zu …')).toBe(inhalt)
	})

	it('Überschriften, Absätze mit Zeilenumbruch, fett und kursiv', () => {
		expect(markdownHtml('# Titel\n## Teil\n\nZeile 1\nZeile **fett** und *kursiv*.')).toBe(
			'<h3>Titel</h3>\n<h4>Teil</h4>\n<p>Zeile 1<br>Zeile <strong>fett</strong> und <em>kursiv</em>.</p>',
		)
		expect(markdownHtml('**# AUFGABE** Text')).toBe('<p><strong># AUFGABE</strong> Text</p>')
	})

	it('Unterstriche in Bezeichnern bleiben, _kursiv_ nur an Wortgrenzen', () => {
		expect(markdownHtml('email_text und gesamt_score, {{ $json.email_text }}')).toBe(
			'<p>email_text und gesamt_score, {{ $json.email_text }}</p>',
		)
		expect(markdownHtml('ein _kursives_ Wort')).toBe('<p>ein <em>kursives</em> Wort</p>')
	})

	it('Listen (ungeordnet, nummeriert mit Start) und Zitate', () => {
		expect(markdownHtml('- eins\n- zwei\n\n3. drei\n4. vier\n   weiter\n\n> Zitat\n> Zeile')).toBe(
			'<ul><li>eins</li><li>zwei</li></ul>\n<ol start="3"><li>drei</li><li>vier<br>weiter</li></ol>\n<blockquote>Zitat<br>Zeile</blockquote>',
		)
	})

	it('Links in neuem Tab, nackte Adressen auch; [[ Platzhalter ]] bleiben Text', () => {
		expect(markdownHtml('[n8n **Docs**](https://docs.n8n.io/a_b) und https://x.de/y.')).toBe(
			'<p><a href="https://docs.n8n.io/a_b" target="_blank" rel="noopener noreferrer">n8n <strong>Docs</strong></a> und <a href="https://x.de/y" target="_blank" rel="noopener noreferrer">https://x.de/y</a>.</p>',
		)
		expect(markdownHtml('Ersetze [[ FIRMA ]].')).toBe('<p>Ersetze [[ FIRMA ]].</p>')
	})

	it('escaped HTML: <script> bleibt Text, javascript:-Links werden keine Links', () => {
		expect(markdownHtml('<script>alert("x")</script> & <b>fett</b>')).toBe(
			'<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;fett&lt;/b&gt;</p>',
		)
		const html = markdownHtml('[klick](javascript:alert(1)) [x](https://a.de/"onmouseover="y)')
		expect(html).not.toContain('href="javascript')
		expect(html).not.toContain('"onmouseover')
		expect(html).toContain('href="https://a.de/&quot;onmouseover=&quot;y"')
		expect(markdownHtml('# <img src=x onerror=alert(1)>')).toBe(
			'<h3>&lt;img src=x onerror=alert(1)&gt;</h3>',
		)
		expect(escapeHtml(`<a href='x'>`)).toBe('&lt;a href=&#39;x&#39;&gt;')
	})

	it('Backslash-Escapes bleiben wörtlich', () => {
		expect(markdownHtml('return \\[{ json: { html } }\\] und \\*kein kursiv\\*')).toBe(
			'<p>return [{ json: { html } }] und *kein kursiv*</p>',
		)
	})
})
