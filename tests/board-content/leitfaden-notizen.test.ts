import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
	baueLeitfadenAusNotizen,
	inlineHtml,
	leseNotiz,
	NOTIZ,
	nummerVon,
	pruefeNotizen,
} from '../../scripts/board-content/leitfaden-notizen'
import { allowlistVerstoesse } from '../../server/content/guide-allowlist'

const NOTIZ_TEXT = `---
depth: deep
duration: 12min
---

# Was tief unterrichten

- **Modell-Wahl ist Pflicht.** Erst dann \`claude\` starten.
- Warum das wichtig ist:
  - Opus kostet mehr.
  - Sonnet reicht <meistens>.

# Häufige Fragen

- "Wo ist unten rechts?" → Statuszeile.
- Ablauf:
  1. **Durchlauf 1** — ohne Kontext.
  2. Vergleichen.

Ein Absatz
über zwei Zeilen.
`

const tmp: string[] = []
afterEach(() => {
	for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

function modulOrdner(notizen: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), 'notizen-'))
	tmp.push(dir)
	for (const [folie, text] of Object.entries(notizen)) {
		mkdirSync(join(dir, folie), { recursive: true })
		writeFileSync(join(dir, folie, NOTIZ), text)
	}
	return dir
}

const frame = (folie: string, extra: { lokal?: true } = {}) => ({
	id: `frame:${folie.replace('/', '-')}`,
	folie,
	gruppe: folie.split('/')[0],
	titel: `Titel ${folie}`,
	...extra,
})

const QUELLE = {
	repo: 'boardwalk',
	commit: 'abc',
	handbuch: 'content-quellen/second',
	importiertAm: '2026-10-16T00:00:00Z',
}

describe('leseNotiz (Trainer-Notiz → Leitfaden)', () => {
	it('macht aus depth und duration die Angaben Dauer und Tiefe', () => {
		const { notiz, fehler } = leseNotiz(NOTIZ_TEXT, 'x.md')
		expect(fehler).toEqual([])
		expect(notiz!.angaben).toEqual([
			{ label: 'Dauer', wert: '12 Min.', vorschlag: false },
			{ label: 'Tiefe', wert: 'tief', vorschlag: false },
		])
		expect(leseNotiz('---\ndepth: mention\nduration: 3min\n---\n', 'y.md').notiz!.angaben).toEqual([
			{ label: 'Dauer', wert: '3 Min.', vorschlag: false },
			{ label: 'Tiefe', wert: 'nur erwähnen', vorschlag: false },
		])
	})

	it('setzt Überschriften, Listen mit Unterliste und Absätze, escaped Text', () => {
		const { notiz } = leseNotiz(NOTIZ_TEXT, 'x.md')
		expect(notiz!.html).toBe(
			[
				'<h3>Was tief unterrichten</h3>',
				'<ul><li><strong>Modell-Wahl ist Pflicht.</strong> Erst dann <code>claude</code> starten.</li>' +
					'<li>Warum das wichtig ist:<ul><li>Opus kostet mehr.</li><li>Sonnet reicht &lt;meistens&gt;.</li></ul></li></ul>',
				'<h3>Häufige Fragen</h3>',
				'<ul><li>&quot;Wo ist unten rechts?&quot; → Statuszeile.</li>' +
					'<li>Ablauf:<ol><li><strong>Durchlauf 1</strong> — ohne Kontext.</li><li>Vergleichen.</li></ol></li></ul>',
				'<p>Ein Absatz über zwei Zeilen.</p>',
			].join('\n'),
		)
		expect(allowlistVerstoesse(notiz!.html)).toEqual([])
	})

	it('Fett darf Code umschließen, Code bleibt wörtlich', () => {
		const fehler: string[] = []
		expect(inlineHtml('**`/context`-Befehl**: a **b** `**x**`', 'z', fehler)).toBe(
			'<strong><code>/context</code>-Befehl</strong>: a <strong>b</strong> <code>**x**</code>',
		)
		expect(fehler).toEqual([])
	})

	it('meldet fehlendes Frontmatter, falsche Angaben, offene Markierungen und tiefe Einrückung', () => {
		expect(leseNotiz('# Ohne Kopf\n', 'a.md').fehler).toEqual([
			'a.md: Frontmatter (depth, duration) fehlt',
		])
		const { fehler } = leseNotiz(
			'---\ndepth: sehr\nduration: lang\n---\n- **offen\n- `x\n    - zu tief\n',
			'b.md',
		)
		expect(fehler).toEqual([
			'b.md: duration „lang“ ist keine Dauer wie 12min',
			'b.md: depth „sehr“ (erlaubt: deep, medium, mention)',
			'b.md:1: ** ohne Gegenstück („**offen“)',
			'b.md:2: Backtick ohne Gegenstück („`x“)',
			'b.md:3: eingerückte Zeile wird nicht unterstützt („- zu tief“)',
		])
	})
})

describe('nummerVon', () => {
	it('liest die Nummer am Anfang des Ordnernamens', () => {
		expect(nummerVon('tag01/05-tech-check')).toBe('5')
		expect(nummerVon('tag02/22-metapher')).toBe('22')
		expect(nummerVon('tag01/ohne')).toBe('')
	})
})

describe('baueLeitfadenAusNotizen', () => {
	it('ordnet die Notizen den Frames zu, in Frame-Reihenfolge, mit Prüfsumme je Notiz', () => {
		const dir = modulOrdner({ 'tag01/01-cover': NOTIZ_TEXT, 'tag02/03-hooks': NOTIZ_TEXT })
		const r = baueLeitfadenAusNotizen({
			modulOrdner: dir,
			modul: 'second',
			frames: [
				frame('tag01/01-cover'),
				frame('tag01/31-loesung-01'),
				frame('tag01/99-lokal', { lokal: true }),
				frame('tag02/03-hooks'),
			],
			ohneLeitfaden: new Set(['tag01/31-loesung-01']),
			quelle: QUELLE,
		})
		expect(r.fehler).toEqual([])
		expect(r.datei.version).toBe(2)
		expect(r.datei.modul).toBe('second')
		expect(r.datei.folien.map((f) => [f.frameId, f.nr, f.titel, f.format])).toEqual([
			['frame:tag01-01-cover', '1', 'Titel tag01/01-cover', ''],
			['frame:tag02-03-hooks', '3', 'Titel tag02/03-hooks', ''],
		])
		expect(Object.keys(r.datei.quelle.dateien)).toEqual([
			'tag01/01-cover/leitfaden.md',
			'tag02/03-hooks/leitfaden.md',
		])
		for (const h of Object.values(r.datei.quelle.dateien)) expect(h).toMatch(/^[0-9a-f]{64}$/)
		expect(r.gelesen).toEqual({ kapitel: 2, artikel: 2 })
		expect(r.datei.folien.every((f) => f.gruppenName === undefined)).toBe(true)
	})

	it('übernimmt Anzeigenamen der Gruppen (gruppenNamen des Manifests) je Folie', () => {
		const dir = modulOrdner({ 'tag01/01-cover': NOTIZ_TEXT, 'tag02/03-hooks': NOTIZ_TEXT })
		const r = baueLeitfadenAusNotizen({
			modulOrdner: dir,
			modul: 'demo',
			frames: [frame('tag01/01-cover'), frame('tag02/03-hooks')],
			ohneLeitfaden: new Set(),
			quelle: QUELLE,
			gruppenNamen: { tag01: 'Tour' },
		})
		expect(r.datei.folien.map((f) => [f.gruppe, f.gruppenName])).toEqual([
			['tag01', 'Tour'],
			['tag02', undefined],
		])
	})

	it('ein Frame ohne Notiz ist ein Fehler, außer er ist als „ohne Leitfaden“ markiert', () => {
		const dir = modulOrdner({ 'tag01/31-loesung-01': NOTIZ_TEXT })
		const r = baueLeitfadenAusNotizen({
			modulOrdner: dir,
			modul: 'm',
			frames: [frame('tag01/02-fehlt'), frame('tag01/31-loesung-01')],
			ohneLeitfaden: new Set(['tag01/31-loesung-01']),
			quelle: QUELLE,
		})
		expect(r.fehler).toEqual([
			'Kein Leitfaden für tag01/02-fehlt (tag01/02-fehlt/leitfaden.md fehlt)',
		])
		expect(r.warnungen).toEqual([
			'tag01/31-loesung-01/leitfaden.md: Frame ist als „ohne Leitfaden“ markiert, Notiz wird übernommen',
		])
	})
})

describe('pruefeNotizen', () => {
	it('meldet geänderte, neue und fehlende Notizen', () => {
		const dir = modulOrdner({ 'tag01/01-a': NOTIZ_TEXT, 'tag01/02-b': NOTIZ_TEXT })
		const { datei } = baueLeitfadenAusNotizen({
			modulOrdner: dir,
			modul: 'm',
			frames: [frame('tag01/01-a'), frame('tag01/02-b')],
			ohneLeitfaden: new Set(),
			quelle: QUELLE,
		})
		const folien = ['tag01/01-a', 'tag01/02-b', 'tag01/03-c']
		expect(pruefeNotizen(dir, datei, folien)).toEqual([])
		writeFileSync(join(dir, 'tag01/01-a', NOTIZ), NOTIZ_TEXT + '\n- neu\n')
		rmSync(join(dir, 'tag01/02-b'), { recursive: true })
		mkdirSync(join(dir, 'tag01/03-c'))
		writeFileSync(join(dir, 'tag01/03-c', NOTIZ), NOTIZ_TEXT)
		expect(pruefeNotizen(dir, datei, folien)).toEqual([
			'tag01/01-a/leitfaden.md: geändert',
			'tag01/03-c/leitfaden.md: neu',
			'tag01/02-b/leitfaden.md: fehlt',
		])
	})
})
